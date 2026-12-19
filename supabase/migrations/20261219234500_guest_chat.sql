-- Visitors can chat without an account, and members can tag each other with @nickname.

alter table public.settings add column guest_chat boolean not null default true;
alter table public.messages add column guest boolean not null default false;

-- Who a guest message came from, for rate limits and blocking. Never readable through the API.
create table private.guest_posts (message_id uuid primary key references public.messages on delete cascade, guest uuid not null, network bytea, created_at timestamptz not null default now());
create index on private.guest_posts (guest, created_at desc);
create index on private.guest_posts (network, created_at desc);
create table private.guest_blocks (guest uuid primary key, network bytea, until timestamptz not null);

create table public.mentions (
  message_id uuid references public.messages on delete cascade, user_id uuid references public.profiles on delete cascade,
  room text not null, seen boolean not null default false, created_at timestamptz not null default now(), primary key (message_id, user_id)
);
create index on public.mentions (user_id) where not seen;

create function public.post_guest_message(p_room text, p_guest uuid, p_name text, p_body text) returns void language plpgsql security definer set search_path = '' as $$
declare b text := trim(coalesce(p_body, '')); n bytea := private.network(); made uuid;
begin
  if b = '' then return; end if;
  if p_guest is null or coalesce(p_name, '') !~ '^[A-Za-z0-9_]{2,24}$' then raise exception 'Choose a name with 2–24 letters, numbers or underscores.'; end if;
  if private.nick_reserved(p_name) or exists (select 1 from public.profiles where nick_key = private.nick_key(p_name)) then raise exception 'That name belongs to a member. Choose another, or sign in if it’s yours.'; end if;
  if length(b) > 300 then raise exception 'Keep messages under 300 characters.'; end if;
  if b ~ '@[A-Za-z0-9_]' then raise exception 'Sign in to tag people.'; end if;
  if b ~* '(https?:|www\.|wa\.me|[a-z0-9-]+\.(com|ng|net|org|me|co|link|io|ly|xyz|top|info|shop|site|online)\M)' then raise exception 'Sign in to share links.'; end if;
  if not (select guest_chat from public.settings) then raise exception 'Sign in to join the conversation.'; end if;
  if (select p_room = any (muted_rooms) from public.settings) then raise exception 'This room is muted.'; end if;
  if exists (select 1 from private.guest_blocks g where g.until > now() and (g.guest = p_guest or g.network = n)) then raise exception 'You can’t post right now. Sign in to continue.'; end if;
  -- Many people share one network on mobile data, so that limit is looser.
  if (select count(*) from private.guest_posts where guest = p_guest and created_at > now() - interval '1 minute') >= 6
    or (n is not null and (select count(*) from private.guest_posts where network = n and created_at > now() - interval '1 minute') >= 20) then
    raise exception 'You’re sending messages too quickly. Wait a moment.'; end if;
  insert into public.messages (room, nick, body, guest) values (p_room, p_name, b, true) returning id into made;
  insert into private.guest_posts (message_id, guest, network) values (made, p_guest, n);
exception when check_violation then raise exception 'That room doesn’t exist.';
end $$;

create or replace function public.post_message(p_room text, p_body text) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); b text := trim(coalesce(p_body, '')); made uuid;
begin
  if b = '' then return; end if;
  if length(b) > 300 then raise exception 'Keep messages under 300 characters.'; end if;
  if (select p_room = any (muted_rooms) from public.settings) then raise exception 'This room is muted.'; end if;
  if (select count(*) from public.messages where user_id = me.id and created_at > now() - interval '1 minute') >= 12 then
    raise exception 'You’re sending messages too quickly. Wait a moment.'; end if;
  insert into public.messages (room, user_id, nick, body) values (p_room, me.id, me.nick, b) returning id into made;
  -- Tags of real members, up to five. Anything else starting with @ is just text.
  insert into public.mentions (message_id, user_id, room)
  select made, p.id, p_room from (select distinct private.nick_key(m[1]) k from regexp_matches(b, '@([A-Za-z0-9_]{2,24})', 'g') m limit 5) t
  join public.profiles p on p.nick_key = t.k where p.id <> me.id and not p.suspended;
end $$;

-- For tagging: members whose nickname starts with what's been typed.
create function public.find_nicks(p_start text) returns text[] language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_active(auth.uid()) then return '{}'; end if;
  return coalesce((select array_agg(nick order by nick) from (select nick from public.profiles
    where nick_key like private.nick_key(p_start) || '%' and length(private.nick_key(p_start)) > 0 and id <> auth.uid() and not suspended order by nick limit 6) x), '{}');
end $$;

create function public.see_mentions(p_room text) returns void language plpgsql security definer set search_path = '' as
$$ begin update public.mentions set seen = true where user_id = auth.uid() and room = p_room and not seen; end $$;

-- Hides everything this guest has written, and stops them for a week.
create function public.admin_block_guest(p_message uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g private.guest_posts;
begin
  perform private.require_admin();
  select * into g from private.guest_posts where message_id = p_message;
  if g.guest is null then raise exception 'This message isn’t from a guest.'; end if;
  insert into private.guest_blocks values (g.guest, g.network, now() + interval '7 days') on conflict (guest) do update set network = excluded.network, until = excluded.until;
  update public.messages set hidden = true where id in (select message_id from private.guest_posts where guest = g.guest);
  perform private.log('Blocked a guest for 7 days', (select nick || ': ' || body from public.messages where id = p_message));
end $$;

create or replace function public.admin_save_settings(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.settings set support = p->>'support', rules = p->>'rules', influencer_commission = (p->>'influencerCommission')::int, ugc_commission = (p->>'ugcCommission')::int,
    photo_extra = (p->>'photoExtra')::int, video_extra = (p->>'videoExtra')::int, lead_file_rate = (p->>'leadFileRate')::int, lead_link_rate = (p->>'leadLinkRate')::int,
    guest_chat = coalesce((p->>'guestChat')::boolean, guest_chat), repost_commission = coalesce((p->>'repostCommission')::int, repost_commission), repost_min_fee = coalesce((p->>'repostMinFee')::int, repost_min_fee), repost_min_bonus = coalesce((p->>'repostMinBonus')::int, repost_min_bonus) where id = 1;
  perform private.log('Changed settings and prices', format('commission %s%%/%s%%, extras ₦%s/₦%s, contacts ₦%s/₦%s, repost %s%% min ₦%s/₦%s', p->>'influencerCommission', p->>'ugcCommission', p->>'photoExtra', p->>'videoExtra', p->>'leadFileRate', p->>'leadLinkRate', p->>'repostCommission', p->>'repostMinFee', p->>'repostMinBonus'));
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Check the amounts. Commission is 0 to 100, and contacts cost at least ₦2 each.';
end $$;

alter table public.mentions enable row level security;
create policy read on public.mentions for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.mentions from anon, authenticated;
grant select on public.mentions to authenticated;
create trigger ping after insert or update on public.mentions for each row execute function private.ping(); -- Goes to the tagged person.

revoke execute on function public.post_guest_message(text, uuid, text, text), public.find_nicks(text), public.see_mentions(text), public.admin_block_guest(uuid) from public, anon;
grant execute on function public.post_guest_message(text, uuid, text, text) to anon, authenticated;
grant execute on function public.find_nicks(text), public.see_mentions(text), public.admin_block_guest(uuid) to authenticated;
