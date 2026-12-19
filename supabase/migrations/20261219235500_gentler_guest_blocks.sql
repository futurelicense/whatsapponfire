-- A block lasts a week for that browser, but only its first hour covers the whole network:
-- phones on mobile data share addresses, so a longer one would stop people who did nothing.
create or replace function public.post_guest_message(p_room text, p_guest uuid, p_name text, p_body text) returns void language plpgsql security definer set search_path = '' as $$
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
  if exists (select 1 from private.guest_blocks g where g.until > now() and (g.guest = p_guest or (g.network = n and g.until > now() + interval '6 days 23 hours'))) then raise exception 'You can’t post right now. Sign in to continue.'; end if;
  -- Many people share one network on mobile data, so that limit is looser.
  if (select count(*) from private.guest_posts where guest = p_guest and created_at > now() - interval '1 minute') >= 6
    or (n is not null and (select count(*) from private.guest_posts where network = n and created_at > now() - interval '1 minute') >= 20) then
    raise exception 'You’re sending messages too quickly. Wait a moment.'; end if;
  insert into public.messages (room, nick, body, guest) values (p_room, p_name, b, true) returning id into made;
  insert into private.guest_posts (message_id, guest, network) values (made, p_guest, n);
exception when check_violation then raise exception 'That room doesn’t exist.';
end $$;

-- Proof screenshots can show other people, so admins can remove them.
create policy "proofs: admins delete" on storage.objects for delete to authenticated using (bucket_id = 'proofs' and (select private.is_admin()));
