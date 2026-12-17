-- TripSplit update (2026-12-17): group pot (kitty) and repeating expenses (rent, bills).
-- Run once in Supabase > SQL Editor > New query. Safe to run more than once.
-- Needs the earlier updates (up to 2026-12-15, Zelle) to have been run first.

-- 1) Group pot (kitty): everyone chips in up front and shared costs are paid from the pot.
--    The pot is a special trip member that nobody can join as. Chipping in is an expense paid by the person
--    for the pot; spending from the pot is an expense paid by the pot. Balances then work out on their own:
--    money left in the pot shows as the pot owing people, and an overspent pot shows as people owing the pot.
-- 2) Recurring expenses (rent, bills, subscriptions): saved once, added again every week or month.

-- Group pot ------------------------------------------------------------------
alter table public.trip_members add column if not exists is_pot boolean not null default false;
alter table public.expenses add column if not exists pot_transfer boolean not null default false;
create unique index if not exists trip_members_one_pot on public.trip_members(trip_id) where is_pot and status = 'active';

-- Nobody can claim the pot as themselves or make it an organizer.
create or replace function public._guard_pot_member() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.is_pot and (new.user_id is not null or new.role <> 'member') then
    raise exception 'The group pot is not a person and cannot be joined';
  end if;
  if not old.is_pot and new.is_pot then raise exception 'Not allowed'; end if;
  return new;
end $$;
drop trigger if exists guard_pot_member on public.trip_members;
create trigger guard_pot_member before update on public.trip_members for each row execute function public._guard_pot_member();

create or replace function public.create_group_pot(p_trip uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_id uuid;
begin
  if not public.is_trip_organizer(p_trip) then raise exception 'Only an organizer can start a group pot' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  select id into v_id from public.trip_members where trip_id = p_trip and is_pot and status = 'active';
  if v_id is not null then return v_id; end if;
  if exists (select 1 from public.trip_members where trip_id = p_trip and status = 'active' and lower(display_name) = 'group pot') then
    raise exception 'Someone in this trip is already called "Group pot". Rename them first.';
  end if;
  insert into public.trip_members(trip_id, user_id, display_name, role, is_pot) values (p_trip, null, 'Group pot', 'member', true)
  returning id into v_id;
  perform public._log(p_trip, 'pot.created', 'member', v_id, '{}'::jsonb);
  return v_id;
end $$;

-- Money into the pot (p_kind = 'chip_in': p_member put money in) or back out of it
-- (p_kind = 'refund': the pot gave p_member money back). Recorded as an expense marked pot_transfer,
-- so it moves balances but isn't counted as trip spending.
create or replace function public.pot_transfer(p_trip uuid, p_member uuid, p_amount_cents bigint, p_kind text, p_client_request_id uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_pot uuid; v_id uuid; v_me uuid := public.my_member_id(p_trip);
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select id into v_pot from public.trip_members where trip_id = p_trip and is_pot and status = 'active';
  if v_pot is null then raise exception 'This trip has no group pot yet'; end if;
  if p_kind not in ('chip_in', 'refund') then raise exception 'Invalid pot transfer'; end if;
  if not exists (select 1 from public.trip_members where id = p_member and trip_id = p_trip and status = 'active' and not is_pot) then
    raise exception 'Pick someone in this trip';
  end if;
  if p_kind = 'refund' and not public.is_trip_organizer(p_trip) then raise exception 'Only an organizer can pay money out of the pot' using errcode = '42501'; end if;
  if p_kind = 'chip_in' and p_member <> v_me and not public.is_trip_organizer(p_trip) then
    raise exception 'You can only record your own money going into the pot' using errcode = '42501';
  end if;
  v_id := public.save_expense(
    p_trip, null,
    case when p_kind = 'chip_in' then 'Chipped in to the group pot' else 'Paid back from the group pot' end,
    p_amount_cents, 'other', current_date, null, 'equal',
    jsonb_build_array(jsonb_build_object('member_id', case when p_kind = 'chip_in' then p_member else v_pot end, 'amount_cents', p_amount_cents)),
    jsonb_build_array(jsonb_build_object('member_id', case when p_kind = 'chip_in' then v_pot else p_member end, 'share_cents', p_amount_cents)),
    p_client_request_id);
  update public.expenses set pot_transfer = true where id = v_id;
  return v_id;
end $$;

-- Recurring expenses -------------------------------------------------------------
create table if not exists public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  description text not null check (char_length(description) between 1 and 200),
  amount_cents bigint not null check (amount_cents > 0),
  category text not null default 'other',
  notes text check (char_length(notes) <= 1000),
  split_type text not null check (split_type in ('equal','exact','percent')),
  payers jsonb not null,
  participants jsonb not null,
  every text not null check (every in ('week','month')),
  start_date date not null,                 -- the first expense; later ones count from here
  occurrences int not null default 1,       -- how many have been added so far (the first is added by the app)
  next_date date not null,
  active boolean not null default true,
  last_error text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists recurring_expenses_trip_idx on public.recurring_expenses(trip_id) where active;
alter table public.recurring_expenses enable row level security;
drop policy if exists recurring_expenses_select on public.recurring_expenses;
create policy recurring_expenses_select on public.recurring_expenses for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
revoke all on public.recurring_expenses from anon, authenticated;
grant select on public.recurring_expenses to authenticated;

create or replace function public._recurring_date(p_start date, p_every text, p_n int) returns date
language sql immutable as $$
  select (p_start + case when p_every = 'week' then make_interval(weeks => p_n) else make_interval(months => p_n) end)::date
$$;

-- Saves a repeat rule after the app has added the first expense on p_start_date.
create or replace function public.create_recurring_expense(
  p_trip uuid, p_description text, p_amount_cents bigint, p_category text, p_notes text, p_split_type text,
  p_payers jsonb, p_participants jsonb, p_every text, p_start_date date)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_id uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if p_every not in ('week','month') then raise exception 'Repeat every week or every month'; end if;
  if (select count(*) from public.recurring_expenses where trip_id = p_trip and active) >= 50 then
    raise exception 'A trip can have up to 50 repeating expenses';
  end if;
  insert into public.recurring_expenses(trip_id, description, amount_cents, category, notes, split_type, payers, participants, every, start_date, next_date, created_by)
  values (p_trip, btrim(p_description), p_amount_cents, coalesce(p_category, 'other'), nullif(btrim(coalesce(p_notes, '')), ''), p_split_type,
          p_payers, p_participants, p_every, p_start_date, public._recurring_date(p_start_date, p_every, 1), v_uid)
  returning id into v_id;
  perform public._log(p_trip, 'recurring.created', 'recurring_expense', v_id, json_build_object('description', btrim(p_description), 'every', p_every)::jsonb);
  return v_id;
end $$;

create or replace function public.stop_recurring_expense(p_rule uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); r public.recurring_expenses;
begin
  select * into r from public.recurring_expenses where id = p_rule;
  if not found or not public.is_trip_member(r.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if r.created_by <> v_uid and not public.is_trip_organizer(r.trip_id) then
    raise exception 'Only the person who set it up or an organizer can stop it' using errcode = '42501';
  end if;
  update public.recurring_expenses set active = false where id = p_rule;
end $$;

-- Adds every repeat that has come due. The app calls this when a trip is opened. Safe to call any number of
-- times, by anyone in the trip at once: each repeat has a fixed id, so it's never added twice.
create or replace function public.run_recurring_expenses(p_trip uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); r public.recurring_expenses; v_id uuid; v_added int := 0; v_guard int;
begin
  if not public.is_trip_member(p_trip) then return 0; end if;
  if (select status from public.trips where id = p_trip) <> 'active' then return 0; end if;
  for r in select * from public.recurring_expenses where trip_id = p_trip and active and next_date <= current_date for update skip locked loop
    v_guard := 0;
    while r.next_date <= current_date and v_guard < 24 loop
      begin
        v_id := public.save_expense(p_trip, null, r.description, r.amount_cents, r.category, r.next_date,
          coalesce(r.notes, 'Repeats every ' || r.every), r.split_type, r.payers, r.participants,
          md5(r.id::text || ':' || r.occurrences)::uuid);
        -- The expense belongs to whoever set up the repeat, so they can still edit it.
        update public.expenses set created_by = r.created_by where id = v_id;
        v_added := v_added + 1;
      exception when others then
        update public.recurring_expenses set active = false, last_error = sqlerrm where id = r.id;
        exit;
      end;
      r.occurrences := r.occurrences + 1;
      r.next_date := public._recurring_date(r.start_date, r.every, r.occurrences);
      update public.recurring_expenses set occurrences = r.occurrences, next_date = r.next_date where id = r.id;
      v_guard := v_guard + 1;
    end loop;
  end loop;
  return v_added;
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'recurring_expenses') then
    alter publication supabase_realtime add table public.recurring_expenses;
  end if;
end $$;

revoke execute on function public._guard_pot_member(), public._recurring_date(date, text, int) from public, anon, authenticated;
revoke execute on function public.create_group_pot(uuid), public.pot_transfer(uuid, uuid, bigint, text, uuid),
  public.create_recurring_expense(uuid, text, bigint, text, text, text, jsonb, jsonb, text, date),
  public.stop_recurring_expense(uuid), public.run_recurring_expenses(uuid) from public, anon;
grant execute on function public.create_group_pot(uuid), public.pot_transfer(uuid, uuid, bigint, text, uuid),
  public.create_recurring_expense(uuid, text, bigint, text, text, text, jsonb, jsonb, text, date),
  public.stop_recurring_expense(uuid), public.run_recurring_expenses(uuid) to authenticated;
