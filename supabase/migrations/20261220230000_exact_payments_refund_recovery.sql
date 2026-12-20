-- Require the exact charged amount, and track one provider reference per refund attempt.
-- Keep fractional naira so mismatched charges can be refunded in full.
alter table public.payments alter column received type numeric(14,2);
alter table public.refunds alter column amount type numeric(14,2);
alter table public.refunds add column attempt int not null default 1 check (attempt > 0);

create function private.refund_reference(r public.refunds) returns text language sql immutable set search_path = '' as $$
  select r.id || case when r.attempt = 1 then '' else '-' || r.attempt end $$;

create or replace function private.refund_job(r public.refunds) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'reference', private.refund_reference(r), 'payment', r.payment_reference, 'amount', r.amount) $$;

-- Called only after the server has verified that this exact attempt failed at Paystack.
-- Concurrent callers all receive the same next reference, so they cannot refund twice.
create function public.server_retry_failed_refund(p_token text, p_refund text, p_previous text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.refunds;
begin
  perform private.require_server(p_token);
  select * into r from public.refunds where id = p_refund for update;
  if r.id is null or r.status = 'Refunded' then raise exception 'This refund is already complete.'; end if;
  if private.refund_reference(r) = p_previous then
    update public.refunds set attempt = attempt + 1, status = 'Processing', attempted_at = now()
      where id = r.id returning * into r;
  end if;
  return private.refund_job(r);
end $$;
revoke execute on function public.server_retry_failed_refund(text, text, text) from public, authenticated;
grant execute on function public.server_retry_failed_refund(text, text, text) to anon;

-- Ignore late events from earlier, failed attempts.
create or replace function public.server_record_refund(p_token text, p_refund text, p_status text) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.refunds; s text := case p_status when 'processed' then 'Refunded' when 'failed' then 'Failed' when 'needs-attention' then 'Needs attention' else 'Processing' end;
begin
  perform private.require_server(p_token);
  select * into r from public.refunds where id = regexp_replace(p_refund, '-[0-9]+$', '') or id = p_refund order by length(id) desc limit 1 for update;
  if r.id is null or private.refund_reference(r) <> p_refund then return 'Unknown'; end if;
  update public.refunds set status = s, attempted_at = now() where id = r.id and status <> 'Refunded';
  return (select status from public.refunds where id = r.id);
end $$;

create or replace function public.server_open_refunds(p_token text, p_payment text) returns setof text
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_server(p_token);
  return query select private.refund_reference(r) from public.refunds r where payment_reference = p_payment and status <> 'Refunded';
end $$;

create or replace function public.server_settle(p_token text, p_reference text, p_status text, p_kobo bigint, p_currency text, p_channel text) returns text
language plpgsql security definer set search_path = '' as $$
declare pay public.payments; o public.orders;
begin
  perform private.require_server(p_token);
  select * into pay from public.payments where reference = p_reference;
  if pay.reference is null then return 'Unknown'; end if;
  select * into o from public.orders where id = pay.order_id for update;
  select * into pay from public.payments where reference = p_reference for update;
  if pay.status in ('Paid', 'Review', 'Duplicate') then return pay.status; end if;
  if p_status = 'success' then
    pay.status := case when p_currency is distinct from 'NGN' or p_kobo is distinct from pay.amount::bigint * 100 then 'Review' when o.paid_at is not null then 'Duplicate' else 'Paid' end;
    update public.payments set status = pay.status, received = p_kobo / 100.0, channel = left(p_channel, 40), paid_at = now() where reference = p_reference;
    if pay.status = 'Paid' then
      update public.orders set paid_at = now() where id = o.id;
      -- Exactly what this payment covered, even if the order was cancelled while the buyer was still paying: they paid, so it goes ahead.
      update public.order_items set status = 'Confirmed' where id = any (pay.items);
    end if;
  elsif p_status in ('failed', 'abandoned') then
    -- Not final: the same Paystack page can still be paid later.
    pay.status := 'Failed';
    update public.payments set status = 'Failed' where reference = p_reference and status <> 'Failed';
  end if;
  return pay.status;
end $$;
