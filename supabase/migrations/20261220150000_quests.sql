-- Quests: admins post a target for a brand. WhatsAppers opt in, share their own link, and are paid for each confirmed result,
-- plus a bonus for reaching the target. Earnings go into the WhatsAppers wallet, apart from any pot.

------------------------------------------------------------ tables

create table public.quests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('orders', 'bookings', 'deals')),
  title text not null check (length(title) between 3 and 80),
  brand text not null check (length(brand) between 2 and 60),
  brief text not null check (length(brief) between 10 and 1500),  -- for the WhatsApper
  offer text not null check (length(offer) between 10 and 1500),  -- for the customer
  reward int not null check (reward between 1 and 10000000),
  target int not null check (target between 1 and 1000),          -- per week when weeks > 1
  bonus int not null check (bonus between 0 and 10000000),
  weeks int not null check (weeks between 1 and 12),
  places int not null check (places between 1 and 1000),
  joined int not null default 0,
  ends_at timestamptz not null,
  status text not null default 'Draft' check (status in ('Draft', 'Live', 'Ended')),
  created_at timestamptz not null default now(),
  check (joined <= places),
  check ((reward::bigint * target + bonus) * weeks * places <= 100000000)
);

create table public.quest_times (
  id uuid primary key default gen_random_uuid(),
  quest_id uuid not null references public.quests on delete cascade,
  starts_at timestamptz not null,
  capacity int not null check (capacity between 1 and 100),
  unique (quest_id, starts_at)
);

create table public.quest_entries (
  id uuid primary key default gen_random_uuid(),
  quest_id uuid not null references public.quests on delete cascade,
  user_id uuid references public.profiles on delete set null,
  code text not null unique,
  clicks int not null default 0,
  joined_at timestamptz not null default now(),
  unique (quest_id, user_id)
);
create index on public.quest_entries (user_id);
create table private.quest_clicks (
  entry_id uuid references public.quest_entries on delete cascade, visitor uuid, network bytea, created_at timestamptz not null default now(),
  primary key (entry_id, visitor)
);
create index on private.quest_clicks (network, created_at desc);

-- What the WhatsApper sees of each customer: when, and whether it counted.
create table public.quest_results (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.quest_entries on delete cascade,
  week int not null,
  time_id uuid references public.quest_times on delete set null,
  starts_at timestamptz,
  status text not null default 'New' check (status in ('New', 'Attended', 'Approved', 'Rejected')),
  reward int not null,
  bonus int not null default 0,
  note text not null default '',
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index on public.quest_results (entry_id);
create index on public.quest_results (time_id);
-- Who the customer is: for admins only.
create table public.quest_customers (
  result_id uuid primary key references public.quest_results on delete cascade,
  quest_id uuid not null references public.quests on delete cascade,
  name text not null, phone text not null, request text not null default '', consent text not null, flag text not null default '',
  visitor uuid, network bytea, created_at timestamptz not null default now()
);
create index on public.quest_customers (quest_id, phone);
create index on public.quest_customers (quest_id, network, created_at desc);

------------------------------------------------------------ money

create or replace function private.whatsapper_balance(p_user uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(reward) from public.referrals where referrer_id = p_user and status = 'Approved'), 0)
       + coalesce((select sum(r.reward + r.bonus) from public.quest_results r join public.quest_entries e on e.id = r.entry_id where e.user_id = p_user and r.status = 'Approved'), 0)
       - coalesce((select sum(amount) from public.payouts where user_id = p_user and source = 'whatsappers' and status <> 'Rejected'), 0) $$;

create or replace function private.before_profile_delete() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.reposts r where r.user_id = old.id and (r.status = 'In review'
      or exists (select 1 from public.prospects where repost_id = r.id and bonus_status = 'Pending'))) then
    raise exception 'This user has reposts waiting for a decision. Decide those first, or suspend them.'; end if;
  if exists (select 1 from public.referrals where referrer_id = old.id and status = 'Pending') then
    raise exception 'This user has referral rewards waiting for a decision. Decide those first, or suspend them.'; end if;
  if exists (select 1 from public.quest_results r join public.quest_entries e on e.id = r.entry_id where e.user_id = old.id and r.status in ('New', 'Attended')) then
    raise exception 'This user has quest results waiting for a decision. Decide those first, or suspend them.'; end if;
  return old;
end $$;

------------------------------------------------------------ taking a quest

create function public.join_quest(p_quest uuid) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); q public.quests;
begin
  select * into q from public.quests where id = p_quest for update;
  if q.id is null or q.status <> 'Live' or q.ends_at <= now() then raise exception 'This quest has ended.'; end if;
  if exists (select 1 from public.quest_entries where quest_id = q.id and user_id = me.id) then return; end if;
  if q.joined >= q.places then raise exception 'All the places on this quest are taken.'; end if;
  perform public.join_whatsappers();
  insert into public.quest_entries (quest_id, user_id, code) values (q.id, me.id, lower(right(private.new_id('Q'), 8)));
  update public.quests set joined = joined + 1 where id = q.id;
end $$;

create function public.leave_quest(p_entry uuid) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); e public.quest_entries;
begin
  -- The quest first, as join_quest does, then the entry, so a customer arriving now isn't lost.
  perform 1 from public.quests where id = (select quest_id from public.quest_entries where id = p_entry and user_id = me.id) for update;
  select * into e from public.quest_entries where id = p_entry and user_id = me.id for update;
  if e.id is null then raise exception 'You’re not on this quest.'; end if;
  if exists (select 1 from public.quest_results where entry_id = e.id) then raise exception 'Customers have already come through your link, so you can’t leave this quest.'; end if;
  delete from public.quest_entries where id = e.id;
  update public.quests set joined = joined - 1 where id = e.quest_id;
end $$;

------------------------------------------------------------ the customer's page

create function private.quest_week(p_joined timestamptz, p_weeks int) returns int language sql stable set search_path = '' as
$$ select case when p_weeks = 1 then 0 else floor(extract(epoch from now() - p_joined) / 604800)::int end $$;

-- The entry behind a link, if it can take another customer. Few deals close, so only closed ones count towards a deal target.
create function private.open_quest(p_code text) returns table (e public.quest_entries, q public.quests) language sql stable security definer set search_path = '' as $$
  select e, q from public.quest_entries e join public.quests q on q.id = e.quest_id
  where e.code = lower(p_code) and q.status = 'Live' and q.ends_at > now() and private.is_active(e.user_id) and private.quest_week(e.joined_at, q.weeks) < q.weeks
    and (select count(*) from public.quest_results r where r.entry_id = e.id and r.week = private.quest_week(e.joined_at, q.weeks) and (r.status = 'Approved' or (q.kind <> 'deals' and r.status <> 'Rejected'))) < q.target $$;

create function private.time_left(p_time uuid) returns int language sql stable security definer set search_path = '' as $$
  select t.capacity - (select count(*) from public.quest_results where time_id = t.id and status <> 'Rejected')::int from public.quest_times t where t.id = p_time $$;

create function public.quest_offer(p_code text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l record;
begin
  select * into l from private.open_quest(p_code);
  if (l.q).id is null then return null; end if;
  return jsonb_build_object('kind', (l.q).kind, 'title', (l.q).title, 'brand', (l.q).brand, 'offer', (l.q).offer, 'times', (
    select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'at', t.starts_at) order by t.starts_at), '[]') from public.quest_times t
    where (l.q).kind <> 'orders' and t.quest_id = (l.q).id and t.starts_at > now() + interval '1 hour' and private.time_left(t.id) > 0));
end $$;

create function public.track_quest(p_code text, p_visitor uuid) returns text language plpgsql security definer set search_path = '' as $$
declare l record; n bytea := private.network();
begin
  select * into l from private.open_quest(p_code);
  if (l.q).id is null or p_visitor is null then return 'closed'; end if;
  if auth.uid() = (l.e).user_id then return 'own'; end if;
  if n is not null and (select count(*) from private.quest_clicks where network = n and created_at > now() - interval '1 hour') >= 200 then return 'clicked'; end if;
  insert into private.quest_clicks (entry_id, visitor, network) values ((l.e).id, p_visitor, n) on conflict do nothing;
  if found then update public.quest_entries set clicks = clicks + 1 where id = (l.e).id; end if;
  return 'clicked';
end $$;

-- Places an order request or books a time. Anything odd is marked for the admin, not revealed to whoever is typing.
create function public.quest_sign_up(p_code text, p_visitor uuid, p_name text, p_phone text, p_request text, p_time uuid, p_consent boolean) returns void language plpgsql security definer set search_path = '' as $$
declare l record; t public.quest_times; tel text := private.phone(p_phone); n bytea := private.network(); made uuid; why text[] := '{}';
begin
  perform 1 from public.quest_entries where code = lower(p_code) for update;
  select * into l from private.open_quest(p_code);
  if (l.q).id is null then raise exception 'This offer has ended.'; end if;
  if auth.uid() = (l.e).user_id then raise exception 'This is your own quest link, so it doesn’t count.'; end if;
  if p_consent is not true then raise exception 'Tick the box to agree.'; end if;
  if trim(coalesce(p_name, '')) = '' or tel !~ '^\d{10,15}$' then raise exception 'Enter your name and a valid phone number.'; end if;
  if (l.q).kind = 'orders' and trim(coalesce(p_request, '')) = '' then raise exception 'Say what you’d like to order.'; end if;
  if p_visitor is null or (select count(*) from public.quest_customers where quest_id = (l.q).id and visitor = p_visitor) >= 3
    or (n is not null and (select count(*) from public.quest_customers where quest_id = (l.q).id and network = n and created_at > now() - interval '1 hour') >= 30) then
    raise exception 'We can’t take another request from you right now. Try again later.'; end if;
  if (l.q).kind <> 'orders' then
    select * into t from public.quest_times where id = p_time and quest_id = (l.q).id for update;
    if t.id is null or t.starts_at <= now() or private.time_left(t.id) < 1 then raise exception 'That time has just been taken. Choose another.'; end if;
  end if;
  if exists (select 1 from public.profiles where id = (l.e).user_id and private.phone(mobile) = tel) then why := why || 'WhatsApper’s own number'::text; end if;
  if exists (select 1 from public.quest_customers where quest_id = (l.q).id and phone = tel) then why := why || 'Number already used on this quest'::text; end if;
  if n is not null and (select count(*) from public.quest_customers c join public.quest_results r on r.id = c.result_id where r.entry_id = (l.e).id and c.network = n) >= 3 then why := why || 'Several customers from one network'::text; end if;
  insert into public.quest_results (entry_id, week, time_id, starts_at, reward) values ((l.e).id, private.quest_week((l.e).joined_at, (l.q).weeks), t.id, t.starts_at, (l.q).reward) returning id into made;
  insert into public.quest_customers (result_id, quest_id, name, phone, request, consent, flag, visitor, network)
  values (made, (l.q).id, left(trim(p_name), 80), tel, left(trim(coalesce(p_request, '')), 500), format('18 or older; agreed that WhatsAppOnFire and %s may contact them about %s', (l.q).brand, (l.q).title), array_to_string(why, ' · '), p_visitor, n);
end $$;

------------------------------------------------------------ admin

-- Once someone has joined, what they were promised can't change.
create function public.admin_save_quest(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.quests; made uuid := p_id; ends timestamptz := nullif(p->>'endsAt', '')::timestamptz;
begin
  perform private.require_admin();
  if ends <= now() then raise exception 'Choose an end date in the future.'; end if;
  if p_id is null then
    insert into public.quests (kind, title, brand, brief, offer, reward, target, bonus, weeks, places, ends_at)
    values (p->>'kind', trim(p->>'title'), trim(p->>'brand'), trim(p->>'brief'), trim(p->>'offer'), (p->>'reward')::int, (p->>'target')::int, (p->>'bonus')::int, (p->>'weeks')::int, (p->>'places')::int, ends) returning id into made;
  else
    select * into q from public.quests where id = p_id for update;
    if q.id is null or q.status = 'Ended' then raise exception 'This quest has ended.'; end if;
    if (p->>'places')::int < q.joined then raise exception '% people have already joined, so keep at least that many places.', q.joined; end if;
    if q.status = 'Live' and p->>'kind' <> q.kind then raise exception 'A live quest can’t change type.'; end if;
    if q.joined > 0 and (p->>'kind', (p->>'reward')::int, (p->>'target')::int, (p->>'bonus')::int, (p->>'weeks')::int) is distinct from (q.kind, q.reward, q.target, q.bonus, q.weeks) then
      raise exception 'People have joined, so the target and rewards can’t change.'; end if;
    update public.quests set kind = p->>'kind', title = trim(p->>'title'), brand = trim(p->>'brand'), brief = trim(p->>'brief'), offer = trim(p->>'offer'), reward = (p->>'reward')::int, target = (p->>'target')::int,
      bonus = (p->>'bonus')::int, weeks = (p->>'weeks')::int, places = (p->>'places')::int, ends_at = ends where id = p_id;
  end if;
  perform private.log(case when p_id is null then 'Created quest' else 'Edited quest' end, p->>'title');
  return made;
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format then
  raise exception 'Check the details. A quest can promise up to ₦100,000,000 in all, and run for up to 12 weeks.';
end $$;

create function public.admin_set_quest_status(p_id uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
declare q public.quests;
begin
  perform private.require_admin();
  select * into q from public.quests where id = p_id for update;
  if ((q.status = 'Draft' and p_status = 'Live') or (q.status = 'Live' and p_status = 'Ended')) is not true then raise exception 'This quest can’t change to that.'; end if;
  if p_status = 'Live' then
    if q.ends_at <= now() then raise exception 'Choose an end date in the future.'; end if;
    if q.kind <> 'orders' and not exists (select 1 from public.quest_times where quest_id = q.id and starts_at > now()) then raise exception 'Add times customers can book first.'; end if;
  end if;
  update public.quests set status = p_status where id = p_id;
  perform private.log(case p_status when 'Live' then 'Opened quest' else 'Ended quest' end, q.title);
end $$;

create function public.admin_delete_quest(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare q public.quests;
begin
  perform private.require_admin();
  select * into q from public.quests where id = p_id for update;
  if q.joined > 0 then raise exception 'People have joined this quest. End it instead.'; end if;
  delete from public.quests where id = p_id;
  perform private.log('Deleted quest', q.title);
end $$;

create function public.admin_add_quest_times(p_quest uuid, p_times timestamptz[], p_capacity int) returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_admin();
  if not exists (select 1 from public.quests where id = p_quest and status <> 'Ended' and kind <> 'orders') then raise exception 'This quest doesn’t take bookings.'; end if;
  if coalesce(cardinality(p_times), 0) not between 1 and 500 then raise exception 'Add between 1 and 500 times at once.'; end if;
  insert into public.quest_times (quest_id, starts_at, capacity) select distinct p_quest, x, p_capacity from unnest(p_times) x where x > now() on conflict do nothing;
  get diagnostics n = row_count;
  perform private.log('Added booking times', n || ' to ' || (select title from public.quests where id = p_quest));
  return n;
exception when check_violation or not_null_violation then raise exception 'Each time can take 1 to 100 people.';
end $$;

create function public.admin_remove_quest_time(p_time uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  perform 1 from public.quest_times where id = p_time for update;
  if exists (select 1 from public.quest_results where time_id = p_time and status <> 'Rejected') then raise exception 'Someone has booked this time. Move or reject their booking first.'; end if;
  delete from public.quest_times where id = p_time;
  perform private.log('Removed a booking time');
end $$;

create function public.admin_move_booking(p_result uuid, p_time uuid) returns void language plpgsql security definer set search_path = '' as $$
declare t public.quest_times;
begin
  perform private.require_admin();
  select x.* into t from public.quest_times x join public.quest_entries e on e.quest_id = x.quest_id join public.quest_results r on r.entry_id = e.id where x.id = p_time and r.id = p_result for update of x;
  if t.id is null or t.starts_at <= now() or private.time_left(t.id) < 1 then raise exception 'That time isn’t free.'; end if;
  update public.quest_results set time_id = t.id, starts_at = t.starts_at where id = p_result and status = 'New';
  if not found then raise exception 'This booking has already been decided.'; end if;
  perform private.log('Moved a booking', to_char(t.starts_at at time zone 'Africa/Lagos', 'DD Mon HH24:MI'));
end $$;

-- Confirms, turns down or takes back results. The bonus belongs to the result that reaches the target, so it follows every change.
create function public.admin_decide_quest_results(p_ids uuid[], p_status text, p_note text default '') returns void language plpgsql security definer set search_path = '' as $$
declare x record; r public.quest_results; n int := 0;
begin
  perform private.require_admin();
  if p_status not in ('Attended', 'Approved', 'Rejected') or p_status is null then raise exception 'Choose a decision.'; end if;
  if p_status = 'Rejected' and trim(coalesce(p_note, '')) = '' then raise exception 'Give the WhatsApper a reason.'; end if;
  for x in select a.id, e.id entry, e.user_id, q.kind, q.target, q.bonus from public.quest_results a join public.quest_entries e on e.id = a.entry_id join public.quests q on q.id = e.quest_id where a.id = any (p_ids) order by e.user_id, e.id, a.created_at, a.id loop
    if x.user_id is not null then perform private.lock_balance(x.user_id); end if;
    perform 1 from public.quest_entries where id = x.entry for update;
    select * into r from public.quest_results where id = x.id for update;
    continue when r.status = p_status or r.status = 'Rejected' or (r.status = 'Approved' and p_status <> 'Rejected') or (p_status = 'Attended' and x.kind <> 'deals');
    if p_status <> 'Rejected' and r.starts_at > now() then raise exception 'This booking hasn’t happened yet.'; end if;
    update public.quest_results set status = p_status, note = left(trim(coalesce(p_note, '')), 300), decided_at = now(), bonus = 0 where id = r.id;
    update public.quest_results set bonus = 0 where entry_id = r.entry_id and week = r.week and bonus > 0;
    if (select count(*) from public.quest_results where entry_id = r.entry_id and week = r.week and status = 'Approved') >= x.target then
      update public.quest_results set bonus = x.bonus where id = (select id from public.quest_results where entry_id = r.entry_id and week = r.week and status = 'Approved' order by decided_at desc, id limit 1); end if;
    if r.status = 'Approved' and private.whatsapper_balance(x.user_id) < 0 then raise exception 'They have already withdrawn this money. Reject their payout first.'; end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'That has already been decided.'; end if;
  perform private.log(case p_status when 'Approved' then 'Confirmed quest results' when 'Attended' then 'Marked quest bookings as attended' else 'Rejected quest results' end, n || ' result' || case when n = 1 then '' else 's' end);
end $$;

------------------------------------------------------------ who can read what

do $$ declare t text; begin
  foreach t in array array['quests', 'quest_times', 'quest_entries', 'quest_results', 'quest_customers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('create policy admin_read on public.%I for select to authenticated using ((select private.is_admin()))', t);
    execute format('create trigger ping after insert or update or delete on public.%I for each row execute function private.ping()', t);
  end loop;
end $$;
create policy public_read on public.quests for select to anon, authenticated using (status <> 'Draft');
create policy own_read on public.quest_entries for select to authenticated using (user_id = (select auth.uid()));
create policy own_read on public.quest_results for select to authenticated using (entry_id in (select id from public.quest_entries where user_id = (select auth.uid())));
grant select on public.quests to anon, authenticated;
grant select on public.quest_times, public.quest_entries, public.quest_results to authenticated;
grant select (result_id, quest_id, name, phone, request, flag, created_at) on public.quest_customers to authenticated;

revoke execute on function public.quest_offer(text), public.track_quest(text, uuid), public.quest_sign_up(text, uuid, text, text, text, uuid, boolean) from public;
grant execute on function public.quest_offer(text), public.track_quest(text, uuid), public.quest_sign_up(text, uuid, text, text, text, uuid, boolean) to anon, authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('join_quest', 'leave_quest', 'admin_save_quest', 'admin_set_quest_status', 'admin_delete_quest', 'admin_add_quest_times', 'admin_remove_quest_time', 'admin_move_booking', 'admin_decide_quest_results') loop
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
    when tg_table_name = 'referrals' then array['wof:admin', 'wof:user:' || (r->>'referrer_id')]
    when tg_table_name = 'quests' then array['wof:public', 'wof:admin']
    when tg_table_name = 'quest_results' then array['wof:admin', 'wof:user:' || (select user_id::text from public.quest_entries where id = (r->>'entry_id')::uuid)]
    when tg_table_name in ('affiliate_rounds', 'referral_details', 'quest_times', 'quest_customers') then array['wof:admin']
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
  -- The public leaderboard is worked out from several tables.
  if tg_table_name = 'affiliate_rounds' or (tg_table_name = 'referrals' and (r->>'status' <> 'Signed up' or (tg_op = 'UPDATE' and to_jsonb(old)->>'status' <> 'Signed up')))
    or (tg_table_name = 'payouts' and r->>'source' = 'whatsappers' and r->>'status' = 'Paid')
    or (tg_table_name = 'profiles' and tg_op = 'UPDATE' and (to_jsonb(old)->'nick', to_jsonb(old)->'photo', to_jsonb(old)->'suspended') is distinct from (r->'nick', r->'photo', r->'suspended')) then
    perform realtime.send('{"table":"whatsapper_board"}', 'changed', 'wof:public', true); end if;
  if tg_table_name = 'profiles' and tg_op = 'UPDATE' and to_jsonb(old)->'photo' is distinct from r->'photo' then
    perform realtime.send('{"table":"messages"}', 'changed', 'wof:public', true); end if;
  return null;
end $$;
