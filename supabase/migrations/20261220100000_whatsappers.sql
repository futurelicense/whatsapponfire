-- WhatsAppers: members invite people with their own link and are paid from a declared pot.
-- One level only. A referral counts on the person's first paid order or approved repost, never on sign-up alone.

------------------------------------------------------------ tables

alter table public.profiles add column photo text check (photo is null or length(photo) <= 200);
alter table public.settings add column affiliate_min_withdrawal int not null default 5000 check (affiliate_min_withdrawal between 1 and 10000000);
-- Referral money is a separate balance, so its minimum never holds up a partner's pay.
alter table public.payouts add column source text not null default 'work' check (source in ('work', 'whatsappers'));

create table public.affiliate_rounds (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 60),
  pot int not null check (pot <= 100000000),
  reward int not null check (reward >= 1),
  min_order int not null check (min_order >= 0),
  ends_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check (pot >= reward)
);

create table public.whatsappers (
  user_id uuid primary key references public.profiles on delete cascade,
  code text not null unique,
  clicks int not null default 0,
  joined_at timestamptz not null default now()
);
create table private.whatsapper_clicks (
  referrer_id uuid references public.whatsappers on delete cascade, visitor uuid, network bytea, created_at timestamptz not null default now(),
  primary key (referrer_id, visitor)
);
create index on private.whatsapper_clicks (network, created_at desc);

create table public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid references public.profiles on delete set null,
  round_id uuid references public.affiliate_rounds,
  status text not null default 'Signed up' check (status in ('Signed up', 'Pending', 'Approved', 'Rejected')),
  reward int not null default 0,
  via text check (via in ('order', 'repost')),
  note text not null default '',
  joined_at timestamptz not null default now(),
  qualified_at timestamptz,
  check (status in ('Signed up', 'Rejected') or (round_id is not null and reward > 0))
);
create index on public.referrals (referrer_id);
create index on public.referrals (round_id);
-- Who the person is, and why a referral looks odd: for admins only.
create table public.referral_details (
  referral_id uuid primary key references public.referrals on delete cascade,
  user_id uuid unique references public.profiles on delete set null,
  order_id text,
  flag text not null default ''
);

------------------------------------------------------------ money

create function private.whatsapper_balance(p_user uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(reward) from public.referrals where referrer_id = p_user and status = 'Approved'), 0)
       - coalesce((select sum(amount) from public.payouts where user_id = p_user and source = 'whatsappers' and status <> 'Rejected'), 0) $$;

create or replace function private.balance(p_user uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(i.price - i.fee) from public.order_items i join public.partners p on p.id = i.partner_id
                   where p.owner_id = p_user and i.status = 'Completed'), 0)
       + coalesce((select sum(net) from public.reposts where user_id = p_user), 0)
       - coalesce((select sum(amount) from public.payouts where user_id = p_user and source = 'work' and status <> 'Rejected'), 0) $$;

-- Rewards waiting for a decision are already set aside, so a round can't promise more than its pot.
create function private.pot_left(p_round uuid) returns int language sql stable security definer set search_path = '' as $$
  select r.pot - coalesce((select sum(reward) from public.referrals where round_id = r.id and status in ('Pending', 'Approved')), 0)::int from public.affiliate_rounds r where r.id = p_round $$;

create function private.open_round() returns uuid language sql stable security definer set search_path = '' as
$$ select id from public.affiliate_rounds where closed_at is null and (ends_at is null or ends_at > now()) order by created_at desc limit 1 $$;

drop function public.request_payout(int);
create function public.request_payout(p_amount int, p_source text default 'work') returns void language plpgsql security definer set search_path = '' as $$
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
  insert into public.payouts (id, user_id, amount, source, bank_name, account_number, account_name) values (private.new_id('WDR'), me.id, p_amount, p_source, b.bank_name, b.account_number, b.account_name);
end $$;

create or replace function public.admin_set_payout_status(p_payout text, p_status text, p_transfer_reference text default null) returns void language plpgsql security definer set search_path = '' as $$
declare w public.payouts;
begin
  perform private.require_admin();
  select * into w from public.payouts where id = p_payout;
  if w.user_id is not null then perform private.lock_balance(w.user_id); end if;
  select * into w from public.payouts where id = p_payout for update;
  if w.status = 'Paid' then raise exception 'This payout has been paid and can’t be changed.'; end if;
  if w.status = 'Rejected' and p_status <> 'Rejected' and w.amount > (case w.source when 'whatsappers' then private.whatsapper_balance(w.user_id) else private.balance(w.user_id) end) then
    raise exception 'They no longer have enough balance for this payout.'; end if;
  if p_status = 'Paid' and (w.status <> 'Approved' or trim(coalesce(p_transfer_reference, '')) = '') then
    raise exception 'Approve the payout, send the money, then enter the transfer reference.'; end if;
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
    or exists (select 1 from public.payouts where user_id = p_user and status in ('Requested', 'Approved'))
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

create or replace function private.before_profile_delete() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.reposts r where r.user_id = old.id and (r.status = 'In review'
      or exists (select 1 from public.prospects where repost_id = r.id and bonus_status = 'Pending'))) then
    raise exception 'This user has reposts waiting for a decision. Decide those first, or suspend them.'; end if;
  if exists (select 1 from public.referrals where referrer_id = old.id and status = 'Pending') then
    raise exception 'This user has referral rewards waiting for a decision. Decide those first, or suspend them.'; end if;
  return old;
end $$;

------------------------------------------------------------ joining and inviting

create function public.join_whatsappers() returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me();
begin
  insert into public.whatsappers (user_id, code)
  values (me.id, left(me.nick_key, 12) || '-' || lower(right(private.new_id('W'), 5))) on conflict (user_id) do nothing;
end $$;

-- What an invitation page shows.
create function public.whatsapper_invite(p_code text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('nick', p.nick, 'photo', p.photo) from public.whatsappers w join public.profiles p on p.id = w.user_id where w.code = lower(p_code) and not p.suspended $$;

create function public.track_invite(p_code text, p_visitor uuid) returns text language plpgsql security definer set search_path = '' as $$
declare w public.whatsappers; n bytea := private.network();
begin
  select * into w from public.whatsappers where code = lower(p_code) and private.is_active(user_id);
  if w.user_id is null or p_visitor is null then return 'closed'; end if;
  if auth.uid() = w.user_id then return 'own'; end if;
  if n is not null and (select count(*) from private.whatsapper_clicks where network = n and created_at > now() - interval '1 hour') >= 200 then return 'clicked'; end if;
  insert into private.whatsapper_clicks (referrer_id, visitor, network) values (w.user_id, p_visitor, n) on conflict do nothing;
  if found then update public.whatsappers set clicks = clicks + 1 where user_id = w.user_id; end if;
  return 'clicked';
end $$;

-- Runs while an account is being created, so a bad code must never stop the sign-up.
create function private.add_referral(p_user uuid, p_code text) returns void language plpgsql security definer set search_path = '' as $$
declare made uuid; who uuid;
begin
  select user_id into who from public.whatsappers where code = lower(p_code) and private.is_active(user_id);
  if who is null then return; end if;
  insert into public.referrals (referrer_id) values (who) returning id into made;
  insert into public.referral_details (referral_id, user_id) values (made, p_user);
exception when others then raise warning 'Referral not recorded: %', sqlerrm;
end $$;

create or replace function private.on_user_created() returns trigger language plpgsql security definer set search_path = '' as $$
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
      perform private.add_referral(new.id, m->>'ref');
      return new;
    exception when unique_violation then
      n := n + 1;
      candidate := first || case when n < 20 then n::text else (10000 + floor(random() * 9999999))::int::text end;
    end;
  end loop;
end $$;

------------------------------------------------------------ when a referral counts

-- Sets the reward aside. With no open round, or an empty pot, the person can still count later.
create function private.qualify(p_user uuid, p_via text, p_order text, p_paid int, p_test boolean) returns void language plpgsql security definer set search_path = '' as $$
declare f public.referrals; r public.affiliate_rounds; a public.profiles; b public.profiles; why text[] := '{}';
begin
  select x.* into f from public.referrals x join public.referral_details d on d.referral_id = x.id where d.user_id = p_user and x.status = 'Signed up' for update of x;
  if f.id is null or not coalesce(private.is_active(f.referrer_id), false) then return; end if;
  select * into r from public.affiliate_rounds where id = private.open_round() for update;
  if r.id is null or private.pot_left(r.id) < r.reward or (p_via = 'order' and p_paid < r.min_order) then return; end if;
  select * into a from public.profiles where id = f.referrer_id;
  select * into b from public.profiles where id = p_user;
  if p_test then why := why || 'Test payment'::text; end if;
  if private.phone(a.mobile) = private.phone(b.mobile) then why := why || 'Same phone as the referrer'::text;
  elsif exists (select 1 from public.profiles where id <> b.id and private.phone(mobile) = private.phone(b.mobile)) then why := why || 'Phone used by another account'::text; end if;
  if exists (select 1 from public.bank_accounts x join public.bank_accounts y on y.account_number = x.account_number and y.bank_code = x.bank_code where x.user_id = a.id and y.user_id = b.id) then why := why || 'Same bank account as the referrer'::text; end if;
  if exists (select 1 from public.orders where id = p_order and lower(email) = lower(a.email)) then why := why || 'Billed to the referrer’s email'::text; end if;
  if exists (select 1 from public.order_items i join public.partners p on p.id = i.partner_id where i.order_id = p_order and p.owner_id = a.id) then why := why || 'Bought from the referrer'::text; end if;
  update public.referrals set status = 'Pending', round_id = r.id, reward = r.reward, via = p_via, qualified_at = now() where id = f.id;
  update public.referral_details set order_id = p_order, flag = array_to_string(why, ' · ') where referral_id = f.id;
exception when others then raise warning 'Referral not counted: %', sqlerrm; -- Never block a payment.
end $$;

create function private.on_order_paid() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.payments;
begin
  select * into p from public.payments where order_id = new.id and status = 'Paid' limit 1;
  perform private.qualify(new.user_id, 'order', new.id, coalesce(p.amount, 0), coalesce(p.mode = 'test', true));
  return null;
end $$;
create trigger referral after update of paid_at on public.orders for each row when (old.paid_at is null and new.paid_at is not null) execute function private.on_order_paid();

create function private.on_repost_approved() returns trigger language plpgsql security definer set search_path = '' as
$$ begin perform private.qualify(new.user_id, 'repost', null, 0, false); return null; end $$;
create trigger referral after update of status on public.reposts for each row when (new.status = 'Approved' and old.status <> 'Approved') execute function private.on_repost_approved();

-- A refund that takes the order below the minimum undoes a reward that hasn't been approved, and marks one that has.
create function private.on_refund() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.payments; f record; kept int;
begin
  select * into p from public.payments where reference = new.payment_reference;
  select x.id, x.status, r.min_order into f from public.referrals x join public.referral_details d on d.referral_id = x.id join public.affiliate_rounds r on r.id = x.round_id
    where d.order_id = p.order_id and x.status in ('Pending', 'Approved') for update of x;
  if f.id is null then return null; end if;
  select p.amount - coalesce(sum(amount), 0) into kept from public.refunds where payment_reference = p.reference;
  if kept >= greatest(f.min_order, 1) then return null; end if;
  if f.status = 'Pending' then
    update public.referrals set status = 'Signed up', round_id = null, reward = 0, via = null, qualified_at = null where id = f.id;
    update public.referral_details set order_id = null, flag = '' where referral_id = f.id;
  else update public.referral_details set flag = 'The order was refunded' where referral_id = f.id; end if;
  return null;
end $$;
create trigger referral after insert on public.refunds for each row when (new.item_id is not null) execute function private.on_refund();

------------------------------------------------------------ leaderboard (public)

create function private.leaders(p_round uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x.count desc, x.reached, x.id), '[]') from (
    select p.id, p.nick, p.photo, count(*)::int count, sum(f.reward)::int earned, max(f.qualified_at) reached,
      (select count(*)::int from public.referrals t where t.referrer_id = p.id and t.status = 'Approved') total
    from public.referrals f join public.profiles p on p.id = f.referrer_id
    where f.status = 'Approved' and not p.suspended and (p_round is null or f.round_id = p_round)
    group by p.id order by count(*) desc, max(f.qualified_at), p.id limit 50) x $$;

-- The open round, or the last one's final result. Only approved referrals and money actually sent are shown.
create function public.whatsapper_board() returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (select * from public.affiliate_rounds order by (id = private.open_round()) desc nulls last, created_at desc limit 1)
  select jsonb_build_object(
    'round', (select jsonb_build_object('id', id, 'name', name, 'pot', pot, 'left', private.pot_left(id), 'reward', reward, 'minOrder', min_order, 'endsAt', ends_at, 'open', coalesce(id = private.open_round(), false)) from r),
    'leaders', coalesce((select private.leaders(id) from r), '[]'), 'allTime', private.leaders(null),
    'members', (select count(*) from public.whatsappers),
    'paidOut', (select coalesce(sum(amount), 0) from public.payouts where source = 'whatsappers' and status = 'Paid'),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nick', x.nick, 'amount', x.amount) order by x.created_at desc), '[]') from
      (select w.id, p.nick, w.amount, w.created_at from public.payouts w join public.profiles p on p.id = w.user_id where w.source = 'whatsappers' and w.status = 'Paid' and not p.suspended order by w.created_at desc limit 6) x)) $$;

------------------------------------------------------------ profile pictures

create function private.can_add_photo() returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_active(auth.uid()) and (select count(*) from storage.objects where bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text) < 10 $$;
grant execute on function private.can_add_photo() to authenticated;
create policy "avatars: members add their own" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.can_add_photo()));
create policy "avatars: members see their own" on storage.objects for select to authenticated using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: members delete their own" on storage.objects for delete to authenticated using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create function public.set_my_photo(p_path text) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me();
begin
  if p_path is not null and (p_path not like me.id || '/%' or not exists (select 1 from storage.objects where bucket_id = 'avatars' and name = p_path)) then raise exception 'The picture didn’t upload. Try again.'; end if;
  update public.profiles set photo = p_path where id = me.id;
end $$;

-- Pictures of people who have posted in chat.
create function public.member_photos(p_ids uuid[]) returns table (id uuid, photo text) language sql stable security definer set search_path = '' as $$
  select p.id, p.photo from public.profiles p where p.id = any (p_ids[1:300]) and p.photo is not null and not p.suspended and exists (select 1 from public.messages m where m.user_id = p.id) $$;

------------------------------------------------------------ admin

-- Once declared, a pot can only grow, and the reward stays what people were promised.
create function public.admin_save_round(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.affiliate_rounds; made uuid := p_id; ends timestamptz := nullif(p->>'endsAt', '')::timestamptz;
begin
  perform private.require_admin();
  if ends is not null and ends <= now() then raise exception 'Choose an end date in the future.'; end if;
  if p_id is null then
    perform pg_advisory_xact_lock(hashtextextended('affiliate_rounds', 0));
    if private.open_round() is not null then raise exception 'Close the open round first.'; end if;
    update public.affiliate_rounds set closed_at = now() where closed_at is null;
    insert into public.affiliate_rounds (name, pot, reward, min_order, ends_at) values (trim(p->>'name'), (p->>'pot')::int, (p->>'reward')::int, (p->>'minOrder')::int, ends) returning id into made;
  else
    select * into r from public.affiliate_rounds where id = p_id for update;
    if r.id is null or r.id is distinct from private.open_round() then raise exception 'This round has ended.'; end if;
    if (p->>'pot')::int < r.pot then raise exception 'The pot has been declared, so it can only go up.'; end if;
    update public.affiliate_rounds set name = trim(p->>'name'), pot = (p->>'pot')::int, ends_at = ends where id = p_id;
  end if;
  perform private.log(case when p_id is null then 'Opened WhatsAppers round' else 'Edited WhatsAppers round' end, (p->>'name') || ' · pot ₦' || (p->>'pot'));
  return made;
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format then
  raise exception 'Check the details. The pot must cover at least one reward.';
end $$;

create function public.admin_close_round(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.affiliate_rounds set closed_at = now() where id = p_id and closed_at is null;
  if not found then raise exception 'This round has already ended.'; end if;
  perform private.log('Closed WhatsAppers round', (select name from public.affiliate_rounds where id = p_id));
end $$;

create function public.admin_decide_referrals(p_ids uuid[], p_approve boolean, p_note text default '') returns void language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_admin();
  if not p_approve and trim(coalesce(p_note, '')) = '' then raise exception 'Give the WhatsApper a reason.'; end if;
  update public.referrals set status = case when p_approve then 'Approved' else 'Rejected' end, note = left(trim(coalesce(p_note, '')), 300) where id = any (p_ids) and status = 'Pending';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Those referrals have already been decided.'; end if;
  perform private.log(case when p_approve then 'Approved referrals' else 'Rejected referrals' end, n || ' referral' || case when n = 1 then '' else 's' end);
end $$;

create function public.admin_reverse_referral(p_id uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare f public.referrals;
begin
  perform private.require_admin();
  if trim(coalesce(p_note, '')) = '' then raise exception 'Give the WhatsApper a reason.'; end if;
  select * into f from public.referrals where id = p_id;
  if f.referrer_id is not null then perform private.lock_balance(f.referrer_id); end if;
  update public.referrals set status = 'Rejected', note = left(trim(p_note), 300) where id = p_id and status = 'Approved';
  if not found then raise exception 'Only an approved referral can be taken back.'; end if;
  if private.whatsapper_balance(f.referrer_id) < 0 then raise exception 'They have already withdrawn this money. Reject their payout first.'; end if;
  perform private.log('Took back a referral reward', '₦' || f.reward || ' from ' || coalesce((select nick from public.profiles where id = f.referrer_id), 'a deleted user'));
end $$;

create function public.admin_remove_user_photo(p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.profiles set photo = null where id = p_user;
  perform private.log('Removed profile picture', (select nick from public.profiles where id = p_user));
end $$;

create or replace function public.admin_save_settings(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.settings set support = p->>'support', rules = p->>'rules', influencer_commission = (p->>'influencerCommission')::int, ugc_commission = (p->>'ugcCommission')::int,
    photo_extra = (p->>'photoExtra')::int, video_extra = (p->>'videoExtra')::int, lead_file_rate = (p->>'leadFileRate')::int, lead_link_rate = (p->>'leadLinkRate')::int,
    affiliate_min_withdrawal = coalesce((p->>'affiliateMinWithdrawal')::int, affiliate_min_withdrawal), guest_chat = coalesce((p->>'guestChat')::boolean, guest_chat), repost_commission = coalesce((p->>'repostCommission')::int, repost_commission), repost_min_fee = coalesce((p->>'repostMinFee')::int, repost_min_fee), repost_min_bonus = coalesce((p->>'repostMinBonus')::int, repost_min_bonus) where id = 1;
  perform private.log('Changed settings and prices', format('commission %s%%/%s%%, extras ₦%s/₦%s, contacts ₦%s/₦%s, repost %s%% min ₦%s/₦%s', p->>'influencerCommission', p->>'ugcCommission', p->>'photoExtra', p->>'videoExtra', p->>'leadFileRate', p->>'leadLinkRate', p->>'repostCommission', p->>'repostMinFee', p->>'repostMinBonus'));
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Check the amounts. Commission is 0 to 100, and contacts cost at least ₦2 each.';
end $$;

------------------------------------------------------------ who can read what

alter table public.affiliate_rounds enable row level security;
alter table public.whatsappers enable row level security;
alter table public.referrals enable row level security;
alter table public.referral_details enable row level security;
create policy read on public.affiliate_rounds for select to authenticated using ((select private.is_admin()));
create policy read on public.whatsappers for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.referrals for select to authenticated using (referrer_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.referral_details for select to authenticated using ((select private.is_admin()));
revoke all on public.affiliate_rounds, public.whatsappers, public.referrals, public.referral_details from anon, authenticated;
grant select on public.affiliate_rounds, public.whatsappers, public.referrals, public.referral_details to authenticated;

revoke execute on function public.whatsapper_board(), public.whatsapper_invite(text), public.track_invite(text, uuid), public.member_photos(uuid[]) from public;
grant execute on function public.whatsapper_board(), public.whatsapper_invite(text), public.track_invite(text, uuid), public.member_photos(uuid[]) to anon, authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'admin\_%' or p.proname in ('join_whatsappers', 'set_my_photo', 'request_payout')) loop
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
    when tg_table_name in ('affiliate_rounds', 'referral_details') then array['wof:admin']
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
do $$ declare t text; begin
  foreach t in array array['affiliate_rounds', 'whatsappers', 'referrals', 'referral_details'] loop
    execute format('create trigger ping after insert or update or delete on public.%I for each row execute function private.ping()', t);
  end loop;
end $$;
