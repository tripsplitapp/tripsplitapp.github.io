-- TripSplit update (2026-12-14): split by receipt items, plan costs that become expenses, and nudges
-- for everyone who still owes. Run once in Supabase > SQL Editor > New query. Safe to run more than once.

-- ===== 20261213000014_receipt_items.sql =====
-- Split an expense by receipt items: list the items, everyone taps what they had,
-- and tax / tip / fees (total minus the items) are shared in proportion to what each person had.
-- Shares are always recomputed here in the database, so balances stay exact to the cent.

alter table public.expenses add column if not exists itemized boolean not null default false;
-- Who shares items nobody has claimed yet (the people chosen when the expense was split by items).
alter table public.expenses add column if not exists item_pool uuid[];

create table if not exists public.expense_items (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  price_cents bigint not null check (price_cents > 0 and price_cents < 100000000000),
  sort int not null default 0
);
create index if not exists expense_items_expense_idx on public.expense_items(expense_id);
create index if not exists expense_items_trip_idx on public.expense_items(trip_id);

create table if not exists public.expense_item_claims (
  item_id uuid not null references public.expense_items(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.trip_members(id),
  primary key (item_id, member_id)
);
create index if not exists expense_item_claims_trip_idx on public.expense_item_claims(trip_id);

-- Recompute expense_participants from the items and claims.
create or replace function public._recompute_item_shares(p_expense uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  e public.expenses; v_items_total bigint; v_extra bigint; v_sub_total bigint; v_given bigint; v_left bigint;
  it record; r record; v_n int; v_each bigint; v_rem bigint; v_i int;
begin
  select * into e from public.expenses where id = p_expense for update;
  if not e.itemized then return; end if;
  select coalesce(sum(price_cents), 0) into v_items_total from public.expense_items where expense_id = p_expense;
  if v_items_total = 0 then raise exception 'Add at least one item'; end if;
  if v_items_total > e.amount_cents then
    raise exception 'Items add up to more than the expense total. Check the prices or the total.';
  end if;
  v_extra := e.amount_cents - v_items_total;

  create temp table if not exists _subs(member_id uuid primary key, cents bigint not null default 0) on commit drop;
  delete from _subs;

  for it in select i.id, i.price_cents from public.expense_items i where i.expense_id = p_expense order by i.sort, i.id loop
    -- Claimants, or the pool when nobody has claimed it yet. Active members only.
    create temp table if not exists _who(member_id uuid) on commit drop;
    delete from _who;
    insert into _who select c.member_id from public.expense_item_claims c
      join public.trip_members m on m.id = c.member_id and m.status = 'active' where c.item_id = it.id;
    if not exists (select 1 from _who) then
      insert into _who select m.id from public.trip_members m where m.id = any(e.item_pool) and m.status = 'active';
    end if;
    select count(*) into v_n from _who;
    if v_n = 0 then raise exception 'Nobody is left to share an unclaimed item'; end if;
    v_each := it.price_cents / v_n; v_rem := it.price_cents - v_each * v_n; v_i := 0;
    for r in select member_id from _who order by member_id loop
      v_i := v_i + 1;
      insert into _subs(member_id, cents) values (r.member_id, v_each + case when v_i <= v_rem then 1 else 0 end)
      on conflict (member_id) do update set cents = _subs.cents + excluded.cents;
    end loop;
  end loop;

  -- Share tax/tip/fees in proportion to each subtotal; leftover cents go to the largest remainders.
  select sum(cents) into v_sub_total from _subs;
  create temp table if not exists _shares(member_id uuid primary key, cents bigint, frac numeric) on commit drop;
  delete from _shares;
  insert into _shares select member_id, cents + (cents * v_extra) / v_sub_total, ((cents * v_extra) % v_sub_total)::numeric from _subs;
  select sum(cents) into v_given from _shares;
  v_left := e.amount_cents - v_given;
  update _shares s set cents = s.cents + 1 from (
    select member_id from _shares order by frac desc, member_id limit v_left) top where s.member_id = top.member_id;

  delete from public.expense_participants where expense_id = p_expense;
  insert into public.expense_participants(expense_id, trip_id, member_id, share_cents, percent)
  select p_expense, e.trip_id, member_id, cents, null from _shares where cents > 0;
  update public.expenses set split_type = 'exact', updated_at = now() where id = p_expense;
end $$;

create or replace function public.set_expense_items(p_expense uuid, p_items jsonb, p_pool uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); e public.expenses; v_n int; v_bad int; it record; v_keep uuid[] := '{}'; v_new uuid;
begin
  select * into e from public.expenses where id = p_expense and deleted_at is null for update;
  if not found or not public.is_trip_member(e.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(e.trip_id);
  if e.created_by <> v_uid and not public.is_trip_organizer(e.trip_id) then
    raise exception 'Only the person who added this expense or an organizer can change its items' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'Invalid items'; end if;
  v_n := jsonb_array_length(p_items);

  if v_n = 0 then
    -- Turn item splitting off: keep the current shares as a custom split.
    delete from public.expense_items where expense_id = p_expense;
    update public.expenses set itemized = false, item_pool = null, updated_at = now() where id = p_expense;
    return;
  end if;
  if v_n > 150 then raise exception 'A receipt can have up to 150 items'; end if;
  select count(*) into v_bad from jsonb_to_recordset(p_items) x(name text, price_cents bigint)
    where nullif(btrim(x.name), '') is null or x.price_cents is null or x.price_cents <= 0;
  if v_bad > 0 then raise exception 'Every item needs a name and a price above zero'; end if;

  if p_pool is null or cardinality(p_pool) = 0 then raise exception 'Choose who shares items nobody has claimed'; end if;
  if exists (select 1 from unnest(p_pool) u(id) left join public.trip_members m on m.id = u.id and m.trip_id = e.trip_id and m.status = 'active' where m.id is null) then
    raise exception 'Everyone in the split must be a member of this trip';
  end if;

  -- Update items that kept their id (so claims survive edits), add new ones, remove the rest.
  for it in select nullif(x.v->>'id', '')::uuid as id, x.v->>'name' as name, (x.v->>'price_cents')::bigint as price_cents, x.ord
      from jsonb_array_elements(p_items) with ordinality x(v, ord) loop
    if it.id is not null and exists (select 1 from public.expense_items where id = it.id and expense_id = p_expense) then
      update public.expense_items set name = left(btrim(it.name), 80), price_cents = it.price_cents, sort = it.ord where id = it.id;
      v_keep := v_keep || it.id;
    else
      insert into public.expense_items(expense_id, trip_id, name, price_cents, sort)
      values (p_expense, e.trip_id, left(btrim(it.name), 80), it.price_cents, it.ord) returning id into v_new;
      v_keep := v_keep || v_new;
    end if;
  end loop;
  delete from public.expense_items where expense_id = p_expense and not (id = any(v_keep));

  update public.expenses set itemized = true, item_pool = p_pool where id = p_expense;
  perform public._recompute_item_shares(p_expense);
  perform public._log(e.trip_id, 'expense.itemized', 'expense', p_expense, jsonb_build_object('description', e.description, 'items', v_n));
  perform public._notify_trip(e.trip_id, v_uid, 'expense_itemized', 'Tap what you had',
    e.description || ' is split by items. Tap the items you had.', '/trips/' || e.trip_id || '/expenses');
end $$;

create or replace function public.set_item_claim(p_item uuid, p_member uuid, p_claimed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); i public.expense_items; e public.expenses; v_me uuid;
begin
  select * into i from public.expense_items where id = p_item;
  if not found or not public.is_trip_member(i.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(i.trip_id);
  select * into e from public.expenses where id = i.expense_id and deleted_at is null;
  if not found then raise exception 'Expense not found'; end if;
  v_me := public.my_member_id(i.trip_id);
  if p_member is null then p_member := v_me; end if;
  if not exists (select 1 from public.trip_members where id = p_member and trip_id = i.trip_id and status = 'active') then
    raise exception 'That person is not in this trip';
  end if;
  -- You can tap your own items. The person who added the expense, or an organizer, can tap for anyone
  -- (useful for friends who haven't joined the app yet).
  if p_member <> v_me and e.created_by <> v_uid and not public.is_trip_organizer(i.trip_id) then
    raise exception 'You can only tap your own items' using errcode = '42501';
  end if;
  if p_claimed then
    insert into public.expense_item_claims(item_id, trip_id, member_id) values (p_item, i.trip_id, p_member) on conflict do nothing;
  else
    delete from public.expense_item_claims where item_id = p_item and member_id = p_member;
  end if;
  perform public._recompute_item_shares(i.expense_id);
end $$;

-- Re-run after the expense itself is edited (total or payers changed).
create or replace function public.recompute_expense_items(p_expense uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e public.expenses;
begin
  perform public.assert_active_user();
  select * into e from public.expenses where id = p_expense and deleted_at is null;
  if not found or not public.is_trip_member(e.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._recompute_item_shares(p_expense);
end $$;

alter table public.expense_items enable row level security;
alter table public.expense_item_claims enable row level security;
revoke all on public.expense_items, public.expense_item_claims from anon, authenticated;
grant select on public.expense_items, public.expense_item_claims to authenticated;
drop policy if exists expense_items_select on public.expense_items;
create policy expense_items_select on public.expense_items for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists expense_item_claims_select on public.expense_item_claims;
create policy expense_item_claims_select on public.expense_item_claims for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['expense_items','expense_item_claims'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

revoke execute on function public._recompute_item_shares(uuid) from public, anon, authenticated;
revoke execute on function public.set_expense_items(uuid, jsonb, uuid[]), public.set_item_claim(uuid, uuid, boolean),
  public.recompute_expense_items(uuid) from public, anon;
grant execute on function public.set_expense_items(uuid, jsonb, uuid[]), public.set_item_claim(uuid, uuid, boolean),
  public.recompute_expense_items(uuid) to authenticated;

-- ===== 20261213000015_plan_costs_nudges.sql =====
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
