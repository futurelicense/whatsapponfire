-- Quests for brands that need sign-ups or members. Neither takes bookings.

alter table public.quests drop constraint quests_kind_check, add constraint quests_kind_check check (kind in ('orders', 'signups', 'members', 'bookings', 'deals')),
  -- Where the customer finishes signing up or joining. Given to them once they've left their details.
  add column link text not null default '' check (length(link) <= 500);

create or replace function public.quest_offer(p_code text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l record;
begin
  select * into l from private.open_quest(p_code);
  if (l.q).id is null then return null; end if;
  return jsonb_build_object('kind', (l.q).kind, 'title', (l.q).title, 'brand', (l.q).brand, 'offer', (l.q).offer, 'times', (
    select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'at', t.starts_at) order by t.starts_at), '[]') from public.quest_times t
    where (l.q).kind in ('bookings', 'deals') and t.quest_id = (l.q).id and t.starts_at > now() + interval '1 hour' and private.time_left(t.id) > 0));
end $$;

-- Returns the quest's link.
drop function public.quest_sign_up(text, uuid, text, text, text, uuid, boolean);
create function public.quest_sign_up(p_code text, p_visitor uuid, p_name text, p_phone text, p_request text, p_time uuid, p_consent boolean) returns text language plpgsql security definer set search_path = '' as $$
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
  if (l.q).kind in ('bookings', 'deals') then
    select * into t from public.quest_times where id = p_time and quest_id = (l.q).id for update;
    if t.id is null or t.starts_at <= now() or private.time_left(t.id) < 1 then raise exception 'That time has just been taken. Choose another.'; end if;
  end if;
  if exists (select 1 from public.profiles where id = (l.e).user_id and private.phone(mobile) = tel) then why := why || 'WhatsApper’s own number'::text; end if;
  if exists (select 1 from public.quest_customers where quest_id = (l.q).id and phone = tel) then why := why || 'Number already used on this quest'::text; end if;
  if n is not null and (select count(*) from public.quest_customers c join public.quest_results r on r.id = c.result_id where r.entry_id = (l.e).id and c.network = n) >= 3 then why := why || 'Several customers from one network'::text; end if;
  insert into public.quest_results (entry_id, week, time_id, starts_at, reward) values ((l.e).id, private.quest_week((l.e).joined_at, (l.q).weeks), t.id, t.starts_at, (l.q).reward) returning id into made;
  insert into public.quest_customers (result_id, quest_id, name, phone, request, consent, flag, visitor, network)
  values (made, (l.q).id, left(trim(p_name), 80), tel, left(trim(coalesce(p_request, '')), 500), format('18 or older; agreed that WhatsAppOnFire and %s may contact them about %s', (l.q).brand, (l.q).title), array_to_string(why, ' · '), p_visitor, n);
  return (l.q).link;
end $$;
revoke execute on function public.quest_sign_up(text, uuid, text, text, text, uuid, boolean) from public;
grant execute on function public.quest_sign_up(text, uuid, text, text, text, uuid, boolean) to anon, authenticated;

create or replace function public.admin_save_quest(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.quests; made uuid := p_id; ends timestamptz := nullif(p->>'endsAt', '')::timestamptz;
begin
  perform private.require_admin();
  if ends <= now() then raise exception 'Choose an end date in the future.'; end if;
  if trim(coalesce(p->>'link', '')) !~* '^(https?://\S+)?$' then raise exception 'The link must start with http:// or https://.'; end if;
  if p_id is null then
    insert into public.quests (kind, title, brand, brief, offer, reward, target, bonus, weeks, places, ends_at, link)
    values (p->>'kind', trim(p->>'title'), trim(p->>'brand'), trim(p->>'brief'), trim(p->>'offer'), (p->>'reward')::int, (p->>'target')::int, (p->>'bonus')::int, (p->>'weeks')::int, (p->>'places')::int, ends, trim(coalesce(p->>'link', ''))) returning id into made;
  else
    select * into q from public.quests where id = p_id for update;
    if q.id is null or q.status = 'Ended' then raise exception 'This quest has ended.'; end if;
    if (p->>'places')::int < q.joined then raise exception '% people have already joined, so keep at least that many places.', q.joined; end if;
    if q.status = 'Live' and p->>'kind' <> q.kind then raise exception 'A live quest can’t change type.'; end if;
    if q.joined > 0 and (p->>'kind', (p->>'reward')::int, (p->>'target')::int, (p->>'bonus')::int, (p->>'weeks')::int) is distinct from (q.kind, q.reward, q.target, q.bonus, q.weeks) then
      raise exception 'People have joined, so the target and rewards can’t change.'; end if;
    update public.quests set kind = p->>'kind', title = trim(p->>'title'), brand = trim(p->>'brand'), brief = trim(p->>'brief'), offer = trim(p->>'offer'), reward = (p->>'reward')::int, target = (p->>'target')::int,
      bonus = (p->>'bonus')::int, weeks = (p->>'weeks')::int, places = (p->>'places')::int, ends_at = ends, link = trim(coalesce(p->>'link', '')) where id = p_id;
  end if;
  perform private.log(case when p_id is null then 'Created quest' else 'Edited quest' end, p->>'title');
  return made;
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format then
  raise exception 'Check the details. A quest can promise up to ₦100,000,000 in all, and run for up to 12 weeks.';
end $$;

create or replace function public.admin_set_quest_status(p_id uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
declare q public.quests;
begin
  perform private.require_admin();
  select * into q from public.quests where id = p_id for update;
  if ((q.status = 'Draft' and p_status = 'Live') or (q.status = 'Live' and p_status = 'Ended')) is not true then raise exception 'This quest can’t change to that.'; end if;
  if p_status = 'Live' then
    if q.ends_at <= now() then raise exception 'Choose an end date in the future.'; end if;
    if q.kind in ('bookings', 'deals') and not exists (select 1 from public.quest_times where quest_id = q.id and starts_at > now()) then raise exception 'Add times customers can book first.'; end if;
  end if;
  update public.quests set status = p_status where id = p_id;
  perform private.log(case p_status when 'Live' then 'Opened quest' else 'Ended quest' end, q.title);
end $$;

create or replace function public.admin_add_quest_times(p_quest uuid, p_times timestamptz[], p_capacity int) returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_admin();
  if not exists (select 1 from public.quests where id = p_quest and status <> 'Ended' and kind in ('bookings', 'deals')) then raise exception 'This quest doesn’t take bookings.'; end if;
  if coalesce(cardinality(p_times), 0) not between 1 and 500 then raise exception 'Add between 1 and 500 times at once.'; end if;
  insert into public.quest_times (quest_id, starts_at, capacity) select distinct p_quest, x, p_capacity from unnest(p_times) x where x > now() on conflict do nothing;
  get diagnostics n = row_count;
  perform private.log('Added booking times', n || ' to ' || (select title from public.quests where id = p_quest));
  return n;
exception when check_violation or not_null_violation then raise exception 'Each time can take 1 to 100 people.';
end $$;
