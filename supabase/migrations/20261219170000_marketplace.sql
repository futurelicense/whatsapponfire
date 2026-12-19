-- WhatsAppOnFire marketplace.
-- Browsers may only read (through row level security). Every change goes through a function below,
-- so prices, balances and permissions are decided here and not by the client.
-- Errors raised with the default code (P0001) are written for users and shown as they are.

create schema private;
grant usage on schema private to anon, authenticated;
alter default privileges revoke execute on functions from public;

------------------------------------------------------------ tables

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null check (length(name) between 1 and 80),
  email text not null,
  mobile text not null default '',
  state text not null default '',
  nick text not null check (nick ~ '^[A-Za-z0-9_]{2,24}$'),
  nick_key text generated always as (regexp_replace(lower(nick), '[^a-z0-9]', '', 'g')) stored unique,
  role text not null default 'member' check (role in ('member', 'admin')),
  suspended boolean not null default false,
  created_at timestamptz not null default now()
);

-- An application and its listing are the same row: approving it is what lists it.
create table public.partners (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles on delete set null,
  demo boolean not null default false,
  role text not null check (role in ('influencer', 'creator')),
  name text not null check (length(name) between 1 and 40),
  city text not null check (length(city) between 1 and 40),
  niche text not null check (length(niche) between 1 and 40),
  contacts int not null default 0 check (contacts >= 0),
  views int not null default 0 check (views between 0 and contacts),
  base int not null default 0,
  rate45 int not null default 0,
  rate60 int not null default 0,
  rate120 int not null default 0,
  portfolio text not null default '' check (portfolio = '' or (portfolio ~* '^https?://' and length(portfolio) <= 500)),
  tier text not null default 'New',
  rating text,
  status text not null default 'Pending review' check (status in ('Pending review', 'Approved', 'Rejected')),
  created_at timestamptz not null default now(),
  check (case role when 'influencer' then base between 100 and 100000000
    else least(rate45, rate60, rate120) >= 100 and greatest(rate45, rate60, rate120) <= 100000000 end)
);
create unique index one_open_application on public.partners (owner_id, role) where status <> 'Rejected';

create table public.cart_lines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  selection jsonb not null,
  brief jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create index on public.cart_lines (user_id);

create table public.orders (
  id text primary key,
  user_id uuid references public.profiles on delete set null,
  business text not null check (length(business) between 1 and 80),
  email text not null check (length(email) between 3 and 200),
  created_at timestamptz not null default now()
);
create index on public.orders (user_id);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders on delete cascade,
  position int not null,
  business text not null,
  kind text not null check (kind in ('shoutout', 'ugc', 'leads', 'fire')),
  title text not null,
  detail text not null,
  price int not null check (price > 0),
  partner_id uuid references public.partners on delete set null,
  reach int not null default 0,
  commission int not null default 0 check (commission between 0 and 100),
  fee int generated always as (round(price * commission / 100.0)::int) stored,
  brief jsonb not null,
  status text not null default 'Confirmed' check (status in ('Confirmed', 'In progress', 'In review', 'Completed', 'Cancelled')),
  proof_url text,
  proof_note text,
  created_at timestamptz not null default now()
);
create index on public.order_items (order_id);
create index on public.order_items (partner_id);

create table public.payouts (
  id text primary key,
  user_id uuid references public.profiles on delete set null,
  amount int not null check (amount > 0),
  status text not null default 'Requested' check (status in ('Requested', 'Approved', 'Paid (demo)', 'Rejected')),
  created_at timestamptz not null default now()
);
create index on public.payouts (user_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  room text not null check (room in ('general', 'business', 'influencers', 'creators', 'help')),
  user_id uuid references public.profiles on delete set null,
  nick text not null,
  body text not null check (length(body) between 1 and 300),
  system boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create index on public.messages (created_at desc);
create index on public.messages (user_id, created_at desc);

create table public.reports (
  message_id uuid references public.messages on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  primary key (message_id, user_id)
);

create table public.settings (
  id int primary key default 1 check (id = 1),
  support text not null,
  influencer_commission int not null check (influencer_commission between 0 and 100),
  ugc_commission int not null check (ugc_commission between 0 and 100),
  rules text not null check (length(rules) <= 500),
  muted_rooms text[] not null default '{}'
);

------------------------------------------------------------ helpers

create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin' and not suspended) $$;

create function private.is_active(p_user uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.profiles where id = p_user and not suspended) $$;

create function private.owns_order(p_order text) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.orders where id = p_order and user_id = (select auth.uid())) $$;

create function private.owns_partner(p_partner uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.partners where id = p_partner and owner_id = (select auth.uid())) $$;

grant execute on function private.is_admin(), private.is_active(uuid), private.owns_order(text), private.owns_partner(uuid) to anon, authenticated;

-- The signed-in, non-suspended user, locked so that one person's changes run one at a time.
create function private.me() returns public.profiles language plpgsql security definer set search_path = '' as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid() for no key update;
  if p.id is null then raise exception 'Sign in to continue.'; end if;
  if p.suspended then raise exception 'This account has been suspended.'; end if;
  return p;
end $$;

create function private.require_admin() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Only admins can do this.'; end if;
end $$;

create function private.new_id(prefix text) returns text language sql volatile set search_path = '' as $$
  select prefix || '-' || string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + get_byte(b, i) % 31, 1), '')
  from (select extensions.gen_random_bytes(8) b) r, generate_series(0, 7) i $$;

create function private.balance(p_user uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(i.price - i.fee) from public.order_items i join public.partners p on p.id = i.partner_id
                   where p.owner_id = p_user and i.status = 'Completed'), 0)
       - coalesce((select sum(amount) from public.payouts where user_id = p_user and status <> 'Rejected'), 0) $$;

-- Held while a partner's money is checked and changed, so two requests can't both spend it.
create function private.lock_balance(p_user uuid) returns void language sql volatile set search_path = '' as
$$ select pg_advisory_xact_lock(hashtextextended('balance:' || p_user::text, 0)) $$;

create function private.nick_key(p_nick text) returns text language sql immutable set search_path = '' as
$$ select regexp_replace(lower(p_nick), '[^a-z0-9]', '', 'g') $$;
create function private.nick_reserved(p_nick text) returns boolean language sql immutable set search_path = '' as
$$ select private.nick_key(p_nick) like '%fireteam%' or private.nick_key(p_nick) in ('admin', 'moderator', 'support') or length(private.nick_key(p_nick)) < 2 $$;

-- Current title and price of a selection. title is null when it can't be bought.
-- src/lib/domain.ts shows the same prices; checkout refuses if the two ever differ.
create function private.quote(sel jsonb, out title text, out detail text, out price int, out partner_id uuid, out reach int, out commission int)
language plpgsql stable security definer set search_path = '' as $$
declare p public.partners; s public.settings; label text; extra int; n int;
begin
  select * into s from public.settings;
  reach := 0; commission := 0;
  if sel->>'kind' in ('shoutout', 'ugc') then
    select * into p from public.partners x where x.id = (sel->>'partnerId')::uuid and x.status = 'Approved'
      and (x.demo or private.is_active(x.owner_id)) and x.role = case sel->>'kind' when 'ugc' then 'creator' else 'influencer' end;
    if p.id is null then return; end if;
  end if;
  case sel->>'kind'
  when 'shoutout' then
    select v.l, v.e into label, extra from (values ('link', 'Link only', 0), ('photo', 'Link + Photo', 500), ('video', 'Link + Video', 1000)) v(id, l, e) where v.id = sel->>'format';
    if label is null then return; end if;
    title := p.name || ' · ShoutOut'; detail := label || ' · 24-hour Status · ' || p.city;
    price := p.base + extra; partner_id := p.id; reach := p.views; commission := s.influencer_commission;
  when 'ugc' then
    select v.l, v.e into label, extra from (values ('45', '30–45 seconds', p.rate45), ('60', '1 minute', p.rate60), ('120', '2 minutes', p.rate120)) v(id, l, e) where v.id = sel->>'duration';
    if label is null then return; end if;
    title := p.name || ' · UGC Video'; detail := label || ' · ' || p.tier;
    price := extra; partner_id := p.id; commission := s.ugc_commission;
  when 'leads' then
    n := (sel->>'count')::int;
    select v.l, v.e into label, extra from (values ('file', 'Numbers file', 50), ('link', 'Numbers with valid link', 80)) v(id, l, e) where v.id = sel->>'leadType';
    if label is null or n is null or n not in (50, 100, 250, 500) or coalesce(length(sel->>'city') not between 1 and 40, true)
      or coalesce(length(sel->>'interest') not between 1 and 40, true) then return; end if;
    title := 'Audience Builder'; detail := n || ' · ' || label || ' · ' || (sel->>'city') || ' · ' || (sel->>'interest'); price := extra * n;
  when 'fire' then
    select v.t, v.d, v.e into title, detail, price from (values
      ('spark', 'Spark Fire Campaign', '30–45 sec emerging creator video · 3 WhatsApp influencer placements · Campaign link & report', 18000),
      ('blaze', 'Blaze Fire Campaign', '60-sec intermediate creator video · 8 WhatsApp influencer placements · Targeted opt-in lead campaign · Campaign performance report', 45000),
      ('inferno', 'Inferno Fire Campaign', '120-sec professional creator video · 15 WhatsApp influencer placements · Targeted opt-in lead campaign · Detailed campaign performance report', 95000)
    ) v(id, t, d, e) where v.id = sel->>'packageId';
  else return;
  end case;
end $$;

------------------------------------------------------------ accounts

-- Never fails on bad metadata: that would surface as an unexplained sign-up error.
create function private.on_user_created() returns trigger language plpgsql security definer set search_path = '' as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'); full_name text; first text; candidate text; n int := 1;
begin
  full_name := left(coalesce(nullif(trim(m->>'name'), ''), 'Member'), 80);
  first := left(regexp_replace(split_part(full_name, ' ', 1), '[^A-Za-z0-9_]', '', 'g'), 16);
  if private.nick_reserved(first) then first := 'Member'; end if;
  candidate := first;
  loop
    begin
      insert into public.profiles (id, name, email, mobile, state, nick)
      values (new.id, full_name, coalesce(new.email, ''), left(regexp_replace(coalesce(m->>'mobile', ''), '[^0-9]', '', 'g'), 15), left(coalesce(m->>'state', ''), 40), candidate);
      return new;
    exception when unique_violation then
      n := n + 1;
      candidate := first || case when n < 20 then n::text else (10000 + floor(random() * 9999999))::int::text end;
    end;
  end loop;
end $$;
create trigger on_user_created after insert on auth.users for each row execute function private.on_user_created();

create function private.on_email_changed() returns trigger language plpgsql security definer set search_path = '' as
$$ begin update public.profiles set email = coalesce(new.email, '') where id = new.id; return new; end $$;
create trigger on_email_changed after update of email on auth.users for each row when (old.email is distinct from new.email) execute function private.on_email_changed();

create function public.set_nick(p_nick text) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me();
begin
  if coalesce(p_nick, '') !~ '^[A-Za-z0-9_]{2,24}$' then raise exception 'Use 2–24 letters, numbers or underscores.'; end if;
  if private.nick_reserved(p_nick) then raise exception 'That nickname is reserved.'; end if;
  update public.profiles set nick = p_nick where id = me.id;
exception when unique_violation then raise exception 'That nickname is already taken.';
end $$;

------------------------------------------------------------ cart and checkout

create function public.add_to_cart(p_selection jsonb, p_brief jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); q record; b jsonb;
begin
  select * into q from private.quote(p_selection);
  if q.title is null then raise exception 'That option is no longer available.'; end if;
  if private.owns_partner(q.partner_id) then raise exception 'You can’t book your own profile.'; end if;
  if (select count(*) from public.cart_lines where user_id = me.id) >= 30 then raise exception 'Your cart is full. Check out first.'; end if;
  b := jsonb_build_object('brand', left(trim(coalesce(p_brief->>'brand', '')), 80), 'objective', left(trim(coalesce(p_brief->>'objective', '')), 1000),
    'link', left(trim(coalesce(p_brief->>'link', '')), 500), 'asset', left(trim(coalesce(p_brief->>'asset', '')), 500));
  if b->>'brand' = '' or b->>'objective' = '' then raise exception 'Enter your brand and campaign objective.'; end if;
  if p_selection->>'kind' = 'shoutout' and b->>'link' = '' then raise exception 'Enter the link to promote.'; end if;
  if (b->>'link' <> '' and b->>'link' !~* '^https?://') or (b->>'asset' <> '' and b->>'asset' !~* '^https?://') then
    raise exception 'Links must start with http:// or https://.'; end if;
  insert into public.cart_lines (user_id, selection, brief) values (me.id, jsonb_strip_nulls(jsonb_build_object(
    'kind', p_selection->>'kind', 'partnerId', p_selection->>'partnerId', 'format', p_selection->>'format', 'duration', p_selection->>'duration',
    'leadType', p_selection->>'leadType', 'city', p_selection->>'city', 'interest', p_selection->>'interest', 'count', (p_selection->>'count')::int,
    'packageId', p_selection->>'packageId')), b);
end $$;

create function public.remove_from_cart(p_line uuid) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me();
begin delete from public.cart_lines where id = p_line and user_id = me.id; end $$;

-- p_expected_total is what the buyer saw. If any price moved, they confirm again.
create function public.checkout(p_business text, p_email text, p_expected_total int) returns text language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); order_id text := private.new_id('WOF'); line record; q record; total bigint := 0; n int := 0;
begin
  if trim(coalesce(p_business, '')) = '' or coalesce(p_email, '') !~ '^\S+@\S+$' then raise exception 'Enter your business name and billing email.'; end if;
  insert into public.orders (id, user_id, business, email) values (order_id, me.id, left(trim(p_business), 80), left(p_email, 200));
  for line in select * from public.cart_lines where user_id = me.id order by created_at, id loop
    select * into q from private.quote(line.selection);
    if q.title is null then raise exception 'Remove the unavailable items before checking out.'; end if;
    if private.owns_partner(q.partner_id) then raise exception 'You can’t book your own profile.'; end if;
    n := n + 1; total := total + q.price;
    insert into public.order_items (order_id, position, business, kind, title, detail, price, partner_id, reach, commission, brief)
    values (order_id, n, left(trim(p_business), 80), line.selection->>'kind', q.title, q.detail, q.price, q.partner_id, q.reach, q.commission, line.brief);
  end loop;
  if n = 0 then raise exception 'Your cart is empty.'; end if;
  if total is distinct from p_expected_total then raise exception 'Your cart changed. Check the new total and confirm again.'; end if;
  delete from public.cart_lines where user_id = me.id;
  return order_id;
end $$;

------------------------------------------------------------ partners

create function public.apply_as_partner(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); influencer boolean := p->>'role' = 'influencer';
begin
  if influencer and (p->>'views')::int > (p->>'contacts')::int then raise exception 'Average views cannot be higher than your contact base.'; end if;
  insert into public.partners (owner_id, role, name, city, niche, contacts, views, base, rate45, rate60, rate120, portfolio)
  values (me.id, p->>'role', trim(p->>'name'), p->>'city', trim(p->>'niche'),
    case when influencer then (p->>'contacts')::int else 0 end, case when influencer then (p->>'views')::int else 0 end, case when influencer then (p->>'base')::int else 0 end,
    case when influencer then 0 else (p->'rates'->>'45')::int end, case when influencer then 0 else (p->'rates'->>'60')::int end, case when influencer then 0 else (p->'rates'->>'120')::int end,
    case when influencer then '' else coalesce(p->>'portfolio', '') end);
exception
  when unique_violation then raise exception 'You already have an application for this track.';
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Check your details. Rates must be whole naira, at least ₦100.';
end $$;

create function private.my_job(p_item uuid) returns public.order_items language plpgsql security definer set search_path = '' as $$
declare i public.order_items;
begin
  perform private.me();
  select * into i from public.order_items where id = p_item for update;
  if i.id is null or not private.owns_partner(i.partner_id) then raise exception 'This job belongs to another partner.'; end if;
  return i;
end $$;

create function public.start_job(p_item uuid) returns void language plpgsql security definer set search_path = '' as $$
declare i public.order_items := private.my_job(p_item);
begin
  if i.status <> 'Confirmed' then raise exception 'This job can’t be started now.'; end if;
  update public.order_items set status = 'In progress' where id = i.id;
end $$;

create function public.submit_proof(p_item uuid, p_url text, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare i public.order_items := private.my_job(p_item);
begin
  if i.status <> 'In progress' then raise exception 'Start the job before submitting delivery.'; end if;
  if coalesce(p_url, '') !~* '^https?://' or length(p_url) > 500 then raise exception 'Delivery links must start with http:// or https://.'; end if;
  update public.order_items set status = 'In review', proof_url = p_url, proof_note = left(trim(coalesce(p_note, '')), 300) where id = i.id;
end $$;

create function public.request_payout(p_amount int) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me();
begin
  perform private.lock_balance(me.id);
  if coalesce(p_amount, 0) < 1 then raise exception 'Enter a whole-naira amount.'; end if;
  if p_amount > private.balance(me.id) then raise exception 'That is more than your available balance.'; end if;
  insert into public.payouts (id, user_id, amount) values (private.new_id('WDR'), me.id, p_amount);
end $$;

------------------------------------------------------------ chat

create function public.post_message(p_room text, p_body text) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); b text := trim(coalesce(p_body, ''));
begin
  if b = '' then return; end if;
  if length(b) > 300 then raise exception 'Keep messages under 300 characters.'; end if;
  if (select p_room = any (muted_rooms) from public.settings) then raise exception 'This room is muted.'; end if;
  if (select count(*) from public.messages where user_id = me.id and created_at > now() - interval '1 minute') >= 12 then
    raise exception 'You’re sending messages too quickly. Wait a moment.'; end if;
  insert into public.messages (room, user_id, nick, body) values (p_room, me.id, me.nick, b);
end $$;

create function public.report_message(p_message uuid) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me();
begin
  insert into public.reports (message_id, user_id) select id, me.id from public.messages where id = p_message and not system on conflict do nothing;
end $$;

------------------------------------------------------------ admin

create function public.admin_set_item_status(p_item uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
declare was text; owner uuid;
begin
  perform private.require_admin();
  select p.owner_id into owner from public.order_items i join public.partners p on p.id = i.partner_id where i.id = p_item;
  if owner is not null then perform private.lock_balance(owner); end if;
  select status into was from public.order_items where id = p_item for update;
  update public.order_items set status = p_status where id = p_item;
  if was = 'Completed' and owner is not null and private.balance(owner) < 0 then
    raise exception 'The partner has already withdrawn this money. Reject their payout first.'; end if;
end $$;

create function public.admin_set_partner_status(p_partner uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.partners set status = p_status where id = p_partner;
exception when unique_violation then raise exception 'This person has a newer application for the same track.';
end $$;

create function public.admin_set_payout_status(p_payout text, p_status text) returns void language plpgsql security definer set search_path = '' as $$
declare w public.payouts;
begin
  perform private.require_admin();
  select * into w from public.payouts where id = p_payout;
  if w.user_id is not null then perform private.lock_balance(w.user_id); end if;
  select * into w from public.payouts where id = p_payout for update;
  if w.status = 'Rejected' and p_status <> 'Rejected' and w.amount > private.balance(w.user_id) then
    raise exception 'The partner no longer has enough balance for this payout.'; end if;
  update public.payouts set status = p_status where id = p_payout;
end $$;

create function public.admin_set_suspended(p_user uuid, p_suspended boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if p_user = auth.uid() then raise exception 'You can’t suspend your own account.'; end if;
  update public.profiles set suspended = p_suspended where id = p_user;
end $$;

create function public.admin_set_hidden(p_message uuid, p_hidden boolean) returns void language plpgsql security definer set search_path = '' as
$$ begin perform private.require_admin(); update public.messages set hidden = p_hidden where id = p_message; end $$;

create function public.admin_dismiss_reports(p_message uuid) returns void language plpgsql security definer set search_path = '' as
$$ begin perform private.require_admin(); delete from public.reports where message_id = p_message; end $$;

create function public.admin_set_muted(p_room text, p_muted boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.settings set muted_rooms = case when p_muted then array_append(array_remove(muted_rooms, p_room), p_room) else array_remove(muted_rooms, p_room) end where id = 1;
end $$;

create function public.admin_save_settings(p_support text, p_influencer int, p_ugc int, p_rules text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.settings set support = p_support, influencer_commission = p_influencer, ugc_commission = p_ugc, rules = p_rules where id = 1;
exception when check_violation then raise exception 'Commission must be between 0 and 100%%.';
end $$;

------------------------------------------------------------ who can read what

alter table public.profiles enable row level security;
alter table public.partners enable row level security;
alter table public.cart_lines enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payouts enable row level security;
alter table public.messages enable row level security;
alter table public.reports enable row level security;
alter table public.settings enable row level security;

create policy read on public.profiles for select to authenticated using (id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.partners for select to anon, authenticated
  using ((status = 'Approved' and (demo or private.is_active(owner_id))) or owner_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.cart_lines for select to authenticated using (user_id = (select auth.uid()));
create policy read on public.orders for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.order_items for select to authenticated
  using ((select private.is_admin()) or private.owns_order(order_id) or private.owns_partner(partner_id));
create policy read on public.payouts for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.messages for select to anon, authenticated using (not hidden or (select private.is_admin()));
create policy read on public.reports for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.settings for select to anon, authenticated using (true);

revoke all on all tables in schema public from anon, authenticated;
grant select on public.partners, public.messages, public.settings to anon, authenticated;
grant select on public.profiles, public.cart_lines, public.orders, public.order_items, public.payouts, public.reports to authenticated;

revoke execute on function
  public.set_nick(text), public.add_to_cart(jsonb, jsonb), public.remove_from_cart(uuid), public.checkout(text, text, int), public.apply_as_partner(jsonb),
  public.start_job(uuid), public.submit_proof(uuid, text, text), public.request_payout(int), public.post_message(text, text), public.report_message(uuid),
  public.admin_set_item_status(uuid, text), public.admin_set_partner_status(uuid, text), public.admin_set_payout_status(text, text),
  public.admin_set_suspended(uuid, boolean), public.admin_set_hidden(uuid, boolean), public.admin_dismiss_reports(uuid), public.admin_set_muted(text, boolean),
  public.admin_save_settings(text, int, int, text) from public, anon;
grant execute on function
  public.set_nick(text), public.add_to_cart(jsonb, jsonb), public.remove_from_cart(uuid), public.checkout(text, text, int), public.apply_as_partner(jsonb),
  public.start_job(uuid), public.submit_proof(uuid, text, text), public.request_payout(int), public.post_message(text, text), public.report_message(uuid),
  public.admin_set_item_status(uuid, text), public.admin_set_partner_status(uuid, text), public.admin_set_payout_status(text, text),
  public.admin_set_suspended(uuid, boolean), public.admin_set_hidden(uuid, boolean), public.admin_dismiss_reports(uuid), public.admin_set_muted(text, boolean),
  public.admin_save_settings(text, int, int, text) to authenticated;

------------------------------------------------------------ live updates
-- A change sends a data-free "this table changed" ping to whoever can see it; their app then re-reads through RLS.

create function private.ping() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); topics text[]; t text;
begin
  topics := case tg_table_name
    when 'messages' then array['wof:public']
    when 'settings' then array['wof:public']
    when 'partners' then array['wof:public', 'wof:admin', 'wof:user:' || (r->>'owner_id')]
    when 'profiles' then array['wof:admin', 'wof:user:' || (r->>'id')]
    when 'cart_lines' then array['wof:user:' || (r->>'user_id')]
    when 'order_items' then array['wof:admin',
      'wof:user:' || (select user_id::text from public.orders where id = r->>'order_id'),
      'wof:user:' || (select owner_id::text from public.partners where id = (r->>'partner_id')::uuid)]
    else array['wof:admin', 'wof:user:' || (r->>'user_id')] end;
  foreach t in array topics loop
    if t is not null then perform realtime.send(jsonb_build_object('table', tg_table_name), 'changed', t, true); end if;
  end loop;
  -- Suspending someone also adds or removes their public listings.
  if tg_table_name = 'profiles' and tg_op = 'UPDATE' and to_jsonb(old)->'suspended' is distinct from r->'suspended' then
    perform realtime.send('{"table":"partners"}', 'changed', 'wof:public', true); end if;
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['profiles', 'partners', 'cart_lines', 'orders', 'order_items', 'payouts', 'messages', 'reports', 'settings'] loop
    execute format('create trigger ping after insert or update or delete on public.%I for each row execute function private.ping()', t);
  end loop;
end $$;

create policy wof_listen on realtime.messages for select to anon, authenticated using (
  (select realtime.topic()) = 'wof:public'
  or (select realtime.topic()) = 'wof:user:' || (select auth.uid())::text
  or ((select realtime.topic()) = 'wof:admin' and (select private.is_admin())));

------------------------------------------------------------ starting data

insert into public.settings (support, influencer_commission, ugc_commission, rules)
values ('support@example.com', 25, 20, 'Respect other members. No spam, harassment or sharing private details.');

insert into public.partners (demo, role, name, city, niche, contacts, views, base, rating, status) values
  (true, 'influencer', 'Tomi Ade', 'Lagos', 'Fashion & lifestyle', 3200, 1450, 3500, '4.9', 'Approved'),
  (true, 'influencer', 'Chidi Connect', 'Abuja', 'Business & tech', 2100, 820, 1500, '4.8', 'Approved'),
  (true, 'influencer', 'The Port Hub', 'Port Harcourt', 'Food & lifestyle', 6100, 3150, 7500, '4.9', 'Approved'),
  (true, 'influencer', 'Ada’s Market', 'Lagos', 'Fashion & lifestyle', 2300, 670, 1500, '4.7', 'Approved'),
  (true, 'influencer', 'Kano Connect', 'Kano', 'Business & tech', 4800, 2200, 3500, '4.8', 'Approved'),
  (true, 'influencer', 'Nneka Daily', 'Abuja', 'Food & lifestyle', 950, 260, 500, '4.7', 'Approved');
insert into public.partners (demo, role, name, city, niche, tier, rate45, rate60, rate120, rating, status) values
  (true, 'creator', 'Amara Okafor', 'Lagos', 'Beauty & lifestyle', 'Professional', 20000, 30000, 50000, '4.9', 'Approved'),
  (true, 'creator', 'Daniel Eze', 'Abuja', 'Tech & product demos', 'Intermediate', 10000, 15000, 25000, '4.8', 'Approved'),
  (true, 'creator', 'Zainab Bello', 'Kano', 'Food & wellness', 'Emerging', 5000, 8000, 12000, '4.7', 'Approved'),
  (true, 'creator', 'Kemi Adebayo', 'Lagos', 'Fashion & retail', 'Professional', 22000, 32000, 52000, '4.9', 'Approved');
insert into public.messages (room, nick, body, system) values
  ('general', 'FireTeam', 'Welcome to the WhatsAppOnFire community! Introduce yourself and join the conversation.', true),
  ('help', 'FireTeam', 'Ask your marketplace questions here. Please keep conversations respectful and avoid sharing private details.', true);
