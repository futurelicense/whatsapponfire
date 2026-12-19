-- WhatsApp contact packages: admins load numbers, buyers pay per number, and each number is sold once.
-- A paid list can be opened once. Opening it again needs an admin's permission.

create table public.contact_packages (
  id uuid primary key default gen_random_uuid(),
  city text not null check (length(city) between 1 and 40),
  interest text not null check (length(interest) between 1 and 40),
  rate_file int not null check (rate_file between 2 and 100000),
  rate_link int not null check (rate_link between 2 and 100000),
  min_order int not null default 50 check (min_order between 1 and 100000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (city, interest)
);
create table public.package_contacts (
  id bigint generated always as identity primary key,
  package_id uuid not null references public.contact_packages on delete cascade,
  phone text not null check (phone ~ '^[1-9]\d{9,14}$'),
  item_id uuid references public.order_items on delete set null,
  reserved_at timestamptz,
  unique (package_id, phone)
);
create index on public.package_contacts (item_id);
create index on public.package_contacts (package_id) where item_id is null;

alter table public.order_items add column contact_package uuid references public.contact_packages on delete restrict, add column quantity int;

-- Exists once an order for contacts is paid.
create table public.contact_access (
  item_id uuid primary key references public.order_items on delete cascade,
  ready int not null default 0,
  copies_left int not null default 1 check (copies_left >= 0),
  copies_made int not null default 0,
  last_copied_at timestamptz,
  requested_at timestamptz,
  request_note text not null default '',
  declined_at timestamptz
);

------------------------------------------------------------ stock

create or replace function private.phone(p text) returns text language sql immutable set search_path = '' as
$$ select regexp_replace(regexp_replace(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '^0(\d{10})$', '234\1'), '^([789]\d{9})$', '234\1') $$;

-- Unsold, plus those held for over an hour by an order nobody paid for.
create function private.contacts_free(p_package uuid) returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.package_contacts c left join public.order_items i on i.id = c.item_id
  where c.package_id = p_package and (c.item_id is null or (i.status = 'Awaiting payment' and c.reserved_at < now() - interval '1 hour')) $$;

-- Gives an order its numbers. Returns how many it has.
create function private.reserve_contacts(p_item uuid, p_strict boolean) returns int language plpgsql security definer set search_path = '' as $$
declare i public.order_items; have int;
begin
  select * into i from public.order_items where id = p_item;
  perform 1 from public.contact_packages where id = i.contact_package for update; -- One order at a time.
  update public.package_contacts c set item_id = null, reserved_at = null from public.order_items o
    where c.item_id = o.id and c.package_id = i.contact_package and o.id <> i.id and o.status = 'Awaiting payment' and c.reserved_at < now() - interval '1 hour';
  select count(*) into have from public.package_contacts where item_id = i.id;
  update public.package_contacts set item_id = i.id where id in
    (select id from public.package_contacts where package_id = i.contact_package and item_id is null order by id limit greatest(i.quantity - have, 0));
  update public.package_contacts set reserved_at = now() where item_id = i.id;
  get diagnostics have = row_count;
  if p_strict and have < i.quantity then raise exception 'Only % of these contacts are left. Order fewer.', have; end if;
  update public.contact_access set ready = have where item_id = i.id and ready <> have;
  return have;
end $$;

create function private.on_contact_order() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.reserve_contacts(new.id, true);
  elsif new.status = 'Confirmed' and old.status in ('Awaiting payment', 'Cancelled') then
    -- Not strict: the money has arrived, so a shortfall is shown to admins, and filled when they add numbers.
    insert into public.contact_access (item_id) values (new.id) on conflict do nothing;
    perform private.reserve_contacts(new.id, false);
  elsif new.status = 'Cancelled' and old.status <> 'Cancelled' then
    if not exists (select 1 from public.contact_access where item_id = new.id and copies_made > 0) then
      update public.package_contacts set item_id = null, reserved_at = null where item_id = new.id; end if;
    update public.contact_access set copies_left = 0, requested_at = null where item_id = new.id;
  end if;
  return null;
end $$;
create trigger contact_order after insert or update of status on public.order_items for each row when (new.contact_package is not null) execute function private.on_contact_order();

create function public.contact_stock() returns table (package_id uuid, available int) language sql stable security definer set search_path = '' as
$$ select id, private.contacts_free(id) from public.contact_packages where active or private.is_admin() $$;

------------------------------------------------------------ prices and orders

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
    title := p.name || ' · ShoutOut'; detail := label || ' · 24-hour Status · ' || p.city;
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
    if c.id is null or label is null or n is null or n < c.min_order or n > private.contacts_free(c.id) or n::bigint * amount > 100000000 then return; end if;
    title := 'WhatsApp Contacts'; detail := n || ' · ' || label || ' · ' || c.city || ' · ' || c.interest; price := amount * n;
  when 'fire' then
    select * into k from public.packages where id = sel->>'packageId' and active;
    if k.id is null then return; end if;
    title := k.name || ' Fire Campaign'; detail := array_to_string(k.items, ' · '); price := k.price;
  else return;
  end case;
end $$;

create or replace function public.checkout(p_business text, p_email text, p_expected_total int) returns text language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); order_id text := private.new_id('WOF'); line record; q record; total bigint := 0; n int := 0;
begin
  if trim(coalesce(p_business, '')) = '' or coalesce(p_email, '') !~ '^\S+@\S+$' then raise exception 'Enter your business name and billing email.'; end if;
  insert into public.orders (id, user_id, business, email) values (order_id, me.id, left(trim(p_business), 80), left(p_email, 200));
  for line in select * from public.cart_lines where user_id = me.id order by created_at, id loop
    select * into q from private.quote(line.selection);
    if q.title is null then raise exception 'Remove the unavailable items before checking out.'; end if;
    if private.owns_partner(q.partner_id) then raise exception 'You can’t book your own profile.'; end if;
    n := n + 1; total := total + q.price;
    insert into public.order_items (order_id, position, business, kind, title, detail, price, partner_id, reach, commission, brief, contact_package, quantity)
    values (order_id, n, left(trim(p_business), 80), line.selection->>'kind', q.title, q.detail, q.price, q.partner_id, q.reach, q.commission, line.brief,
      case when line.selection->>'kind' = 'leads' then (line.selection->>'packageId')::uuid end, case when line.selection->>'kind' = 'leads' then (line.selection->>'count')::int end);
  end loop;
  if n = 0 then raise exception 'Your cart is empty.'; end if;
  if total is distinct from p_expected_total then raise exception 'Your cart changed. Check the new total and confirm again.'; end if;
  delete from public.cart_lines where user_id = me.id;
  return order_id;
end $$;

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
  -- Hold the contacts for another hour, or stop here if someone else has bought them.
  perform private.reserve_contacts(id, true) from public.order_items where order_id = o.id and kind = 'leads' and status = 'Awaiting payment' order by id;
  insert into public.payments (reference, order_id, user_id, amount, mode, items) values (ref, o.id, me.id, total, p_mode, covered);
  return jsonb_build_object('reference', ref, 'amount', total, 'email', o.email);
end $$;

------------------------------------------------------------ opening a paid list

create function public.copy_contacts(p_item uuid) returns text[] language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); i public.order_items; a public.contact_access;
begin
  select * into i from public.order_items where id = p_item for update;
  if i.id is null or not private.owns_order(i.order_id) or i.contact_package is null then raise exception 'Order not found.'; end if;
  select * into a from public.contact_access where item_id = i.id for update;
  if a.item_id is null or i.status in ('Awaiting payment', 'Cancelled') then raise exception 'This order isn’t paid for.'; end if;
  if a.ready < i.quantity then raise exception 'Your list is still being completed. We’ll have it ready soon.'; end if;
  if a.copies_left < 1 then raise exception 'You’ve already copied this list. Ask for permission to copy it again.'; end if;
  update public.contact_access set copies_left = copies_left - 1, copies_made = copies_made + 1, last_copied_at = now() where item_id = i.id;
  update public.order_items set status = 'Completed' where id = i.id and status <> 'Completed';
  return (select array_agg(phone order by id) from public.package_contacts where item_id = i.id);
end $$;

create function public.request_contacts_again(p_item uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me();
begin
  if trim(coalesce(p_note, '')) = '' then raise exception 'Say why you need the list again.'; end if;
  update public.contact_access a set requested_at = now(), request_note = left(trim(p_note), 300), declined_at = null
  from public.order_items i where i.id = a.item_id and i.id = p_item and private.owns_order(i.order_id) and i.status <> 'Cancelled' and a.copies_left = 0 and a.requested_at is null;
  if not found then raise exception 'You can’t ask for this list right now.'; end if;
end $$;

------------------------------------------------------------ admin

create function public.admin_save_contact_package(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare made uuid := p_id;
begin
  perform private.require_admin();
  if p_id is null then
    insert into public.contact_packages (city, interest, rate_file, rate_link, min_order, active)
    values (trim(p->>'city'), trim(p->>'interest'), (p->>'rateFile')::int, (p->>'rateLink')::int, (p->>'minOrder')::int, (p->>'active')::boolean) returning id into made;
  else
    update public.contact_packages set city = trim(p->>'city'), interest = trim(p->>'interest'), rate_file = (p->>'rateFile')::int, rate_link = (p->>'rateLink')::int,
      min_order = (p->>'minOrder')::int, active = (p->>'active')::boolean where id = p_id;
  end if;
  perform private.log(case when p_id is null then 'Added contact package' else 'Edited contact package' end, (p->>'city') || ' · ' || (p->>'interest'));
  return made;
exception
  when unique_violation then raise exception 'There is already a package for that location and interest.';
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then raise exception 'Check the details. Contacts cost at least ₦2 each.';
end $$;

create function public.admin_delete_contact_package(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if exists (select 1 from public.order_items where contact_package = p_id) then raise exception 'This package has orders, so it’s kept. Take it off sale instead.'; end if;
  perform private.log('Deleted contact package', (select city || ' · ' || interest from public.contact_packages where id = p_id));
  delete from public.contact_packages where id = p_id;
end $$;

-- Paid orders still short of numbers are filled first.
create function public.admin_add_contacts(p_package uuid, p_numbers text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare good int; added int; i record;
begin
  perform private.require_admin();
  if cardinality(p_numbers) > 5000 then raise exception 'Add up to 5,000 numbers at a time.'; end if;
  select count(*) into good from unnest(p_numbers) n where private.phone(n) ~ '^[1-9]\d{9,14}$';
  insert into public.package_contacts (package_id, phone) select distinct p_package, private.phone(n) from unnest(p_numbers) n where private.phone(n) ~ '^[1-9]\d{9,14}$' on conflict do nothing;
  get diagnostics added = row_count;
  for i in select o.id from public.order_items o join public.contact_access a on a.item_id = o.id where o.contact_package = p_package and a.ready < o.quantity and o.status <> 'Cancelled' order by o.created_at loop
    perform private.reserve_contacts(i.id, false);
  end loop;
  perform private.log('Added contacts', added || ' to ' || (select city || ' · ' || interest from public.contact_packages where id = p_package));
  return jsonb_build_object('added', added, 'repeated', good - added, 'invalid', cardinality(p_numbers) - good);
exception when foreign_key_violation then raise exception 'Package not found.';
end $$;

-- For someone who no longer wants to be contacted. Numbers already sold can't be recalled.
create function public.admin_remove_contact(p_phone text) returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_admin();
  delete from public.package_contacts where phone = private.phone(p_phone) and item_id is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'That number isn’t in any unsold stock.'; end if;
  perform private.log('Removed a contact', 'from ' || n || ' package(s)');
  return n;
end $$;

create function public.admin_clear_contacts(p_package uuid) returns void language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_admin();
  delete from public.package_contacts where package_id = p_package and item_id is null;
  get diagnostics n = row_count;
  perform private.log('Removed unsold contacts', n || ' from ' || (select city || ' · ' || interest from public.contact_packages where id = p_package));
end $$;

create function public.admin_decide_copy(p_item uuid, p_allow boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.contact_access set copies_left = case when p_allow then 1 else 0 end, requested_at = null, declined_at = case when not p_allow then now() end where item_id = p_item and requested_at is not null;
  if not found then raise exception 'There is no request waiting.'; end if;
  perform private.log(case when p_allow then 'Allowed another copy of contacts' else 'Declined another copy of contacts' end, (select order_id from public.order_items where id = p_item));
end $$;

------------------------------------------------------------ who can read what

alter table public.contact_packages enable row level security;
alter table public.package_contacts enable row level security;
alter table public.contact_access enable row level security;
create policy read on public.contact_packages for select to anon, authenticated using (active or (select private.is_admin()));
create policy read on public.contact_access for select to authenticated using ((select private.is_admin())
  or exists (select 1 from public.order_items i where i.id = item_id and private.owns_order(i.order_id)));
-- package_contacts has no policy or grant: numbers leave only through copy_contacts.
revoke all on public.contact_packages, public.package_contacts, public.contact_access from anon, authenticated;
grant select on public.contact_packages to anon, authenticated;
grant select on public.contact_access to authenticated;
grant execute on function public.contact_stock() to anon, authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'admin\_%' or p.proname in ('copy_contacts', 'request_contacts_again')) loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

------------------------------------------------------------ live updates

create or replace function private.ping() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); topics text[]; t text;
begin
  topics := case
    when tg_table_name in ('messages', 'settings', 'packages', 'contact_packages') then array['wof:public']
    when tg_table_name = 'repost_campaigns' then array['wof:public', 'wof:admin', 'wof:user:' || (r->>'user_id')]
    when tg_table_name in ('reposts', 'prospects', 'prospect_contacts') then array['wof:admin',
      'wof:user:' || (select user_id::text from public.repost_campaigns where id = (r->>'campaign_id')::uuid),
      case tg_table_name when 'reposts' then 'wof:user:' || (r->>'user_id')
        when 'prospects' then 'wof:user:' || (select user_id::text from public.reposts where id = (r->>'repost_id')::uuid) end]
    when tg_table_name = 'contact_access' then array['wof:admin', 'wof:user:' || (select o.user_id::text from public.orders o join public.order_items i on i.order_id = o.id where i.id = (r->>'item_id')::uuid)]
    when tg_table_name = 'admin_log' then array['wof:admin']
    when tg_table_name = 'partners' then array['wof:public', 'wof:admin', 'wof:user:' || (r->>'owner_id')]
    when tg_table_name = 'profiles' then array['wof:admin', 'wof:user:' || (r->>'id')]
    when tg_table_name = 'cart_lines' then array['wof:user:' || (r->>'user_id')]
    when tg_table_name = 'order_items' then array['wof:admin',
      'wof:user:' || (select user_id::text from public.orders where id = r->>'order_id'),
      'wof:user:' || (select owner_id::text from public.partners where id = (r->>'partner_id')::uuid)]
    else array['wof:admin', 'wof:user:' || (r->>'user_id')] end;
  foreach t in array topics loop
    if t is not null then perform realtime.send(jsonb_build_object('table', tg_table_name), 'changed', t, true); end if;
  end loop;
  if tg_table_name = 'profiles' and tg_op = 'UPDATE' and to_jsonb(old)->'suspended' is distinct from r->'suspended' then
    perform realtime.send('{"table":"partners"}', 'changed', 'wof:public', true); end if;
  return null;
end $$;
create trigger ping after insert or update or delete on public.contact_packages for each row execute function private.ping();
create trigger ping after insert or update or delete on public.contact_access for each row execute function private.ping();
-- Stock moves in bulk, so it sends one update per change and not one per number.
create function private.ping_stock() returns trigger language plpgsql security definer set search_path = '' as
$$ begin perform realtime.send('{"table":"contact_packages"}', 'changed', 'wof:public', true); return null; end $$;
create trigger ping after insert or update or delete on public.package_contacts for each statement execute function private.ping_stock();
