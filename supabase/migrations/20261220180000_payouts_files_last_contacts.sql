-- Pays out through Paystack from the Admin Console, limits bank lookups, adds files and a contact number to briefs,
-- and lets buyers take the last contacts in a package.

------------------------------------------------------------ the last contacts

-- The smallest order no longer applies once fewer than that are left.
create or replace function private.quote(sel jsonb, out title text, out detail text, out price int, out partner_id uuid, out reach int, out commission int)
language plpgsql stable security definer set search_path = '' as $$
declare p public.partners; s public.settings; k public.packages; c public.contact_packages; label text; amount int; n int;
begin
  select * into s from public.settings;
  reach := 0; commission := 0;
  if sel->>'kind' in ('shoutout', 'ugc') then
    select * into p from public.partners x where x.id = (sel->>'partnerId')::uuid and x.status = 'Approved'
      and (x.house or private.is_active(x.owner_id)) and x.role = case sel->>'kind' when 'ugc' then 'creator' else 'influencer' end;
    if p.id is null then return; end if;
  end if;
  case sel->>'kind'
  when 'shoutout' then
    select v.l, v.e into label, amount from (values ('link', 'Link only', 0), ('photo', 'Link + Photo', s.photo_extra), ('video', 'Link + Video', s.video_extra)) v(id, l, e) where v.id = sel->>'format';
    if label is null then return; end if;
    title := p.name || ' · WhatsApp Ad'; detail := label || ' · 24-hour Status · ' || p.city;
    price := p.base + amount; partner_id := p.id; reach := p.views; commission := s.influencer_commission;
  when 'ugc' then
    select v.l, v.e into label, amount from (values ('45', '30–45 seconds', p.rate45), ('60', '1 minute', p.rate60), ('120', '2 minutes', p.rate120)) v(id, l, e) where v.id = sel->>'duration';
    if label is null then return; end if;
    title := p.name || ' · UGC Video'; detail := label || ' · ' || p.tier;
    price := amount; partner_id := p.id; commission := s.ugc_commission;
  when 'leads' then
    n := (sel->>'count')::int;
    select * into c from public.contact_packages where id = (sel->>'packageId')::uuid and active;
    select v.l, v.e into label, amount from (values ('file', 'Numbers file', c.rate_file), ('link', 'Numbers with valid link', c.rate_link)) v(id, l, e) where v.id = sel->>'leadType';
    if c.id is null or label is null or n is null or n < 1 or n < least(c.min_order, private.contacts_free(c.id)) or n > private.contacts_free(c.id) or n::bigint * amount > 100000000 then return; end if;
    title := 'WhatsApp Contacts'; detail := n || ' · ' || label || ' · ' || c.city || ' · ' || c.interest; price := amount * n;
  when 'fire' then
    select * into k from public.packages where id = sel->>'packageId' and active;
    if k.id is null then return; end if;
    title := k.name || ' Fire Campaign'; detail := array_to_string(k.items, ' · '); price := k.price;
  else return;
  end case;
end $$;

------------------------------------------------------------ files and contact numbers on briefs

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('briefs', 'briefs', false, 10485760, array['image/jpeg', 'image/png', 'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']);

create function private.can_add_brief_file() returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_active(auth.uid()) and (select count(*) from storage.objects where bucket_id = 'briefs' and (storage.foldername(name))[1] = auth.uid()::text) < 100 $$;
-- Admins, and the partner booked once the order is paid.
create function private.can_see_brief_file(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or exists (select 1 from public.order_items i join public.orders o on o.id = i.order_id join public.partners p on p.id = i.partner_id
    where i.brief->>'file' = p_name and p.owner_id = auth.uid() and o.paid_at is not null and i.status <> 'Cancelled') $$;
create function private.brief_file_used(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.order_items where brief->>'file' = p_name) or exists (select 1 from public.cart_lines where brief->>'file' = p_name) $$;
create index on public.order_items ((brief->>'file')) where brief->>'file' <> '';
grant execute on function private.can_add_brief_file(), private.can_see_brief_file(text), private.brief_file_used(text) to authenticated;
create policy "briefs: members add their own" on storage.objects for insert to authenticated
  with check (bucket_id = 'briefs' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.can_add_brief_file()));
create policy "briefs: buyer, booked partner and admins view" on storage.objects for select to authenticated
  using (bucket_id = 'briefs' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.can_see_brief_file(name)));
create policy "briefs: members delete unused" on storage.objects for delete to authenticated
  using (bucket_id = 'briefs' and (((storage.foldername(name))[1] = (select auth.uid())::text and not private.brief_file_used(name)) or (select private.is_admin())));

create or replace function public.add_to_cart(p_selection jsonb, p_brief jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); q record; b jsonb; file text := coalesce(p_brief->>'file', ''); tel text := private.phone(p_brief->>'phone');
begin
  select * into q from private.quote(p_selection);
  if q.title is null then raise exception 'That option is no longer available.'; end if;
  if private.owns_partner(q.partner_id) then raise exception 'You can’t book your own profile.'; end if;
  if (select count(*) from public.cart_lines where user_id = me.id) >= 30 then raise exception 'Your cart is full. Check out first.'; end if;
  if file <> '' and (file not like me.id || '/%' or not exists (select 1 from storage.objects where bucket_id = 'briefs' and name = file)) then raise exception 'The file didn’t upload. Try again.'; end if;
  if tel <> '' and tel !~ '^\d{10,15}$' then raise exception 'Enter a valid brand contact number.'; end if;
  b := jsonb_build_object('brand', left(trim(coalesce(p_brief->>'brand', '')), 80), 'objective', left(trim(coalesce(p_brief->>'objective', '')), 1000),
    'link', left(trim(coalesce(p_brief->>'link', '')), 500), 'asset', left(trim(coalesce(p_brief->>'asset', '')), 500),
    'file', file, 'fileName', case when file = '' then '' else left(trim(coalesce(p_brief->>'fileName', 'file')), 120) end, 'phone', tel);
  if b->>'brand' = '' or b->>'objective' = '' then raise exception 'Enter your brand and campaign objective.'; end if;
  if p_selection->>'kind' = 'shoutout' and b->>'link' = '' then raise exception 'Enter the link to promote.'; end if;
  if p_selection->>'kind' = 'shoutout' and tel = '' then raise exception 'Enter the brand’s contact number.'; end if;
  if (b->>'link' <> '' and b->>'link' !~* '^https?://') or (b->>'asset' <> '' and b->>'asset' !~* '^https?://') then
    raise exception 'Links must start with http:// or https://.'; end if;
  insert into public.cart_lines (user_id, selection, brief) values (me.id, jsonb_strip_nulls(jsonb_build_object(
    'kind', p_selection->>'kind', 'partnerId', p_selection->>'partnerId', 'format', p_selection->>'format', 'duration', p_selection->>'duration',
    'leadType', p_selection->>'leadType', 'city', p_selection->>'city', 'interest', p_selection->>'interest', 'count', (p_selection->>'count')::int,
    'packageId', p_selection->>'packageId')), b);
end $$;

create or replace function public.admin_update_brief(p_item uuid, p_brief jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare b jsonb; tel text := private.phone(p_brief->>'phone');
begin
  perform private.require_admin();
  b := jsonb_build_object('brand', left(trim(coalesce(p_brief->>'brand', '')), 80), 'objective', left(trim(coalesce(p_brief->>'objective', '')), 1000),
    'link', left(trim(coalesce(p_brief->>'link', '')), 500), 'asset', left(trim(coalesce(p_brief->>'asset', '')), 500), 'phone', tel);
  if tel <> '' and tel !~ '^\d{10,15}$' then raise exception 'Enter a valid brand contact number.'; end if;
  if b->>'brand' = '' or b->>'objective' = '' then raise exception 'Enter the brand and campaign objective.'; end if;
  if (b->>'link' <> '' and b->>'link' !~* '^https?://') or (b->>'asset' <> '' and b->>'asset' !~* '^https?://') then raise exception 'Links must start with http:// or https://.'; end if;
  update public.order_items set brief = brief || b where id = p_item;
  perform private.log('Edited brief', (select order_id || ' · ' || title from public.order_items where id = p_item));
end $$;

------------------------------------------------------------ bank lookups

-- Looking up account names costs a Paystack call and reveals a name, so it's limited.
create table private.bank_lookups (user_id uuid not null references public.profiles on delete cascade, created_at timestamptz not null default now());
create index on private.bank_lookups (user_id, created_at desc);
create function public.start_bank_lookup() returns uuid language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me();
begin
  if (select count(*) from private.bank_lookups where user_id = me.id and created_at > now() - interval '1 day') >= 15 then raise exception 'You’ve checked too many accounts today. Try again tomorrow.'; end if;
  insert into private.bank_lookups (user_id) values (me.id);
  return me.id;
end $$;

------------------------------------------------------------ payouts through Paystack

alter table public.payouts add column bank_code text, add column attempt int not null default 1, add column note text not null default '', add column needs_otp boolean not null default false, add column transfer_code text;
alter table public.payouts drop constraint payouts_status_check;
alter table public.payouts add constraint payouts_status_check check (status in ('Requested', 'Approved', 'Sending', 'Paid', 'Rejected'));

create or replace function public.request_payout(p_amount int, p_source text default 'work') returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); b public.bank_accounts; least_amount int;
begin
  perform private.lock_balance(me.id);
  if coalesce(p_amount, 0) < 1 then raise exception 'Enter a whole-naira amount.'; end if;
  if p_source = 'whatsappers' then
    select affiliate_min_withdrawal into least_amount from public.settings;
    if p_amount < least_amount then raise exception 'The smallest WhatsAppers withdrawal is ₦%.', least_amount; end if;
    if p_amount > private.whatsapper_balance(me.id) then raise exception 'That is more than your available balance.'; end if;
  elsif p_amount > private.balance(me.id) then raise exception 'That is more than your available balance.'; end if;
  select * into b from public.bank_accounts where user_id = me.id;
  if b.user_id is null then raise exception 'Add your bank account first.'; end if;
  insert into public.payouts (id, user_id, amount, source, bank_code, bank_name, account_number, account_name) values (private.new_id('WDR'), me.id, p_amount, p_source, b.bank_code, b.bank_name, b.account_number, b.account_name);
end $$;

create or replace function public.admin_set_payout_status(p_payout text, p_status text, p_transfer_reference text default null) returns void language plpgsql security definer set search_path = '' as $$
declare w public.payouts;
begin
  perform private.require_admin();
  select * into w from public.payouts where id = p_payout;
  if w.user_id is not null then perform private.lock_balance(w.user_id); end if;
  select * into w from public.payouts where id = p_payout for update;
  if w.status = 'Sending' then raise exception 'Paystack is already sending this payout. Check it with Paystack first.'; end if;
  if w.status = 'Paid' then raise exception 'This payout has been paid and can’t be changed.'; end if;
  if w.status = 'Rejected' and p_status <> 'Rejected' and w.amount > (case w.source when 'whatsappers' then private.whatsapper_balance(w.user_id) else private.balance(w.user_id) end) then
    raise exception 'They no longer have enough balance for this payout.'; end if;
  if p_status = 'Paid' and (w.status not in ('Requested', 'Approved') or trim(coalesce(p_transfer_reference, '')) = '') then
    raise exception 'Send the money, then enter the transfer reference.'; end if;
  update public.payouts set status = p_status, transfer_reference = case when p_status = 'Paid' then left(trim(p_transfer_reference), 100) end where id = p_payout;
  perform private.log('Payout ' || lower(p_status), p_payout || ' · ₦' || w.amount);
end $$;

create or replace function public.admin_delete_user(p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
declare mail text;
begin
  perform private.require_admin();
  if p_user = auth.uid() then raise exception 'You can’t delete your own account.'; end if;
  perform private.lock_balance(p_user);
  if private.balance(p_user) <> 0 or private.whatsapper_balance(p_user) <> 0
    or exists (select 1 from public.payouts where user_id = p_user and status in ('Requested', 'Approved', 'Sending'))
    or exists (select 1 from public.refunds where user_id = p_user and status <> 'Refunded')
    or exists (select 1 from public.order_items i join public.orders o on o.id = i.order_id left join public.partners p on p.id = i.partner_id
      where (o.user_id = p_user or p.owner_id = p_user) and o.paid_at is not null and i.status in ('Confirmed', 'In progress', 'In review')) then
    raise exception 'This user has open work or money owed. Finish that first, or suspend them.'; end if;
  select email into mail from public.profiles where id = p_user;
  delete from public.partners p where owner_id = p_user and not exists (select 1 from public.order_items where partner_id = p.id);
  update public.partners set status = 'Rejected' where owner_id = p_user;
  delete from auth.users where id = p_user;
  perform private.log('Deleted user', mail);
end $$;

create function private.transfer_reference(w public.payouts) returns text language sql immutable set search_path = '' as $$ select 'wof-' || lower(w.id) || '-' || w.attempt $$;

-- Marks a payout as being sent. One reference per attempt, which Paystack accepts only once, so repeating this can't pay twice.
create function public.admin_start_transfer(p_payout text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare w public.payouts;
begin
  perform private.require_admin();
  select * into w from public.payouts where id = p_payout for update;
  if w.id is null or w.status not in ('Requested', 'Approved') then raise exception 'This payout has already been dealt with.'; end if;
  if w.user_id is null or not private.is_active(w.user_id) then raise exception 'This account is suspended or deleted.'; end if;
  if w.bank_code is null then raise exception 'This request is missing its bank code. Reject it and ask them to request again.'; end if;
  update public.payouts set status = 'Sending', note = '', needs_otp = false, transfer_code = null where id = w.id;
  perform private.log('Sent payout to Paystack', w.id || ' · ₦' || w.amount);
  return jsonb_build_object('reference', private.transfer_reference(w), 'amount', w.amount, 'bankCode', w.bank_code, 'accountNumber', w.account_number, 'accountName', w.account_name);
end $$;

create function public.admin_open_transfer(p_payout text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare w public.payouts;
begin
  perform private.require_admin();
  select * into w from public.payouts where id = p_payout;
  if w.status is distinct from 'Sending' then raise exception 'Paystack isn’t sending this payout.'; end if;
  return jsonb_build_object('reference', private.transfer_reference(w), 'code', w.transfer_code);
end $$;

-- What Paystack says about a transfer. 'missing' means it never took the request, so the same reference is used again.
create function public.server_record_transfer(p_token text, p_reference text, p_status text, p_code text, p_note text, p_test boolean) returns text language plpgsql security definer set search_path = '' as $$
declare w public.payouts;
begin
  perform private.require_server(p_token);
  select * into w from public.payouts where id = upper(substring(p_reference from '^wof-(.+)-\d+$')) for update;
  if w.id is null or private.transfer_reference(w) <> p_reference then return 'Unknown'; end if;
  if p_status = 'success' then
    if w.status <> 'Paid' then
      update public.payouts set status = 'Paid', transfer_reference = case when p_test then 'TEST ' else '' end || p_reference, note = '', needs_otp = false where id = w.id; end if;
  elsif p_status in ('failed', 'reversed', 'abandoned', 'rejected', 'blocked', 'missing') then
    -- A payout recorded by hand is left alone.
    if w.status = 'Sending' or (w.status = 'Paid' and p_status = 'reversed' and w.transfer_reference like '%' || p_reference) then
      update public.payouts set status = 'Requested', transfer_reference = null, needs_otp = false, transfer_code = null, attempt = attempt + case when p_status = 'missing' then 0 else 1 end,
        note = left(case p_status when 'reversed' then 'The bank sent the money back.' when 'abandoned' then 'The code wasn’t entered in time.' else coalesce(nullif(trim(p_note), ''), 'Paystack couldn’t send it.') end, 300) where id = w.id; end if;
  elsif w.status = 'Sending' then
    update public.payouts set needs_otp = (p_status = 'otp'), transfer_code = coalesce(p_code, transfer_code) where id = w.id;
  end if;
  return (select status from public.payouts where id = w.id);
end $$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('start_bank_lookup', 'admin_start_transfer', 'admin_open_transfer') loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke execute on function public.server_record_transfer(text, text, text, text, text, boolean) from public, authenticated;
grant execute on function public.server_record_transfer(text, text, text, text, text, boolean) to anon;
