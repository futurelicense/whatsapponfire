-- Influencers get their own photo and video prices, locations become states, and admins type how many contacts are for sale.

------------------------------------------------------------ influencer prices

-- Empty: the link-only price plus the extra in Settings.
alter table public.partners add column photo_rate int check (photo_rate between 100 and 100000000), add column video_rate int check (video_rate between 100 and 100000000);

create or replace function public.admin_save_partner(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare inf boolean; kind text := p->>'role'; made uuid := p_id;
begin
  perform private.require_admin();
  if p_id is not null then select role into kind from public.partners where id = p_id; end if;
  if kind is null then raise exception 'Partner not found.'; end if;
  inf := kind = 'influencer';
  if inf and (p->>'views')::int > (p->>'contacts')::int then raise exception 'Average views cannot be higher than the contact base.'; end if;
  if p_id is null then
    insert into public.partners (role, house, status, name, city, niche, tier, portfolio, contacts, views, base, photo_rate, video_rate, rate45, rate60, rate120)
    values (kind, true, 'Approved', trim(p->>'name'), trim(p->>'city'), trim(p->>'niche'), coalesce(nullif(trim(p->>'tier'), ''), 'New'), coalesce(trim(p->>'portfolio'), ''),
      case when inf then (p->>'contacts')::int else 0 end, case when inf then (p->>'views')::int else 0 end, case when inf then (p->>'base')::int else 0 end,
      case when inf then (p->>'photoRate')::int end, case when inf then (p->>'videoRate')::int end,
      case when inf then 0 else (p->'rates'->>'45')::int end, case when inf then 0 else (p->'rates'->>'60')::int end, case when inf then 0 else (p->'rates'->>'120')::int end) returning id into made;
  else
    update public.partners set name = trim(p->>'name'), city = trim(p->>'city'), niche = trim(p->>'niche'), tier = coalesce(nullif(trim(p->>'tier'), ''), 'New'), portfolio = coalesce(trim(p->>'portfolio'), ''),
      contacts = case when inf then (p->>'contacts')::int else 0 end, views = case when inf then (p->>'views')::int else 0 end, base = case when inf then (p->>'base')::int else 0 end,
      photo_rate = case when inf then (p->>'photoRate')::int end, video_rate = case when inf then (p->>'videoRate')::int end,
      rate45 = case when inf then 0 else (p->'rates'->>'45')::int end, rate60 = case when inf then 0 else (p->'rates'->>'60')::int end, rate120 = case when inf then 0 else (p->'rates'->>'120')::int end
    where id = p_id;
  end if;
  perform private.log(case when p_id is null then 'Added partner' else 'Edited partner' end, p->>'name');
  return made;
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Check the details. Rates must be whole naira, at least ₦100.';
end $$;

-- The towns offered before, as states.
update public.partners set city = case city when 'Abuja' then 'FCT Abuja' else 'Rivers' end where city in ('Abuja', 'Port Harcourt');

------------------------------------------------------------ contacts for sale

-- `offered` is every contact ever put on sale, so what's left is that less what has been taken.
-- It can be more than the numbers loaded: a paid order waits for the rest, and admins are told.
alter table public.contact_packages add column offered int not null default 0 check (offered >= 0);
-- When an unpaid order last claimed its contacts. The claim lasts an hour.
alter table public.order_items add column held_at timestamptz;

create function private.contacts_taken(p_package uuid, p_except uuid default null) returns int language sql stable security definer set search_path = '' as $$
  select coalesce(sum(i.quantity), 0)::int from public.order_items i where i.contact_package = p_package and i.id is distinct from p_except and case i.status
    when 'Awaiting payment' then coalesce(i.held_at > now() - interval '1 hour', false)
    when 'Cancelled' then exists (select 1 from public.contact_access a where a.item_id = i.id and a.copies_made > 0)
    else true end $$;
create function private.contacts_loaded(p_package uuid) returns int language sql stable security definer set search_path = '' as
$$ select count(*)::int from public.package_contacts where package_id = p_package and item_id is null $$;
create or replace function private.contacts_free(p_package uuid) returns int language sql stable security definer set search_path = '' as
$$ select greatest(offered - private.contacts_taken(id), 0) from public.contact_packages where id = p_package $$;

-- Strict: claim contacts for an unpaid order, or refuse. Otherwise: give a paid order its numbers, as many as there are.
create or replace function private.reserve_contacts(p_item uuid, p_strict boolean) returns int language plpgsql security definer set search_path = '' as $$
declare i public.order_items; have int;
begin
  select * into i from public.order_items where id = p_item;
  perform 1 from public.contact_packages where id = i.contact_package for update; -- One order at a time.
  if p_strict then
    select greatest(offered - private.contacts_taken(id, i.id), 0) into have from public.contact_packages where id = i.contact_package;
    if have < i.quantity then raise exception 'Only % of these contacts are left. Order fewer.', have; end if;
    update public.order_items set held_at = now() where id = i.id;
    return i.quantity;
  end if;
  select count(*) into have from public.package_contacts where item_id = i.id;
  update public.package_contacts set item_id = i.id, reserved_at = now() where id in
    (select id from public.package_contacts where package_id = i.contact_package and item_id is null order by id limit greatest(i.quantity - have, 0));
  select count(*) into have from public.package_contacts where item_id = i.id;
  update public.contact_access set ready = have where item_id = i.id and ready <> have;
  return have;
end $$;

-- Paid orders still short of numbers, oldest first.
create function private.fill_contacts(p_package uuid) returns void language plpgsql security definer set search_path = '' as $$
declare i record;
begin
  for i in select o.id from public.order_items o join public.contact_access a on a.item_id = o.id where o.contact_package = p_package and a.ready < o.quantity and o.status <> 'Cancelled' order by o.created_at loop
    perform private.reserve_contacts(i.id, false);
  end loop;
end $$;

create or replace function private.on_contact_order() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.reserve_contacts(new.id, true);
  elsif new.status = 'Confirmed' and old.status in ('Awaiting payment', 'Cancelled') then
    -- Not strict: the money has arrived, so a shortfall is shown to admins, and filled when they add numbers.
    insert into public.contact_access (item_id) values (new.id) on conflict do nothing;
    perform private.reserve_contacts(new.id, false);
  elsif new.status = 'Cancelled' and old.status <> 'Cancelled' then
    update public.contact_access set copies_left = 0, requested_at = null where item_id = new.id;
    if not exists (select 1 from public.contact_access where item_id = new.id and copies_made > 0) then
      update public.package_contacts set item_id = null, reserved_at = null where item_id = new.id;
      update public.contact_access set ready = 0 where item_id = new.id;
      perform private.fill_contacts(new.contact_package); end if;
  end if;
  perform realtime.send('{"table":"contact_packages"}', 'changed', 'wof:public', true);
  return null;
end $$;

-- Start from what is on sale today. Unpaid orders no longer hold particular numbers.
update public.package_contacts c set item_id = null, reserved_at = null from public.order_items i where i.id = c.item_id and i.status = 'Awaiting payment';
update public.contact_packages set offered = private.contacts_loaded(id) + private.contacts_taken(id);

drop function public.contact_stock();
create function public.contact_stock() returns table (package_id uuid, available int, loaded int) language sql stable security definer set search_path = '' as
$$ select id, private.contacts_free(id), private.contacts_loaded(id) from public.contact_packages where active or private.is_admin() $$;
revoke execute on function public.contact_stock() from public;
grant execute on function public.contact_stock() to anon, authenticated;

create or replace function public.admin_save_contact_package(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare made uuid := p_id;
begin
  perform private.require_admin();
  if (p->>'available')::int not between 0 and 1000000 then raise exception 'Available contacts must be between 0 and 1,000,000.'; end if;
  perform 1 from public.contact_packages where id = p_id for update;
  if p_id is null then
    insert into public.contact_packages (city, interest, rate_file, rate_link, min_order, active, offered)
    values (trim(p->>'city'), trim(p->>'interest'), (p->>'rateFile')::int, (p->>'rateLink')::int, (p->>'minOrder')::int, (p->>'active')::boolean, coalesce((p->>'available')::int, 0)) returning id into made;
  else
    update public.contact_packages set city = trim(p->>'city'), interest = trim(p->>'interest'), rate_file = (p->>'rateFile')::int, rate_link = (p->>'rateLink')::int,
      min_order = (p->>'minOrder')::int, active = (p->>'active')::boolean,
      offered = case when p->>'available' is null then offered else (p->>'available')::int + private.contacts_taken(p_id) end where id = p_id;
  end if;
  perform private.log(case when p_id is null then 'Added contact package' else 'Edited contact package' end, (p->>'city') || ' · ' || (p->>'interest'));
  return made;
exception
  when unique_violation then raise exception 'There is already a package for that location and interest.';
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then raise exception 'Check the details. Contacts cost at least ₦2 each.';
end $$;

create or replace function public.admin_add_contacts(p_package uuid, p_numbers text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare good int; added int;
begin
  perform private.require_admin();
  if cardinality(p_numbers) > 5000 then raise exception 'Add up to 5,000 numbers at a time.'; end if;
  select count(*) into good from unnest(p_numbers) n where private.phone(n) ~ '^[1-9]\d{9,14}$';
  insert into public.package_contacts (package_id, phone) select distinct p_package, private.phone(n) from unnest(p_numbers) n where private.phone(n) ~ '^[1-9]\d{9,14}$' on conflict do nothing;
  get diagnostics added = row_count;
  perform private.fill_contacts(p_package);
  -- Numbers beyond the figure an admin typed raise it.
  update public.contact_packages set offered = private.contacts_taken(id) + private.contacts_loaded(id) where id = p_package and private.contacts_loaded(id) > private.contacts_free(id);
  perform private.log('Added contacts', added || ' to ' || (select city || ' · ' || interest from public.contact_packages where id = p_package));
  return jsonb_build_object('added', added, 'repeated', good - added, 'invalid', cardinality(p_numbers) - good);
exception when foreign_key_violation then raise exception 'Package not found.';
end $$;

create or replace function public.admin_remove_contact(p_phone text) returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_admin();
  -- Where every contact for sale is loaded, there is now one fewer to sell.
  update public.contact_packages k set offered = offered - 1 where private.contacts_free(k.id) > 0 and private.contacts_free(k.id) = private.contacts_loaded(k.id)
    and exists (select 1 from public.package_contacts c where c.package_id = k.id and c.phone = private.phone(p_phone) and c.item_id is null);
  delete from public.package_contacts where phone = private.phone(p_phone) and item_id is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'That number isn’t in any unsold stock.'; end if;
  perform private.log('Removed a contact', 'from ' || n || ' package(s)');
  return n;
end $$;

create or replace function public.admin_clear_contacts(p_package uuid) returns void language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_admin();
  delete from public.package_contacts where package_id = p_package and item_id is null;
  get diagnostics n = row_count;
  update public.contact_packages set offered = private.contacts_taken(id) where id = p_package;
  perform private.log('Removed unsold contacts', n || ' from ' || (select city || ' · ' || interest from public.contact_packages where id = p_package));
end $$;

------------------------------------------------------------ prices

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
    select v.l, v.e into label, amount from (values ('link', 'Link only', p.base), ('photo', 'Link + Photo', coalesce(p.photo_rate, p.base + s.photo_extra)), ('video', 'Link + Video', coalesce(p.video_rate, p.base + s.video_extra))) v(id, l, e) where v.id = sel->>'format';
    if label is null then return; end if;
    title := p.name || ' · WhatsApp Ad'; detail := label || ' · 24-hour Status · ' || p.city;
    price := amount; partner_id := p.id; reach := p.views; commission := s.influencer_commission;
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
