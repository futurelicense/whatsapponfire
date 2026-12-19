-- Counts visitors who confirm they are 18 or older, once per browser, and renames ShoutOuts to WhatsApp Ads.

create table private.age_confirmations (
  visitor uuid primary key,
  network bytea,
  created_at timestamptz not null default now()
);
create index on private.age_confirmations (network, created_at desc);

-- One row per day in Lagos, so the admin total stays cheap to read.
create table public.visitor_days (day date primary key, visitors int not null default 0);
alter table public.visitor_days enable row level security;
create policy admin_read on public.visitor_days for select to authenticated using ((select private.is_admin()));
revoke all on public.visitor_days from anon, authenticated;
grant select on public.visitor_days to authenticated;
create trigger ping after insert or update or delete on public.visitor_days for each row execute function private.ping();

-- Many phones share one mobile network address, so the limit only stops a script inflating the count.
create function public.confirm_age(p_visitor uuid) returns void language plpgsql security definer set search_path = '' as $$
declare n bytea := private.network();
begin
  if p_visitor is null then return; end if;
  if n is not null and (select count(*) from private.age_confirmations where network = n and created_at > now() - interval '1 hour') >= 300 then return; end if;
  insert into private.age_confirmations (visitor, network) values (p_visitor, n) on conflict do nothing;
  if found then
    insert into public.visitor_days as d (day, visitors) values ((now() at time zone 'Africa/Lagos')::date, 1) on conflict (day) do update set visitors = d.visitors + 1;
  end if;
end $$;
revoke execute on function public.confirm_age(uuid) from public;
grant execute on function public.confirm_age(uuid) to anon, authenticated;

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
    if c.id is null or label is null or n is null or n < c.min_order or n > private.contacts_free(c.id) or n::bigint * amount > 100000000 then return; end if;
    title := 'WhatsApp Contacts'; detail := n || ' · ' || label || ' · ' || c.city || ' · ' || c.interest; price := amount * n;
  when 'fire' then
    select * into k from public.packages where id = sel->>'packageId' and active;
    if k.id is null then return; end if;
    title := k.name || ' Fire Campaign'; detail := array_to_string(k.items, ' · '); price := k.price;
  else return;
  end case;
end $$;
