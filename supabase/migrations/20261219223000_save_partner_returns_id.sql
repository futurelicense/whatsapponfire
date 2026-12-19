-- Returns the profile's id, so a photo can be added to a new profile in the same step.
drop function public.admin_save_partner(uuid, jsonb);
create function public.admin_save_partner(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare inf boolean; kind text := p->>'role'; made uuid := p_id;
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
      case when inf then 0 else (p->'rates'->>'45')::int end, case when inf then 0 else (p->'rates'->>'60')::int end, case when inf then 0 else (p->'rates'->>'120')::int end) returning id into made;
  else
    update public.partners set name = trim(p->>'name'), city = trim(p->>'city'), niche = trim(p->>'niche'), tier = coalesce(nullif(trim(p->>'tier'), ''), 'New'), portfolio = coalesce(trim(p->>'portfolio'), ''),
      contacts = case when inf then (p->>'contacts')::int else 0 end, views = case when inf then (p->>'views')::int else 0 end, base = case when inf then (p->>'base')::int else 0 end,
      rate45 = case when inf then 0 else (p->'rates'->>'45')::int end, rate60 = case when inf then 0 else (p->'rates'->>'60')::int end, rate120 = case when inf then 0 else (p->'rates'->>'120')::int end
    where id = p_id;
  end if;
  perform private.log(case when p_id is null then 'Added partner' else 'Edited partner' end, p->>'name');
  return made;
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Check the details. Rates must be whole naira, at least ₦100.';
end $$;
revoke execute on function public.admin_save_partner(uuid, jsonb) from public, anon;
grant execute on function public.admin_save_partner(uuid, jsonb) to authenticated;
