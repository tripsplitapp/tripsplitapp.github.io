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
