-- Paystack payments, refunds and bank details; editable prices and packages; full admin management with an activity log.

------------------------------------------------------------ the web server's narrow key
-- After checking with Paystack, the web server calls the server_* functions with a secret token.
-- Only its hash is stored here. The token can record payments and nothing else.

create table private.server_key (id int primary key default 1 check (id = 1), token_hash bytea not null);
create function private.require_server(p_token text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.server_key where token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8'))) then
    raise exception 'Not allowed.' using errcode = '42501'; end if;
end $$;

------------------------------------------------------------ tables

alter table public.orders add column paid_at timestamptz;
alter table public.order_items drop constraint order_items_status_check;
alter table public.order_items add constraint order_items_status_check
  check (status in ('Awaiting payment', 'Confirmed', 'In progress', 'In review', 'Completed', 'Cancelled'));
alter table public.order_items alter column status set default 'Awaiting payment';

-- house: listed by the marketplace itself, with no member behind it. demo: sample data, never sold for real money.
alter table public.partners add column house boolean not null default false;
update public.partners set house = demo;

create table public.payments (
  reference text primary key,
  order_id text not null references public.orders on delete restrict,
  user_id uuid references public.profiles on delete set null,
  amount int not null check (amount > 0),
  -- Review: Paystack took an unexpected amount. Duplicate: the order was already paid. Both need an admin.
  status text not null default 'Pending' check (status in ('Pending', 'Paid', 'Failed', 'Review', 'Duplicate')),
  received int,
  channel text,
  mode text not null check (mode in ('test', 'live')),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.payments (order_id);
create index on public.payments (user_id);

create table public.refunds (
  id text primary key,
  payment_reference text not null references public.payments on delete restrict,
  item_id uuid unique references public.order_items on delete restrict,
  user_id uuid references public.profiles on delete set null,
  amount int not null check (amount > 0),
  status text not null default 'Processing' check (status in ('Processing', 'Needs attention', 'Failed', 'Refunded')),
  note text not null default '',
  attempted_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index one_whole_refund on public.refunds (payment_reference) where item_id is null;
create index on public.refunds (user_id);

create table public.bank_accounts (
  user_id uuid primary key references public.profiles on delete cascade,
  bank_code text not null, bank_name text not null, account_number text not null check (account_number ~ '^\d{10}$'),
  account_name text not null, updated_at timestamptz not null default now()
);
-- Copied onto each payout, so editing the account later can't redirect a request already made.
alter table public.payouts add column bank_name text not null, add column account_number text not null, add column account_name text not null, add column transfer_reference text;
alter table public.payouts drop constraint payouts_status_check;
alter table public.payouts add constraint payouts_status_check check (status in ('Requested', 'Approved', 'Paid', 'Rejected'));

create table public.packages (
  id text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  name text not null check (length(name) between 1 and 40),
  price int not null check (price between 100 and 100000000),
  description text not null default '' check (length(description) <= 200),
  items text[] not null check (cardinality(items) between 1 and 10),
  recommended boolean not null default false,
  active boolean not null default true,
  position int not null default 0
);
insert into public.packages (id, name, price, description, items, recommended, position) values
  ('spark', 'Spark', 18000, 'Entry-level campaign for a new offer.', array['30–45 sec emerging creator video', '3 WhatsApp influencer placements', 'Campaign link & report'], false, 1),
  ('blaze', 'Blaze', 45000, 'Content and reach for growing brands.', array['60-sec intermediate creator video', '8 WhatsApp influencer placements', 'Targeted opt-in lead campaign', 'Campaign performance report'], true, 2),
  ('inferno', 'Inferno', 95000, 'A wider multi-influencer activation.', array['120-sec professional creator video', '15 WhatsApp influencer placements', 'Targeted opt-in lead campaign', 'Detailed campaign performance report'], false, 3);

alter table public.settings
  add column photo_extra int not null default 500 check (photo_extra between 0 and 1000000),
  add column video_extra int not null default 1000 check (video_extra between 0 and 1000000),
  add column lead_file_rate int not null default 50 check (lead_file_rate between 2 and 100000),
  add column lead_link_rate int not null default 80 check (lead_link_rate between 2 and 100000);

create table public.admin_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles on delete set null,
  actor text not null, action text not null, target text not null default '', created_at timestamptz not null default now()
);
create index on public.admin_log (created_at desc);
create function private.log(p_action text, p_target text default '') returns void language sql volatile security definer set search_path = '' as
$$ insert into public.admin_log (actor_id, actor, action, target) select id, name, p_action, left(coalesce(p_target, ''), 300) from public.profiles where id = auth.uid() $$;

------------------------------------------------------------ prices now come from the tables admins edit

create or replace function private.quote(sel jsonb, out title text, out detail text, out price int, out partner_id uuid, out reach int, out commission int)
language plpgsql stable security definer set search_path = '' as $$
declare p public.partners; s public.settings; k public.packages; label text; amount int; n int;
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
    select v.l, v.e into label, amount from (values ('file', 'Numbers file', s.lead_file_rate), ('link', 'Numbers with valid link', s.lead_link_rate)) v(id, l, e) where v.id = sel->>'leadType';
    if label is null or n is null or n not in (50, 100, 250, 500) or coalesce(length(sel->>'city') not between 1 and 40, true)
      or coalesce(length(sel->>'interest') not between 1 and 40, true) then return; end if;
    title := 'Audience Builder'; detail := n || ' · ' || label || ' · ' || (sel->>'city') || ' · ' || (sel->>'interest'); price := amount * n;
  when 'fire' then
    select * into k from public.packages where id = sel->>'packageId' and active;
    if k.id is null then return; end if;
    title := k.name || ' Fire Campaign'; detail := array_to_string(k.items, ' · '); price := k.price;
  else return;
  end case;
end $$;

------------------------------------------------------------ paying

create function public.start_payment(p_order text, p_mode text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); o public.orders; total int; ref text := private.new_id('PAY') || substr(private.new_id(''), 2);
begin
  select * into o from public.orders where id = p_order and user_id = me.id for update;
  if o.id is null then raise exception 'Order not found.'; end if;
  if o.paid_at is not null then raise exception 'This order is already paid.'; end if;
  select sum(price) into total from public.order_items where order_id = o.id and status = 'Awaiting payment';
  if total is null then raise exception 'This order was cancelled.'; end if;
  if p_mode = 'live' and exists (select 1 from public.order_items i join public.partners p on p.id = i.partner_id where i.order_id = o.id and p.demo) then
    raise exception 'This order includes a sample profile, which can’t be bought.'; end if;
  if (select count(*) from public.payments where user_id = me.id and created_at > now() - interval '10 minutes') >= 15 then
    raise exception 'Too many payment attempts. Wait a few minutes.'; end if;
  insert into public.payments (reference, order_id, user_id, amount, mode) values (ref, o.id, me.id, total, p_mode);
  return jsonb_build_object('reference', ref, 'amount', total, 'email', o.email);
end $$;

create function public.cancel_order(p_order text) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); o public.orders;
begin
  select * into o from public.orders where id = p_order and user_id = me.id for update;
  if o.id is null then raise exception 'Order not found.'; end if;
  if o.paid_at is not null then raise exception 'This order is paid. Contact support to cancel it.'; end if;
  update public.order_items set status = 'Cancelled' where order_id = o.id;
end $$;

-- Records what Paystack says about a payment. Safe to repeat, and to run twice at once.
create function public.server_settle(p_token text, p_reference text, p_status text, p_kobo bigint, p_currency text, p_channel text) returns text
language plpgsql security definer set search_path = '' as $$
declare pay public.payments; o public.orders;
begin
  perform private.require_server(p_token);
  select * into pay from public.payments where reference = p_reference;
  if pay.reference is null then return 'Unknown'; end if;
  select * into o from public.orders where id = pay.order_id for update;
  select * into pay from public.payments where reference = p_reference for update;
  if pay.status in ('Paid', 'Review', 'Duplicate') then return pay.status; end if;
  if p_status = 'success' then
    pay.status := case when p_currency is distinct from 'NGN' or coalesce(p_kobo, 0) < pay.amount::bigint * 100 then 'Review' when o.paid_at is not null then 'Duplicate' else 'Paid' end;
    update public.payments set status = pay.status, received = (p_kobo / 100)::int, channel = left(p_channel, 40), paid_at = now() where reference = p_reference;
    if pay.status = 'Paid' then
      update public.orders set paid_at = now() where id = o.id;
      -- Includes an order cancelled while the buyer was still paying: they paid, so it goes ahead.
      update public.order_items set status = 'Confirmed' where order_id = o.id;
    end if;
  elsif p_status in ('failed', 'abandoned') then
    -- Not final: the same Paystack page can still be paid later.
    pay.status := 'Failed';
    update public.payments set status = 'Failed' where reference = p_reference and status <> 'Failed';
  end if;
  return pay.status;
end $$;

------------------------------------------------------------ refunds

create function private.refund_job(r public.refunds) returns jsonb language sql stable set search_path = '' as
$$ select jsonb_build_object('id', r.id, 'payment', r.payment_reference, 'amount', r.amount) $$;

-- Cancels a paid item (or returns a whole duplicate/unexpected payment) and records the refund before any money moves.
create function public.admin_start_refund(p_item uuid, p_payment text, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare i public.order_items; pay public.payments; r public.refunds; owner uuid;
begin
  perform private.require_admin();
  if p_item is not null then
    select p.owner_id into owner from public.order_items x join public.partners p on p.id = x.partner_id where x.id = p_item;
    if owner is not null then perform private.lock_balance(owner); end if;
    select * into i from public.order_items where id = p_item for update;
    select * into pay from public.payments where order_id = i.order_id and status = 'Paid';
    if pay.reference is null then raise exception 'There is no payment to refund.'; end if;
    if i.status = 'Cancelled' then raise exception 'This item is already cancelled.'; end if;
    update public.order_items set status = 'Cancelled' where id = i.id;
    if owner is not null and private.balance(owner) < 0 then raise exception 'The partner has already withdrawn this money. Reject their payout first.'; end if;
  else
    select * into pay from public.payments where reference = p_payment and status in ('Duplicate', 'Review') for update;
    if pay.reference is null then raise exception 'This payment can’t be refunded as a whole. Refund its items instead.'; end if;
  end if;
  insert into public.refunds (id, payment_reference, item_id, user_id, amount, note)
  values (private.new_id('RFD'), pay.reference, p_item, pay.user_id, coalesce(i.price, pay.received, pay.amount), left(coalesce(p_note, ''), 300)) returning * into r;
  perform private.log('Started refund', r.id || ' · ₦' || r.amount || coalesce(' · ' || i.title, ' · ' || pay.reference));
  return private.refund_job(r);
exception when unique_violation then raise exception 'A refund for this already exists.';
end $$;

create function public.admin_retry_refund(p_refund text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.refunds;
begin
  perform private.require_admin();
  select * into r from public.refunds where id = p_refund;
  if r.id is null or r.status = 'Refunded' then raise exception 'This refund is already complete.'; end if;
  return private.refund_job(r);
end $$;

-- For money returned outside Paystack, such as a bank transfer.
create function public.admin_mark_refunded(p_refund text, p_note text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if trim(coalesce(p_note, '')) = '' then raise exception 'Say how the money was returned.'; end if;
  update public.refunds set status = 'Refunded', note = left(trim(p_note), 300) where id = p_refund and status in ('Failed', 'Needs attention');
  if not found then raise exception 'Only a failed or stuck refund can be marked by hand.'; end if;
  perform private.log('Marked refund as returned by hand', p_refund || ' · ' || p_note);
end $$;

create function public.server_record_refund(p_token text, p_refund text, p_status text) returns text language plpgsql security definer set search_path = '' as $$
declare s text := case p_status when 'processed' then 'Refunded' when 'failed' then 'Failed' when 'needs-attention' then 'Needs attention' else 'Processing' end;
begin
  perform private.require_server(p_token);
  update public.refunds set status = s, attempted_at = now() where id = p_refund and status <> 'Refunded';
  return (select status from public.refunds where id = p_refund);
end $$;
create function public.server_open_refunds(p_token text, p_payment text) returns setof text language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_server(p_token);
  return query select id from public.refunds where payment_reference = p_payment and status <> 'Refunded';
end $$;

------------------------------------------------------------ bank details and payouts

-- The account name is the one the bank returned to our server, never one the partner typed.
create function public.save_bank_account(p_token text, p_bank_code text, p_bank_name text, p_number text, p_account_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me();
begin
  perform private.require_server(p_token);
  insert into public.bank_accounts (user_id, bank_code, bank_name, account_number, account_name) values (me.id, p_bank_code, p_bank_name, p_number, p_account_name)
  on conflict (user_id) do update set bank_code = excluded.bank_code, bank_name = excluded.bank_name, account_number = excluded.account_number, account_name = excluded.account_name, updated_at = now();
end $$;

create or replace function public.request_payout(p_amount int) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles := private.me(); b public.bank_accounts;
begin
  perform private.lock_balance(me.id);
  if coalesce(p_amount, 0) < 1 then raise exception 'Enter a whole-naira amount.'; end if;
  if p_amount > private.balance(me.id) then raise exception 'That is more than your available balance.'; end if;
  select * into b from public.bank_accounts where user_id = me.id;
  if b.user_id is null then raise exception 'Add your bank account first.'; end if;
  insert into public.payouts (id, user_id, amount, bank_name, account_number, account_name) values (private.new_id('WDR'), me.id, p_amount, b.bank_name, b.account_number, b.account_name);
end $$;

drop function public.admin_set_payout_status(text, text);
create function public.admin_set_payout_status(p_payout text, p_status text, p_transfer_reference text default null) returns void language plpgsql security definer set search_path = '' as $$
declare w public.payouts;
begin
  perform private.require_admin();
  select * into w from public.payouts where id = p_payout;
  if w.user_id is not null then perform private.lock_balance(w.user_id); end if;
  select * into w from public.payouts where id = p_payout for update;
  if w.status = 'Paid' then raise exception 'This payout has been paid and can’t be changed.'; end if;
  if w.status = 'Rejected' and p_status <> 'Rejected' and w.amount > private.balance(w.user_id) then
    raise exception 'The partner no longer has enough balance for this payout.'; end if;
  if p_status = 'Paid' and (w.status <> 'Approved' or trim(coalesce(p_transfer_reference, '')) = '') then
    raise exception 'Approve the payout, send the money, then enter the transfer reference.'; end if;
  update public.payouts set status = p_status, transfer_reference = case when p_status = 'Paid' then left(trim(p_transfer_reference), 100) end where id = p_payout;
  perform private.log('Payout ' || lower(p_status), p_payout || ' · ₦' || w.amount);
end $$;

------------------------------------------------------------ admin: orders

create or replace function public.admin_set_item_status(p_item uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
declare i public.order_items; owner uuid; paid boolean;
begin
  perform private.require_admin();
  select p.owner_id into owner from public.order_items x join public.partners p on p.id = x.partner_id where x.id = p_item;
  if owner is not null then perform private.lock_balance(owner); end if;
  select * into i from public.order_items where id = p_item for update;
  select paid_at is not null into paid from public.orders where id = i.order_id;
  if i.status = p_status then return; end if;
  if i.status = 'Cancelled' then raise exception 'A cancelled item can’t be reopened.'; end if;
  if paid and p_status = 'Cancelled' then raise exception 'This item is paid. Use Cancel and refund.'; end if;
  if not paid and p_status <> 'Cancelled' then raise exception 'This item hasn’t been paid for yet.'; end if;
  if p_status = 'Awaiting payment' then raise exception 'This item is already paid.'; end if;
  update public.order_items set status = p_status where id = p_item;
  if i.status = 'Completed' and owner is not null and private.balance(owner) < 0 then
    raise exception 'The partner has already withdrawn this money. Reject their payout first.'; end if;
  perform private.log('Order item: ' || p_status, i.order_id || ' · ' || i.title);
end $$;

create function public.admin_update_brief(p_item uuid, p_brief jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare b jsonb;
begin
  perform private.require_admin();
  b := jsonb_build_object('brand', left(trim(coalesce(p_brief->>'brand', '')), 80), 'objective', left(trim(coalesce(p_brief->>'objective', '')), 1000),
    'link', left(trim(coalesce(p_brief->>'link', '')), 500), 'asset', left(trim(coalesce(p_brief->>'asset', '')), 500));
  if b->>'brand' = '' or b->>'objective' = '' then raise exception 'Enter the brand and campaign objective.'; end if;
  if (b->>'link' <> '' and b->>'link' !~* '^https?://') or (b->>'asset' <> '' and b->>'asset' !~* '^https?://') then raise exception 'Links must start with http:// or https://.'; end if;
  update public.order_items set brief = b where id = p_item;
  perform private.log('Edited brief', (select order_id || ' · ' || title from public.order_items where id = p_item));
end $$;

create function public.admin_delete_order(p_order text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if exists (select 1 from public.payments where order_id = p_order) then raise exception 'Orders with payment attempts are kept as records. Cancel it instead.'; end if;
  delete from public.orders where id = p_order and paid_at is null;
  perform private.log('Deleted unpaid order', p_order);
end $$;

------------------------------------------------------------ admin: partners

create or replace function public.admin_set_partner_status(p_partner uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.partners set status = p_status where id = p_partner;
  perform private.log('Partner: ' || p_status, (select name from public.partners where id = p_partner));
exception when unique_violation then raise exception 'This person has a newer application for the same track.';
end $$;

create function public.admin_save_partner(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare inf boolean; kind text := p->>'role';
begin
  perform private.require_admin();
  if p_id is not null then select role into kind from public.partners where id = p_id; end if;
  if kind is null then raise exception 'Partner not found.'; end if;
  inf := kind = 'influencer';
  if inf and (p->>'views')::int > (p->>'contacts')::int then raise exception 'Average views cannot be higher than the contact base.'; end if;
  if p_id is null then
    insert into public.partners (role, house, status, name, city, niche, tier, portfolio, contacts, views, base, rate45, rate60, rate120)
    values (kind, true, 'Approved', trim(p->>'name'), trim(p->>'city'), trim(p->>'niche'), coalesce(nullif(trim(p->>'tier'), ''), 'New'), coalesce(trim(p->>'portfolio'), ''),
      case when inf then (p->>'contacts')::int else 0 end, case when inf then (p->>'views')::int else 0 end, case when inf then (p->>'base')::int else 0 end,
      case when inf then 0 else (p->'rates'->>'45')::int end, case when inf then 0 else (p->'rates'->>'60')::int end, case when inf then 0 else (p->'rates'->>'120')::int end);
  else
    update public.partners set name = trim(p->>'name'), city = trim(p->>'city'), niche = trim(p->>'niche'), tier = coalesce(nullif(trim(p->>'tier'), ''), 'New'), portfolio = coalesce(trim(p->>'portfolio'), ''),
      contacts = case when inf then (p->>'contacts')::int else 0 end, views = case when inf then (p->>'views')::int else 0 end, base = case when inf then (p->>'base')::int else 0 end,
      rate45 = case when inf then 0 else (p->'rates'->>'45')::int end, rate60 = case when inf then 0 else (p->'rates'->>'60')::int end, rate120 = case when inf then 0 else (p->'rates'->>'120')::int end
    where id = p_id;
  end if;
  perform private.log(case when p_id is null then 'Added partner' else 'Edited partner' end, p->>'name');
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Check the details. Rates must be whole naira, at least ₦100.';
end $$;

create function public.admin_delete_partner(p_partner uuid) returns void language plpgsql security definer set search_path = '' as $$
declare n text;
begin
  perform private.require_admin();
  if exists (select 1 from public.order_items where partner_id = p_partner) then raise exception 'This partner has bookings, so their record is kept. Set them to Rejected to unlist them.'; end if;
  delete from public.partners where id = p_partner returning name into n;
  perform private.log('Deleted partner', n);
end $$;

------------------------------------------------------------ admin: users

create or replace function public.admin_set_suspended(p_user uuid, p_suspended boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if p_user = auth.uid() then raise exception 'You can’t suspend your own account.'; end if;
  update public.profiles set suspended = p_suspended where id = p_user;
  perform private.log(case when p_suspended then 'Suspended user' else 'Restored user' end, (select email from public.profiles where id = p_user));
end $$;

create function public.admin_update_user(p_user uuid, p_name text, p_mobile text, p_state text, p_nick text, p_role text) returns void language plpgsql security definer set search_path = '' as $$
declare old public.profiles;
begin
  perform private.require_admin();
  select * into old from public.profiles where id = p_user for update;
  if old.id is null then raise exception 'User not found.'; end if;
  if p_user = auth.uid() and p_role <> 'admin' then raise exception 'You can’t remove your own admin access.'; end if;
  if p_nick is distinct from old.nick and private.nick_reserved(p_nick) then raise exception 'That nickname is reserved.'; end if;
  update public.profiles set name = trim(p_name), mobile = left(regexp_replace(coalesce(p_mobile, ''), '[^0-9]', '', 'g'), 15), state = left(coalesce(p_state, ''), 40), nick = p_nick, role = p_role where id = p_user;
  perform private.log(case when old.role <> p_role then case p_role when 'admin' then 'Made admin' else 'Removed admin' end else 'Edited user' end, old.email);
exception
  when unique_violation then raise exception 'That nickname is already taken.';
  when check_violation then raise exception 'Check the name and nickname (2–24 letters, numbers or underscores).';
end $$;

create function public.admin_delete_user(p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
declare mail text;
begin
  perform private.require_admin();
  if p_user = auth.uid() then raise exception 'You can’t delete your own account.'; end if;
  perform private.lock_balance(p_user);
  if private.balance(p_user) <> 0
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

------------------------------------------------------------ admin: packages, settings, chat

create function public.admin_save_package(p_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare lines text[]; slug text := coalesce(p_id, left(trim(both '-' from regexp_replace(lower(p->>'name'), '[^a-z0-9]+', '-', 'g')), 40));
begin
  perform private.require_admin();
  select array_agg(left(trim(x), 120)) into lines from jsonb_array_elements_text(p->'items') x where trim(x) <> '';
  if p_id is null then
    insert into public.packages (id, name, price, description, items, recommended, active, position)
    values (slug, trim(p->>'name'), (p->>'price')::int, trim(p->>'description'), lines, (p->>'recommended')::boolean, (p->>'active')::boolean, (p->>'position')::int);
  else
    update public.packages set name = trim(p->>'name'), price = (p->>'price')::int, description = trim(p->>'description'), items = lines,
      recommended = (p->>'recommended')::boolean, active = (p->>'active')::boolean, position = (p->>'position')::int where id = p_id;
  end if;
  perform private.log(case when p_id is null then 'Added package' else 'Edited package' end, (p->>'name') || ' · ₦' || (p->>'price'));
exception
  when unique_violation then raise exception 'A package with that name already exists.';
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Check the name, the price (at least ₦100) and that there are 1 to 10 items.';
end $$;
create function public.admin_delete_package(p_id text) returns void language plpgsql security definer set search_path = '' as
$$ begin perform private.require_admin(); delete from public.packages where id = p_id; perform private.log('Deleted package', p_id); end $$;

drop function public.admin_save_settings(text, int, int, text);
create function public.admin_save_settings(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.settings set support = p->>'support', rules = p->>'rules', influencer_commission = (p->>'influencerCommission')::int, ugc_commission = (p->>'ugcCommission')::int,
    photo_extra = (p->>'photoExtra')::int, video_extra = (p->>'videoExtra')::int, lead_file_rate = (p->>'leadFileRate')::int, lead_link_rate = (p->>'leadLinkRate')::int where id = 1;
  perform private.log('Changed settings and prices', format('commission %s%%/%s%%, extras ₦%s/₦%s, contacts ₦%s/₦%s', p->>'influencerCommission', p->>'ugcCommission', p->>'photoExtra', p->>'videoExtra', p->>'leadFileRate', p->>'leadLinkRate'));
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Check the amounts. Commission is 0 to 100, and contacts cost at least ₦2 each.';
end $$;

create or replace function public.admin_set_hidden(p_message uuid, p_hidden boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.messages set hidden = p_hidden where id = p_message;
  perform private.log(case when p_hidden then 'Hid message' else 'Restored message' end, (select nick || ': ' || body from public.messages where id = p_message));
end $$;
create or replace function public.admin_dismiss_reports(p_message uuid) returns void language plpgsql security definer set search_path = '' as
$$ begin perform private.require_admin(); delete from public.reports where message_id = p_message; perform private.log('Dismissed reports', (select nick || ': ' || body from public.messages where id = p_message)); end $$;
create or replace function public.admin_set_muted(p_room text, p_muted boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.settings set muted_rooms = case when p_muted then array_append(array_remove(muted_rooms, p_room), p_room) else array_remove(muted_rooms, p_room) end where id = 1;
  perform private.log(case when p_muted then 'Muted room' else 'Unmuted room' end, p_room);
end $$;
create function public.admin_delete_message(p_message uuid) returns void language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  perform private.require_admin();
  delete from public.messages where id = p_message returning nick || ': ' || body into t;
  perform private.log('Deleted message', t);
end $$;
create function public.admin_announce(p_room text, p_body text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if length(trim(coalesce(p_body, ''))) not between 1 and 300 then raise exception 'Write a message of up to 300 characters.'; end if;
  insert into public.messages (room, nick, body, system) values (p_room, 'FireTeam', trim(p_body), true);
  perform private.log('Posted announcement', p_room || ': ' || p_body);
end $$;

------------------------------------------------------------ who can read what

create function private.order_paid(p_order text) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.orders where id = p_order and paid_at is not null) $$;

alter table public.payments enable row level security;
alter table public.refunds enable row level security;
alter table public.bank_accounts enable row level security;
alter table public.packages enable row level security;
alter table public.admin_log enable row level security;

drop policy read on public.partners;
create policy read on public.partners for select to anon, authenticated
  using ((status = 'Approved' and (house or private.is_active(owner_id))) or owner_id = (select auth.uid()) or (select private.is_admin()));
-- Partners only see work that has been paid for.
drop policy read on public.order_items;
create policy read on public.order_items for select to authenticated
  using ((select private.is_admin()) or private.owns_order(order_id) or (private.owns_partner(partner_id) and private.order_paid(order_id)));
create policy read on public.payments for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.refunds for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.bank_accounts for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy read on public.packages for select to anon, authenticated using (active or (select private.is_admin()));
create policy read on public.admin_log for select to authenticated using ((select private.is_admin()));

revoke all on public.payments, public.refunds, public.bank_accounts, public.packages, public.admin_log from anon, authenticated;
grant select on public.packages to anon, authenticated;
grant select on public.payments, public.refunds, public.bank_accounts, public.admin_log to authenticated;

-- Everything in public is for signed-in users, except that the web server calls server_* without a user.
revoke execute on all functions in schema public from public, anon;
grant execute on function private.order_paid(text) to anon, authenticated;
grant execute on function public.server_settle(text, text, text, bigint, text, text), public.server_record_refund(text, text, text), public.server_open_refunds(text, text) to anon, authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(admin_|start_payment|cancel_order|save_bank_account|request_payout)' loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

------------------------------------------------------------ live updates for the new tables

create or replace function private.ping() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); topics text[]; t text;
begin
  topics := case
    when tg_table_name in ('messages', 'settings', 'packages') then array['wof:public']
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
  foreach t in array array['payments', 'refunds', 'bank_accounts', 'packages', 'admin_log'] loop
    execute format('create trigger ping after insert or update or delete on public.%I for each row execute function private.ping()', t);
  end loop;
end $$;
