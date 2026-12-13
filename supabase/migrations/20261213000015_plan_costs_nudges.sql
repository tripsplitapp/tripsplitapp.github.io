-- 1) Itinerary plans can carry an estimated cost and be turned into a real expense.
-- 2) A friendly nudge to everyone who still owes money on a trip (in-app notification, rate limited).

alter table public.itinerary_items add column if not exists cost_cents bigint
  check (cost_cents is null or (cost_cents > 0 and cost_cents < 100000000000));
alter table public.itinerary_items add column if not exists expense_id uuid references public.expenses(id) on delete set null;

-- Set or clear a plan's estimated cost. Same people who can edit the plan.
create or replace function public.set_itinerary_cost(p_item uuid, p_cost_cents bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.itinerary_items;
begin
  select * into v_item from public.itinerary_items where id = p_item;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  if v_item.created_by_member <> public.my_member_id(v_item.trip_id) and not public.is_trip_organizer(v_item.trip_id) then
    raise exception 'Only the person who added it or an organizer can edit it' using errcode = '42501';
  end if;
  if p_cost_cents is not null and (p_cost_cents <= 0 or p_cost_cents >= 100000000000) then raise exception 'Enter a cost greater than zero'; end if;
  update public.itinerary_items set cost_cents = p_cost_cents, updated_at = now() where id = p_item;
end $$;

-- After someone records the plan as an expense, remember the link so the plan shows "Added as an expense".
create or replace function public.link_itinerary_expense(p_item uuid, p_expense uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.itinerary_items; v_exp public.expenses;
begin
  select * into v_item from public.itinerary_items where id = p_item;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  select * into v_exp from public.expenses where id = p_expense and deleted_at is null;
  if not found or v_exp.trip_id <> v_item.trip_id then raise exception 'That expense is not part of this trip'; end if;
  if v_exp.created_by <> v_uid and not public.is_trip_organizer(v_item.trip_id) then
    raise exception 'Only the person who added the expense can link it' using errcode = '42501';
  end if;
  update public.itinerary_items set expense_id = p_expense, updated_at = now() where id = p_item;
end $$;

-- Nudges -------------------------------------------------------------------
create table if not exists public.trip_nudges (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  sent_by_member uuid not null references public.trip_members(id),
  recipients int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists trip_nudges_trip_idx on public.trip_nudges(trip_id, created_at desc);

-- Net balance per active member, the same rules as the app: expenses (not deleted) and confirmed payments only.
create or replace function public._trip_balances(p_trip uuid)
returns table(member_id uuid, balance_cents bigint) language sql stable security definer set search_path = public as $$
  with x as (
    select p.member_id, p.amount_cents as c from public.expense_payers p join public.expenses e on e.id = p.expense_id
      where e.trip_id = p_trip and e.deleted_at is null
    union all
    select p.member_id, -p.share_cents from public.expense_participants p join public.expenses e on e.id = p.expense_id
      where e.trip_id = p_trip and e.deleted_at is null
    union all
    select from_member_id, amount_cents from public.payments where trip_id = p_trip and status = 'succeeded'
    union all
    select to_member_id, -amount_cents from public.payments where trip_id = p_trip and status = 'succeeded'
  )
  select m.id, coalesce(sum(x.c), 0)::bigint
  from public.trip_members m left join x on x.member_id = m.id
  where m.trip_id = p_trip and m.status = 'active'
  group by m.id;
$$;

-- Organizers, and anyone the group owes money to, can nudge everyone who still owes. Once per 24 hours per trip.
create or replace function public.nudge_debtors(p_trip uuid) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.assert_active_user(); v_trip public.trips; v_me uuid; v_my_bal bigint; v_last timestamptz;
  v_name text; r record; v_sent int := 0; v_unlinked int := 0;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into v_trip from public.trips where id = p_trip;
  v_me := public.my_member_id(p_trip);
  select balance_cents into v_my_bal from public._trip_balances(p_trip) where member_id = v_me;
  if not public.is_trip_organizer(p_trip) and coalesce(v_my_bal, 0) <= 0 then
    raise exception 'Only organizers or people who are owed money can send a nudge' using errcode = '42501';
  end if;
  select max(created_at) into v_last from public.trip_nudges where trip_id = p_trip;
  if v_last is not null and v_last > now() - interval '24 hours' then
    raise exception 'A nudge was already sent in the last 24 hours. You can send another after %', to_char(v_last + interval '24 hours', 'Mon DD HH24:MI "UTC"');
  end if;
  select display_name into v_name from public.trip_members where id = v_me;
  for r in select b.member_id, b.balance_cents, m.user_id from public._trip_balances(p_trip) b
           join public.trip_members m on m.id = b.member_id
           where b.balance_cents < 0 and b.member_id <> v_me loop
    if r.user_id is null then v_unlinked := v_unlinked + 1; continue; end if;
    perform public._notify_member(r.member_id, 'payment_reminder', 'Friendly nudge from ' || coalesce(v_name, 'your group'),
      'You still owe ' || public._fmt_money(-r.balance_cents, v_trip.currency) || ' on ' || v_trip.name || '. Open Payments to settle up.',
      '/trips/' || p_trip || '/payments');
    v_sent := v_sent + 1;
  end loop;
  if v_sent = 0 and v_unlinked = 0 then raise exception 'Nobody owes money right now'; end if;
  insert into public.trip_nudges(trip_id, sent_by_member, recipients) values (p_trip, v_me, v_sent);
  perform public._log(p_trip, 'trip.nudged', 'trip', p_trip, json_build_object('recipients', v_sent)::jsonb);
  return json_build_object('notified', v_sent, 'not_signed_up', v_unlinked);
end $$;

alter table public.trip_nudges enable row level security;
revoke all on public.trip_nudges from anon, authenticated;
grant select on public.trip_nudges to authenticated;
drop policy if exists trip_nudges_select on public.trip_nudges;
create policy trip_nudges_select on public.trip_nudges for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());

revoke execute on function public._trip_balances(uuid) from public, anon, authenticated;
revoke execute on function public.set_itinerary_cost(uuid, bigint), public.link_itinerary_expense(uuid, uuid), public.nudge_debtors(uuid) from public, anon;
grant execute on function public.set_itinerary_cost(uuid, bigint), public.link_itinerary_expense(uuid, uuid), public.nudge_debtors(uuid) to authenticated;
