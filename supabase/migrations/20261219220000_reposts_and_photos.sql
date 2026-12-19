-- Profile photos, and repost campaigns: a brand pays a budget, approved reposters share a tracked link,
-- and each prospect is followed from click to sign-up to action.
-- A campaign is paid for, refunded and recorded as one order item of kind 'repost'.

------------------------------------------------------------ tables

alter table public.partners add column photo text check (photo is null or length(photo) <= 200);

alter table public.settings
  add column repost_commission int not null default 20 check (repost_commission between 0 and 100),
  add column repost_min_fee int not null default 500 check (repost_min_fee between 1 and 1000000),
  add column repost_min_bonus int not null default 50 check (repost_min_bonus between 0 and 1000000);

alter table public.order_items drop constraint order_items_kind_check;
alter table public.order_items add constraint order_items_kind_check check (kind in ('shoutout', 'ugc', 'leads', 'fire', 'repost'));

create table public.reposters (
  user_id uuid primary key references public.profiles on delete cascade,
  name text not null,
  channels text not null check (length(channels) between 2 and 200),
  audience int not null check (audience between 1 and 100000000),
  status text not null default 'Pending review' check (status in ('Pending review', 'Approved', 'Rejected')),
  created_at timestamptz not null default now()
);

create table public.repost_campaigns (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders on delete cascade,
  item_id uuid not null unique references public.order_items on delete cascade,
  user_id uuid references public.profiles on delete set null,
  brand text not null check (length(brand) between 1 and 80),
  title text not null check (length(title) between 3 and 80),
  -- What reposters post.
  caption text not null check (length(caption) between 10 and 700),
  asset text not null default '' check (asset = '' or (asset ~* '^https?://' and length(asset) <= 500)),
  -- What prospects see on the sign-up page.
  offer text not null check (length(offer) between 10 and 1000),
  next_url text not null default '' check (next_url = '' or (next_url ~* '^https?://' and length(next_url) <= 500)),
  fee int not null check (fee between 1 and 10000000),
  slots int not null check (slots between 1 and 1000),
  bonus int not null check (bonus between 0 and 10000000),
  max_signups int not null check (max_signups between 0 and 100000),
  commission int not null check (commission between 0 and 100),
  joined int not null default 0,
  -- Follows the order item, see private.on_repost_item.
  status text not null default 'Awaiting payment' check (status in ('Awaiting payment', 'In review', 'Live', 'Ended', 'Cancelled')),
  created_at timestamptz not null default now()
);
create index on public.repost_campaigns (user_id);

create table public.reposts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  campaign_id uuid not null references public.repost_campaigns on delete cascade,
  user_id uuid references public.profiles on delete set null,
  name text not null,
  status text not null default 'Joined' check (status in ('Joined', 'In review', 'Approved', 'Rejected', 'Expired')),
  fee int not null, commission int not null,
  proof text, proof_views int, proof_note text not null default '', review_note text not null default '',
  clicks int not null default 0, signups int not null default 0, actions int not null default 0,
  bonus_paid int not null default 0,
  gross int generated always as (case when status = 'Approved' then fee else 0 end + bonus_paid) stored,
  net int generated always as ((case when status = 'Approved' then fee else 0 end + bonus_paid)
    - round((case when status = 'Approved' then fee else 0 end + bonus_paid) * commission / 100.0)::int) stored,
  joined_at timestamptz not null default now(),
  unique (campaign_id, user_id)
);
create index on public.reposts (user_id);

-- One row per person per campaign. Whoever's link they opened first gets the credit.
create table public.prospects (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.repost_campaigns on delete cascade,
  repost_id uuid not null references public.reposts on delete cascade,
  visitor uuid not null,
  network bytea,
  clicked_at timestamptz not null default now(),
  signed_up_at timestamptz,
  acted_at timestamptz,
  bonus int not null default 0,
  bonus_status text not null default 'None' check (bonus_status in ('None', 'Pending', 'Approved', 'Rejected')),
  unique (campaign_id, visitor)
);
create index on public.prospects (repost_id);

-- Kept apart so reposters can follow the journey without seeing who the person is.
create table public.prospect_contacts (
  prospect_id uuid primary key references public.prospects on delete cascade,
  campaign_id uuid not null references public.repost_campaigns on delete cascade,
  name text not null check (length(name) between 1 and 80),
  phone text not null,
  email text not null default '' check (length(email) <= 200),
  consent text not null,
  flag text not null default '',
  created_at timestamptz not null default now()
);
create index on public.prospect_contacts (campaign_id, phone);

------------------------------------------------------------ helpers

create function private.is_reposter() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reposters r where r.user_id = (select auth.uid()) and r.status = 'Approved' and private.is_active(r.user_id)
    and exists (select 1 from public.partners p where p.owner_id = r.user_id and p.status = 'Approved')) $$;
create function private.owns_campaign(p uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.repost_campaigns where id = p and user_id = (select auth.uid())) $$;
create function private.joined_campaign(p uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.reposts where campaign_id = p and user_id = (select auth.uid())) $$;
create function private.owns_repost(p uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.reposts where id = p and user_id = (select auth.uid())) $$;
create function private.can_see_proof(p_path text) returns boolean language sql stable security definer set search_path = '' as
$$ select private.is_admin() or exists (select 1 from public.reposts r join public.repost_campaigns c on c.id = r.campaign_id where r.proof = p_path and c.user_id = (select auth.uid())) $$;
grant execute on function private.is_reposter(), private.owns_campaign(uuid), private.joined_campaign(uuid), private.owns_repost(uuid), private.can_see_proof(text) to anon, authenticated;

-- A hash, only used to notice many sign-ups from one place. The address itself isn't stored.
create function private.network() returns bytea language sql stable security definer set search_path = '' as $$
  select sha256(convert_to(ip || coalesce((select encode(token_hash, 'hex') from private.server_key), ''), 'UTF8'))
  from (select coalesce(h->>'cf-connecting-ip', split_part(h->>'x-forwarded-for', ',', 1)) ip from (select nullif(current_setting('request.headers', true), '')::json h) x) y
  where ip <> '' $$;

create function private.phone(p text) returns text language sql immutable set search_path = '' as
$$ select regexp_replace(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '^0(\d{10})$', '234\1') $$;

create or replace function private.balance(p_user uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(i.price - i.fee) from public.order_items i join public.partners p on p.id = i.partner_id
                   where p.owner_id = p_user and i.status = 'Completed'), 0)
       + coalesce((select sum(net) from public.reposts where user_id = p_user), 0)
       - coalesce((select sum(amount) from public.payouts where user_id = p_user and status <> 'Rejected'), 0) $$;

create function private.on_repost_item() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.repost_campaigns set status = case new.status when 'Awaiting payment' then 'Awaiting payment' when 'Confirmed' then 'In review'
    when 'Completed' then 'Ended' when 'Cancelled' then 'Cancelled' else 'Live' end where item_id = new.id;
  return null;
end $$;
create trigger repost_item after update of status on public.order_items for each row when (new.kind = 'repost') execute function private.on_repost_item();

create function private.on_repost_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.repost_campaigns c set joined = (select count(*) from public.reposts r where r.campaign_id = c.id and r.status not in ('Rejected', 'Expired')) where c.id = new.campaign_id;
  return null;
end $$;
create trigger count_joined after insert or update of status on public.reposts for each row execute function private.on_repost_change();

create function private.before_profile_delete() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.reposts r where r.user_id = old.id and (r.status = 'In review'
      or exists (select 1 from public.prospects where repost_id = r.id and bonus_status = 'Pending'))) then
    raise exception 'This user has reposts waiting for a decision. Decide those first, or suspend them.'; end if;
  return old;
end $$;
create trigger before_delete before delete on public.profiles for each row execute function private.before_profile_delete();

------------------------------------------------------------ reposters

create function public.apply_as_reposter(p_channels text, p_audience int) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); display text;
begin
  select name into display from public.partners where owner_id = me.id and status = 'Approved' order by role, created_at limit 1;
  if display is null then raise exception 'You need an approved creator or influencer profile first.'; end if;
  insert into public.reposters (user_id, name, channels, audience) values (me.id, display, trim(p_channels), p_audience)
  on conflict (user_id) do update set name = excluded.name, channels = excluded.channels, audience = excluded.audience, status = 'Pending review', created_at = now() where reposters.status = 'Rejected';
  if not found then raise exception 'You have already enrolled.'; end if;
exception when check_violation or not_null_violation then raise exception 'Say where you post and how many people you reach.';
end $$;

create function public.admin_set_reposter_status(p_user uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.reposters set status = p_status where user_id = p_user;
  perform private.log('Reposter: ' || p_status, (select name from public.reposters where user_id = p_user));
end $$;

create function public.join_repost(p_campaign uuid) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); c public.repost_campaigns; mine public.reposts; slug text;
begin
  if not private.is_reposter() then raise exception 'Enroll as a reposter first.'; end if;
  select * into c from public.repost_campaigns where id = p_campaign for update;
  if c.id is null or c.status <> 'Live' then raise exception 'This campaign isn’t open.'; end if;
  if c.user_id = me.id then raise exception 'You can’t repost your own campaign.'; end if;
  select * into mine from public.reposts where campaign_id = c.id and user_id = me.id;
  if mine.id is not null and mine.status <> 'Expired' then raise exception 'You have already joined this campaign.'; end if;
  -- A place is held for 48 hours, then goes to whoever asks next.
  if c.joined >= c.slots then
    update public.reposts set status = 'Expired', review_note = 'No proof was sent within 48 hours.' where campaign_id = c.id and status = 'Joined' and joined_at < now() - interval '48 hours';
    select joined into c.joined from public.repost_campaigns where id = c.id;
    if c.joined >= c.slots then raise exception 'All places in this campaign are taken.'; end if;
  end if;
  if mine.id is not null then
    update public.reposts set status = 'Joined', joined_at = now(), review_note = '' where id = mine.id;
  else
    slug := coalesce(nullif(left(regexp_replace(lower(me.nick), '[^a-z0-9]', '', 'g'), 12), ''), 'go');
    insert into public.reposts (code, campaign_id, user_id, name, fee, commission)
    values (slug || lower(private.new_id('')), c.id, me.id, (select name from public.reposters where user_id = me.id), c.fee, c.commission);
  end if;
end $$;

create function public.submit_repost_proof(p_repost uuid, p_path text, p_views int, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); r public.reposts;
begin
  select * into r from public.reposts where id = p_repost and user_id = me.id for update;
  if r.id is null then raise exception 'Repost not found.'; end if;
  if r.status = 'Expired' then raise exception 'Your place has expired. Join the campaign again.'; end if;
  if r.status <> 'Joined' then raise exception 'Proof has already been sent.'; end if;
  if not exists (select 1 from public.repost_campaigns where id = r.campaign_id and status = 'Live') then raise exception 'This campaign has ended.'; end if;
  if coalesce(p_path, '') not like me.id || '/%' or not exists (select 1 from storage.objects where bucket_id = 'proofs' and name = p_path) then raise exception 'Upload a screenshot of your post.'; end if;
  if coalesce(p_views, -1) < 0 then raise exception 'Enter the number of views.'; end if;
  update public.reposts set status = 'In review', proof = p_path, proof_views = p_views, proof_note = left(trim(coalesce(p_note, '')), 300), review_note = '' where id = r.id;
end $$;

------------------------------------------------------------ brands

-- Places are always covered: the budget is every fee plus every bonus the brand agreed to.
create function public.create_repost_campaign(p jsonb, p_expected_total int) returns text language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); s public.settings; order_id text := private.new_id('WOF'); item uuid; total bigint;
  fee int := (p->>'fee')::int; slots int := (p->>'slots')::int; bonus int := (p->>'bonus')::int; people int := (p->>'maxSignups')::int;
begin
  select * into s from public.settings;
  if fee is null or slots is null or bonus is null or people is null then raise exception 'Fill in every amount.'; end if;
  if fee < s.repost_min_fee then raise exception 'The fee per repost must be at least ₦%.', s.repost_min_fee; end if;
  if people > 0 and bonus < s.repost_min_bonus then raise exception 'The sign-up bonus must be at least ₦%.', s.repost_min_bonus; end if;
  if coalesce(p->>'email', '') !~ '^\S+@\S+$' then raise exception 'Enter your billing email.'; end if;
  total := fee::bigint * slots + bonus::bigint * people;
  if total > 100000000 then raise exception 'That budget is too large. Contact us to arrange it.'; end if;
  if total is distinct from p_expected_total then raise exception 'The total changed. Check it and confirm again.'; end if;
  if (select count(*) from public.repost_campaigns where user_id = me.id and status = 'Awaiting payment') >= 10 then raise exception 'You have too many unpaid campaigns. Pay for or cancel one first.'; end if;
  insert into public.orders (id, user_id, business, email) values (order_id, me.id, trim(p->>'brand'), left(p->>'email', 200));
  insert into public.order_items (order_id, position, business, kind, title, detail, price, brief)
  values (order_id, 1, trim(p->>'brand'), 'repost', trim(p->>'title') || ' · Repost campaign', slots || ' reposts · ' || people || ' rewarded sign-ups', total,
    jsonb_build_object('brand', trim(p->>'brand'), 'objective', trim(p->>'offer'), 'link', trim(p->>'nextUrl'), 'asset', trim(p->>'asset'))) returning id into item;
  insert into public.repost_campaigns (order_id, item_id, user_id, brand, title, caption, asset, offer, next_url, fee, slots, bonus, max_signups, commission)
  values (order_id, item, me.id, trim(p->>'brand'), trim(p->>'title'), trim(p->>'caption'), trim(p->>'asset'), trim(p->>'offer'), trim(p->>'nextUrl'), fee, slots, bonus, people, s.repost_commission);
  return order_id;
exception when check_violation or not_null_violation or numeric_value_out_of_range then raise exception 'Check your campaign details. Links must start with http:// or https://.';
end $$;

-- The last step of the journey happens at the brand, so the brand says when it has.
create function public.mark_action(p_prospect uuid, p_done boolean) returns void language plpgsql security definer set search_path = '' as $$
declare x public.prospects;
begin
  perform private.me();
  select * into x from public.prospects where id = p_prospect for update;
  if x.id is null or not (private.owns_campaign(x.campaign_id) or private.is_admin()) then raise exception 'Prospect not found.'; end if;
  if x.signed_up_at is null then raise exception 'They haven’t signed up yet.'; end if;
  if (x.acted_at is not null) = p_done then return; end if;
  update public.prospects set acted_at = case when p_done then now() end where id = x.id;
  update public.reposts set actions = actions + case when p_done then 1 else -1 end where id = x.repost_id;
end $$;

------------------------------------------------------------ prospects (no account needed)

create function private.open_link(p_code text, out r public.reposts, out c public.repost_campaigns) language plpgsql stable security definer set search_path = '' as $$
begin
  select * into r from public.reposts where code = lower(p_code) and status in ('Joined', 'In review', 'Approved');
  select * into c from public.repost_campaigns where id = r.campaign_id and status = 'Live' and private.is_active(user_id);
end $$;

create function public.repost_offer(p_code text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l record;
begin
  select * into l from private.open_link(p_code);
  if (l.c).id is null then return null; end if;
  return jsonb_build_object('brand', (l.c).brand, 'title', (l.c).title, 'offer', (l.c).offer);
end $$;

-- Called by the page once it is open in a browser, so link previews and simple bots aren't counted.
create function public.track_click(p_code text, p_visitor uuid) returns text language plpgsql security definer set search_path = '' as $$
declare l record; x public.prospects; n bytea := private.network();
begin
  select * into l from private.open_link(p_code);
  if (l.c).id is null or p_visitor is null then return 'closed'; end if;
  if auth.uid() in ((l.r).user_id, (l.c).user_id) then return 'own'; end if;
  select * into x from public.prospects where campaign_id = (l.c).id and visitor = p_visitor;
  if x.id is not null then return case when x.signed_up_at is null then 'clicked' else 'signed up' end; end if;
  if n is not null and (select count(*) from public.prospects where campaign_id = (l.c).id and network = n and clicked_at > now() - interval '1 hour') >= 200 then return 'clicked'; end if;
  insert into public.prospects (campaign_id, repost_id, visitor, network) values ((l.c).id, (l.r).id, p_visitor, n) on conflict do nothing;
  if found then update public.reposts set clicks = clicks + 1 where id = (l.r).id; end if;
  return 'clicked';
end $$;

-- Returns where to send them next. Odd sign-ups are kept and flagged for an admin, not refused.
create function public.sign_up_prospect(p_code text, p_visitor uuid, p_name text, p_phone text, p_email text, p_consent boolean) returns text language plpgsql security definer set search_path = '' as $$
declare l record; c public.repost_campaigns; r public.reposts; x public.prospects; tel text := private.phone(p_phone); why text := ''; reward int := 0;
begin
  select * into l from private.open_link(p_code);
  select * into c from public.repost_campaigns where id = (l.c).id for update;
  if c.id is null or c.status <> 'Live' then raise exception 'This offer has ended.'; end if;
  if auth.uid() in ((l.r).user_id, c.user_id) then raise exception 'This is your own campaign link, so it doesn’t count.'; end if;
  if p_consent is not true then raise exception 'Tick the box to agree.'; end if;
  if trim(coalesce(p_name, '')) = '' or tel !~ '^\d{10,15}$' then raise exception 'Enter your name and a valid phone number.'; end if;
  if coalesce(p_email, '') <> '' and p_email !~ '^\S+@\S+$' then raise exception 'Check your email address.'; end if;
  perform public.track_click(p_code, p_visitor);
  select * into x from public.prospects where campaign_id = c.id and visitor = p_visitor for update;
  if x.id is null then raise exception 'Too many people are signing up at once. Try again later.'; end if;
  if x.signed_up_at is not null then return c.next_url; end if;
  select * into r from public.reposts where id = x.repost_id;
  if exists (select 1 from public.prospect_contacts where campaign_id = c.id and phone = tel) then why := 'Number already signed up';
  elsif exists (select 1 from public.profiles where id = r.user_id and private.phone(mobile) = tel) then why := 'Reposter’s own number';
  else
    if (select count(*) from public.prospects where campaign_id = c.id and bonus_status in ('Pending', 'Approved')) < c.max_signups then reward := c.bonus; end if;
    if x.network is not null and (select count(*) from public.prospects where repost_id = r.id and network = x.network and signed_up_at is not null) >= 3 then why := 'Several sign-ups from one network';
    elsif x.clicked_at > now() - interval '4 seconds' then why := 'Signed up within seconds'; end if;
    update public.reposts set signups = signups + 1 where id = r.id;
  end if;
  insert into public.prospect_contacts (prospect_id, campaign_id, name, phone, email, consent, flag)
  values (x.id, c.id, left(trim(p_name), 80), tel, left(trim(coalesce(p_email, '')), 200), format('18 or older; agreed that %s may contact them about %s', c.brand, c.title), why);
  update public.prospects set signed_up_at = now(), bonus = reward, bonus_status = case when reward > 0 then 'Pending' else 'None' end where id = x.id;
  return c.next_url;
end $$;

------------------------------------------------------------ admin

create function public.admin_set_partner_photo(p_partner uuid, p_path text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if p_path is not null and not exists (select 1 from storage.objects where bucket_id = 'avatars' and name = p_path) then raise exception 'The photo didn’t upload. Try again.'; end if;
  update public.partners set photo = p_path where id = p_partner;
  perform private.log(case when p_path is null then 'Removed photo' else 'Changed photo' end, (select name from public.partners where id = p_partner));
end $$;

create function public.admin_update_campaign(p_campaign uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare c public.repost_campaigns; paid int;
begin
  perform private.require_admin();
  select * into c from public.repost_campaigns where id = p_campaign for update;
  if c.status not in ('In review', 'Live') then raise exception 'Only paid, open campaigns can be edited.'; end if;
  if c.status = 'In review' then
    select price into paid from public.order_items where id = c.item_id;
    if (p->>'fee')::bigint * (p->>'slots')::int + (p->>'bonus')::bigint * (p->>'maxSignups')::int > paid then raise exception 'That costs more than the ₦% the brand paid.', paid; end if;
    update public.repost_campaigns set fee = (p->>'fee')::int, slots = (p->>'slots')::int, bonus = (p->>'bonus')::int, max_signups = (p->>'maxSignups')::int where id = c.id;
  end if;
  update public.repost_campaigns set title = trim(p->>'title'), caption = trim(p->>'caption'), asset = trim(p->>'asset'), offer = trim(p->>'offer'), next_url = trim(p->>'nextUrl') where id = c.id;
  perform private.log('Edited repost campaign', c.order_id || ' · ' || (p->>'title'));
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then raise exception 'Check the details. Links must start with http:// or https://.';
end $$;

create function public.admin_launch_campaign(p_campaign uuid) returns void language plpgsql security definer set search_path = '' as $$
declare c public.repost_campaigns;
begin
  perform private.require_admin();
  select * into c from public.repost_campaigns where id = p_campaign for update;
  if c.status is distinct from 'In review' then raise exception 'Only a paid campaign that is waiting for review can go live.'; end if;
  update public.order_items set status = 'In progress' where id = c.item_id;
  perform private.log('Launched repost campaign', c.order_id || ' · ' || c.title);
end $$;

-- 'Joined' asks for new proof.
create function public.admin_decide_repost(p_repost uuid, p_status text, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare r public.reposts; c public.repost_campaigns;
begin
  perform private.require_admin();
  select * into c from public.repost_campaigns where id = (select campaign_id from public.reposts where id = p_repost) for update;
  select * into r from public.reposts where id = p_repost for update;
  if r.id is null or c.status <> 'Live' then raise exception 'This campaign isn’t live.'; end if;
  if not (r.status = 'In review' and p_status in ('Approved', 'Rejected', 'Joined') or r.status = 'Joined' and p_status = 'Rejected') then raise exception 'This repost has already been decided.'; end if;
  if p_status <> 'Approved' and trim(coalesce(p_note, '')) = '' then raise exception 'Give the reposter a reason.'; end if;
  update public.reposts set status = p_status, review_note = left(trim(coalesce(p_note, '')), 300), joined_at = case when p_status = 'Joined' then now() else joined_at end where id = r.id;
  perform private.log(case p_status when 'Joined' then 'Asked for new repost proof' else 'Repost ' || lower(p_status) end, r.name || ' · ' || c.title);
end $$;

create function public.admin_decide_bonuses(p_prospects uuid[], p_approve boolean) returns void language plpgsql security definer set search_path = '' as $$
declare x public.prospects; n int := 0;
begin
  perform private.require_admin();
  for x in select * from public.prospects where id = any (p_prospects) and bonus_status = 'Pending' order by id for update loop
    update public.prospects set bonus_status = case when p_approve then 'Approved' else 'Rejected' end where id = x.id;
    if p_approve then update public.reposts set bonus_paid = bonus_paid + x.bonus where id = x.repost_id; end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Those bonuses have already been decided.'; end if;
  perform private.log(case when p_approve then 'Approved sign-up bonuses' else 'Rejected sign-up bonuses' end, n || ' sign-up' || case when n = 1 then '' else 's' end);
end $$;

create or replace function public.admin_set_item_status(p_item uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
declare i public.order_items; owner uuid; paid boolean;
begin
  perform private.require_admin();
  select p.owner_id into owner from public.order_items x join public.partners p on p.id = x.partner_id where x.id = p_item;
  if owner is not null then perform private.lock_balance(owner); end if;
  select * into i from public.order_items where id = p_item for update;
  select paid_at is not null into paid from public.orders where id = i.order_id;
  if i.status = p_status then return; end if;
  if i.kind = 'repost' and p_status <> 'Cancelled' then raise exception 'Manage this under Repost campaigns.'; end if;
  if i.status = 'Cancelled' then raise exception 'A cancelled item can’t be reopened.'; end if;
  if paid and p_status = 'Cancelled' then raise exception 'This item is paid. Use Cancel and refund.'; end if;
  if not paid and p_status <> 'Cancelled' then raise exception 'This item hasn’t been paid for yet.'; end if;
  if p_status = 'Awaiting payment' then raise exception 'This item is already paid.'; end if;
  update public.order_items set status = p_status where id = p_item;
  if i.status = 'Completed' and owner is not null and private.balance(owner) < 0 then
    raise exception 'The partner has already withdrawn this money. Reject their payout first.'; end if;
  perform private.log('Order item: ' || p_status, i.order_id || ' · ' || i.title);
end $$;

create or replace function public.admin_start_refund(p_item uuid, p_payment text, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare i public.order_items; pay public.payments; r public.refunds; owner uuid; c public.repost_campaigns; back int;
begin
  perform private.require_admin();
  if p_item is not null then
    select p.owner_id into owner from public.order_items x join public.partners p on p.id = x.partner_id where x.id = p_item;
    if owner is not null then perform private.lock_balance(owner); end if;
    select * into i from public.order_items where id = p_item for update;
    select * into pay from public.payments where order_id = i.order_id and status = 'Paid';
    if pay.reference is null then raise exception 'There is no payment to refund.'; end if;
    if i.status = 'Cancelled' then raise exception 'This item is already cancelled.'; end if;
    back := i.price;
    if i.kind = 'repost' then
      -- Ends the campaign. What reposters have earned stays theirs; the buyer gets the rest back.
      select * into c from public.repost_campaigns where item_id = i.id for update;
      if i.status = 'Completed' then raise exception 'This campaign has already ended.'; end if;
      if exists (select 1 from public.reposts where campaign_id = c.id and status = 'In review')
        or exists (select 1 from public.prospects where campaign_id = c.id and bonus_status = 'Pending') then
        raise exception 'Decide the waiting proofs and sign-up bonuses first.'; end if;
      update public.reposts set status = 'Expired', review_note = 'The campaign ended.' where campaign_id = c.id and status = 'Joined';
      select i.price - coalesce(sum(gross), 0) into back from public.reposts where campaign_id = c.id;
    end if;
    update public.order_items set status = case when back < i.price then 'Completed' else 'Cancelled' end where id = i.id;
    if back = 0 then
      perform private.log('Ended repost campaign', i.order_id || ' · ' || i.title);
      return null;
    end if;
    if owner is not null and private.balance(owner) < 0 then raise exception 'The partner has already withdrawn this money. Reject their payout first.'; end if;
  else
    select * into pay from public.payments where reference = p_payment and status in ('Duplicate', 'Review') for update;
    if pay.reference is null then raise exception 'This payment can’t be refunded as a whole. Refund its items instead.'; end if;
  end if;
  insert into public.refunds (id, payment_reference, item_id, user_id, amount, note)
  values (private.new_id('RFD'), pay.reference, p_item, pay.user_id, coalesce(back, pay.received, pay.amount), left(coalesce(p_note, ''), 300)) returning * into r;
  perform private.log('Started refund', r.id || ' · ₦' || r.amount || coalesce(' · ' || i.title, ' · ' || pay.reference));
  return private.refund_job(r);
exception when unique_violation then raise exception 'A refund for this already exists.';
end $$;

create or replace function public.admin_save_settings(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.settings set support = p->>'support', rules = p->>'rules', influencer_commission = (p->>'influencerCommission')::int, ugc_commission = (p->>'ugcCommission')::int,
    photo_extra = (p->>'photoExtra')::int, video_extra = (p->>'videoExtra')::int, lead_file_rate = (p->>'leadFileRate')::int, lead_link_rate = (p->>'leadLinkRate')::int,
    repost_commission = coalesce((p->>'repostCommission')::int, repost_commission), repost_min_fee = coalesce((p->>'repostMinFee')::int, repost_min_fee), repost_min_bonus = coalesce((p->>'repostMinBonus')::int, repost_min_bonus) where id = 1;
  perform private.log('Changed settings and prices', format('commission %s%%/%s%%, extras ₦%s/₦%s, contacts ₦%s/₦%s, repost %s%% min ₦%s/₦%s', p->>'influencerCommission', p->>'ugcCommission', p->>'photoExtra', p->>'videoExtra', p->>'leadFileRate', p->>'leadLinkRate', p->>'repostCommission', p->>'repostMinFee', p->>'repostMinBonus'));
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Check the amounts. Commission is 0 to 100, and contacts cost at least ₦2 each.';
end $$;

------------------------------------------------------------ who can read what

alter table public.reposters enable row level security;
alter table public.repost_campaigns enable row level security;
alter table public.reposts enable row level security;
alter table public.prospects enable row level security;
alter table public.prospect_contacts enable row level security;
create policy read on public.reposters for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.repost_campaigns for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()) or (status = 'Live' and (select private.is_reposter())) or private.joined_campaign(id));
create policy read on public.reposts for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()) or private.owns_campaign(campaign_id));
create policy read on public.prospects for select to authenticated using ((select private.is_admin()) or private.owns_campaign(campaign_id) or private.owns_repost(repost_id));
create policy read on public.prospect_contacts for select to authenticated using ((select private.is_admin()) or private.owns_campaign(campaign_id));
revoke all on public.reposters, public.repost_campaigns, public.reposts, public.prospects, public.prospect_contacts from anon, authenticated;
grant select on public.reposters, public.repost_campaigns, public.reposts, public.prospect_contacts to authenticated;
grant select (id, campaign_id, repost_id, clicked_at, signed_up_at, acted_at, bonus, bonus_status) on public.prospects to authenticated;

revoke execute on function public.repost_offer(text), public.track_click(text, uuid), public.sign_up_prospect(text, uuid, text, text, text, boolean) from public;
grant execute on function public.repost_offer(text), public.track_click(text, uuid), public.sign_up_prospect(text, uuid, text, text, text, boolean) to anon, authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
    and (p.proname like 'admin\_%' or p.proname in ('apply_as_reposter', 'join_repost', 'submit_repost_proof', 'create_repost_campaign', 'mark_action')) loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

------------------------------------------------------------ files

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars', 'avatars', true, 1000000, array['image/jpeg']), ('proofs', 'proofs', false, 4000000, array['image/jpeg']);
create policy "avatars: admins manage" on storage.objects for all to authenticated
  using (bucket_id = 'avatars' and (select private.is_admin())) with check (bucket_id = 'avatars' and (select private.is_admin()));
create policy "proofs: reposters add their own" on storage.objects for insert to authenticated
  with check (bucket_id = 'proofs' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_reposter()));
create policy "proofs: reposter, brand and admins view" on storage.objects for select to authenticated
  using (bucket_id = 'proofs' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.can_see_proof(name)));

------------------------------------------------------------ live updates

create or replace function private.ping() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); topics text[]; t text;
begin
  topics := case
    when tg_table_name in ('messages', 'settings', 'packages') then array['wof:public']
    when tg_table_name = 'repost_campaigns' then array['wof:public', 'wof:admin', 'wof:user:' || (r->>'user_id')]
    when tg_table_name in ('reposts', 'prospects', 'prospect_contacts') then array['wof:admin',
      'wof:user:' || (select user_id::text from public.repost_campaigns where id = (r->>'campaign_id')::uuid),
      case tg_table_name when 'reposts' then 'wof:user:' || (r->>'user_id')
        when 'prospects' then 'wof:user:' || (select user_id::text from public.reposts where id = (r->>'repost_id')::uuid) end]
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
do $$ declare t text; begin
  foreach t in array array['reposters', 'repost_campaigns', 'reposts', 'prospects', 'prospect_contacts'] loop
    execute format('create trigger ping after insert or update or delete on public.%I for each row execute function private.ping()', t);
  end loop;
end $$;
