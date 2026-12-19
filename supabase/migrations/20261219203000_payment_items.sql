-- A payment confirms exactly the items it was started for.
alter table public.payments add column items uuid[] not null;

create or replace function public.start_payment(p_order text, p_mode text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare covered uuid[]; me public.profiles := private.me(); o public.orders; total int; ref text := private.new_id('PAY') || substr(private.new_id(''), 2);
begin
  select * into o from public.orders where id = p_order and user_id = me.id for update;
  if o.id is null then raise exception 'Order not found.'; end if;
  if o.paid_at is not null then raise exception 'This order is already paid.'; end if;
  select sum(price), array_agg(id) into total, covered from public.order_items where order_id = o.id and status = 'Awaiting payment';
  if total is null then raise exception 'This order was cancelled.'; end if;
  if p_mode = 'live' and exists (select 1 from public.order_items i join public.partners p on p.id = i.partner_id where i.order_id = o.id and p.demo) then
    raise exception 'This order includes a sample profile, which can’t be bought.'; end if;
  if (select count(*) from public.payments where user_id = me.id and created_at > now() - interval '10 minutes') >= 15 then
    raise exception 'Too many payment attempts. Wait a few minutes.'; end if;
  insert into public.payments (reference, order_id, user_id, amount, mode, items) values (ref, o.id, me.id, total, p_mode, covered);
  return jsonb_build_object('reference', ref, 'amount', total, 'email', o.email);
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
    pay.status := case when p_currency is distinct from 'NGN' or coalesce(p_kobo, 0) < pay.amount::bigint * 100 then 'Review' when o.paid_at is not null then 'Duplicate' else 'Paid' end;
    update public.payments set status = pay.status, received = (p_kobo / 100)::int, channel = left(p_channel, 40), paid_at = now() where reference = p_reference;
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
