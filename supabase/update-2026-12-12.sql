-- TripSplit update: places to stay, itinerary, packing list, polls, receipt photos, currency converter,
-- payment app links, budget tracker, shared photo album, trip map, trip notes, expense comments, usage counts,
-- receipt item splitting, plan costs, nudges and Zelle.
-- For a database that already ran setup.sql. Paste into Supabase > SQL Editor > New query and click Run.
-- Includes the earlier 2026-12-11 update, so this is the only file you need. Safe to run more than once.

-- ===== 20261210000007_stay_ideas.sql =====
-- Stay ideas: members share hotels/resorts with their trip and vote on them.
-- Prices are only what a member typed after checking a booking site, stored with who
-- entered it and when. TripSplit never fetches, invents or guarantees a price.

create table if not exists public.stay_ideas (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  added_by_member uuid not null references public.trip_members(id),
  name text not null check (char_length(name) between 1 and 200),
  kind text not null default 'hotel' check (kind in ('hotel','resort','motel','guest_house','hostel','apartment','other')),
  address text check (char_length(address) <= 300),
  lat double precision check (lat between -90 and 90),
  lon double precision check (lon between -180 and 180),
  website text check (website ~* '^https?://' and char_length(website) <= 500),
  booking_url text check (booking_url ~* '^https?://' and char_length(booking_url) <= 1000),
  osm_id text check (char_length(osm_id) <= 40),
  price_cents bigint check (price_cents > 0 and price_cents < 100000000),
  price_basis text check (price_basis in ('night','total')),
  price_source text check (char_length(price_source) <= 60),
  price_checked_at timestamptz,
  note text check (char_length(note) <= 500),
  status text not null default 'idea' check (status in ('idea','booked','removed')),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists stay_ideas_trip_idx on public.stay_ideas(trip_id);

create table if not exists public.stay_votes (
  stay_id uuid not null references public.stay_ideas(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.trip_members(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (stay_id, member_id)
);
create index if not exists stay_votes_trip_idx on public.stay_votes(trip_id);

alter table public.stay_ideas enable row level security;
alter table public.stay_votes enable row level security;
revoke all on public.stay_ideas, public.stay_votes from anon, authenticated;
grant select on public.stay_ideas, public.stay_votes to authenticated;

drop policy if exists stay_ideas_select on public.stay_ideas;
create policy stay_ideas_select on public.stay_ideas for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists stay_votes_select on public.stay_votes;
create policy stay_votes_select on public.stay_votes for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());

-- Share a place with a trip (or update the price/note on one you already shared).
create or replace function public.share_stay(
  p_trip uuid, p_name text, p_kind text, p_address text, p_lat double precision, p_lon double precision,
  p_website text, p_booking_url text, p_osm_id text,
  p_price_cents bigint, p_price_basis text, p_price_source text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_me uuid; v_id uuid; v_name text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);
  v_me := public.my_member_id(p_trip);
  if nullif(btrim(p_name), '') is null then raise exception 'Name is required'; end if;
  if p_price_cents is not null and (p_price_basis is null or p_price_basis not in ('night','total')) then
    raise exception 'Say whether the price is per night or for the whole stay';
  end if;
  if (select count(*) from public.stay_ideas where trip_id = p_trip and status <> 'removed') >= 100 then
    raise exception 'This trip already has 100 stay ideas';
  end if;

  select id into v_id from public.stay_ideas
   where trip_id = p_trip and status <> 'removed' and p_osm_id is not null and osm_id = p_osm_id;

  if v_id is not null then
    update public.stay_ideas set
      price_cents = coalesce(p_price_cents, price_cents),
      price_basis = case when p_price_cents is not null then p_price_basis else price_basis end,
      price_source = case when p_price_cents is not null then nullif(btrim(p_price_source), '') else price_source end,
      price_checked_at = case when p_price_cents is not null then now() else price_checked_at end,
      note = coalesce(nullif(btrim(p_note), ''), note),
      updated_at = now()
    where id = v_id;
    return v_id;
  end if;

  insert into public.stay_ideas(trip_id, added_by_member, name, kind, address, lat, lon, website, booking_url, osm_id,
                                price_cents, price_basis, price_source, price_checked_at, note, created_by)
  values (p_trip, v_me, btrim(p_name), coalesce(nullif(p_kind, ''), 'hotel'), nullif(btrim(p_address), ''), p_lat, p_lon,
          nullif(btrim(p_website), ''), nullif(btrim(p_booking_url), ''), nullif(btrim(p_osm_id), ''),
          p_price_cents, case when p_price_cents is not null then p_price_basis end,
          case when p_price_cents is not null then nullif(btrim(p_price_source), '') end,
          case when p_price_cents is not null then now() end,
          nullif(btrim(p_note), ''), v_uid)
  returning id into v_id;

  insert into public.stay_votes(stay_id, trip_id, member_id) values (v_id, p_trip, v_me) on conflict do nothing;

  select display_name into v_name from public.trip_members where id = v_me;
  perform public._notify_trip(p_trip, v_uid, 'stay_shared', 'New place to stay',
    v_name || ' shared ' || btrim(p_name) || ' with ' || v_trip.name, '/trips/' || p_trip || '/plan?section=stays');
  perform public._log(p_trip, 'stay.shared', 'stay_idea', v_id, json_build_object('name', btrim(p_name))::jsonb);
  return v_id;
end $$;

-- Toggle your vote on a stay idea. Returns true if you now like it.
create or replace function public.toggle_stay_vote(p_stay uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); s public.stay_ideas; v_me uuid;
begin
  select * into s from public.stay_ideas where id = p_stay and status <> 'removed';
  if not found or not public.is_trip_member(s.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(s.trip_id);
  v_me := public.my_member_id(s.trip_id);
  if exists (select 1 from public.stay_votes where stay_id = p_stay and member_id = v_me) then
    delete from public.stay_votes where stay_id = p_stay and member_id = v_me;
    return false;
  end if;
  insert into public.stay_votes(stay_id, trip_id, member_id) values (p_stay, s.trip_id, v_me);
  return true;
end $$;

-- Organizers mark a stay as booked (or back to an idea); the person who shared it or an organizer can remove it.
create or replace function public.set_stay_status(p_stay uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); s public.stay_ideas; v_me uuid;
begin
  select * into s from public.stay_ideas where id = p_stay;
  if not found or not public.is_trip_member(s.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(s.trip_id);
  v_me := public.my_member_id(s.trip_id);
  if p_status not in ('idea','booked','removed') then raise exception 'Unknown status'; end if;
  if p_status = 'removed' then
    if not (public.is_trip_organizer(s.trip_id) or s.added_by_member = v_me) then
      raise exception 'Only the person who shared it or an organizer can remove it' using errcode = '42501';
    end if;
  elsif not public.is_trip_organizer(s.trip_id) then
    raise exception 'Only organizers can mark a stay as booked' using errcode = '42501';
  end if;
  update public.stay_ideas set status = p_status, updated_at = now() where id = p_stay;
  perform public._log(s.trip_id, 'stay.' || p_status, 'stay_idea', p_stay, json_build_object('name', s.name)::jsonb);
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'stay_ideas') then
    alter publication supabase_realtime add table public.stay_ideas, public.stay_votes;
  end if;
end $$;

revoke execute on function
  public.share_stay(uuid, text, text, text, double precision, double precision, text, text, text, bigint, text, text, text),
  public.toggle_stay_vote(uuid), public.set_stay_status(uuid, text)
from public, anon;
grant execute on function
  public.share_stay(uuid, text, text, text, double precision, double precision, text, text, text, bigint, text, text, text),
  public.toggle_stay_vote(uuid), public.set_stay_status(uuid, text)
to authenticated;

-- ===== 20261211000008_trip_tools.sql =====
-- Trip tools: itinerary, shared packing list, polls, and receipt photos on expenses.
-- Safe to run more than once. Every write goes through a security-definer function that checks membership.

-- ===========================================================================
-- Itinerary
-- ===========================================================================
create table if not exists public.itinerary_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  day date not null,
  start_time time,
  title text not null check (char_length(title) between 1 and 200),
  location text check (char_length(location) <= 200),
  notes text check (char_length(notes) <= 1000),
  created_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists itinerary_items_trip_idx on public.itinerary_items(trip_id, day, start_time);

-- ===========================================================================
-- Packing list
-- ===========================================================================
create table if not exists public.packing_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 120),
  category text not null default 'other' check (category in ('clothes','toiletries','gear','documents','food','tech','other')),
  claimed_by_member uuid references public.trip_members(id) on delete set null,
  packed boolean not null default false,
  created_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists packing_items_trip_idx on public.packing_items(trip_id);

-- ===========================================================================
-- Polls
-- ===========================================================================
create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  question text not null check (char_length(question) between 1 and 200),
  allow_multiple boolean not null default false,
  status text not null default 'open' check (status in ('open','closed')),
  created_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists polls_trip_idx on public.polls(trip_id);

create table if not exists public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 120),
  sort_order int not null default 0
);
create index if not exists poll_options_trip_idx on public.poll_options(trip_id);

create table if not exists public.poll_votes (
  poll_id uuid not null references public.polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.trip_members(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (option_id, member_id)
);
create index if not exists poll_votes_trip_idx on public.poll_votes(trip_id);

-- ===========================================================================
-- Receipt photos (file lives in the private "receipts" storage bucket)
-- ===========================================================================
alter table public.expenses add column if not exists receipt_path text
  check (receipt_path is null or char_length(receipt_path) <= 300);

-- ===========================================================================
-- Row level security: members read their trip's rows; nobody writes directly.
-- ===========================================================================
alter table public.itinerary_items enable row level security;
alter table public.packing_items enable row level security;
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;
revoke all on public.itinerary_items, public.packing_items, public.polls, public.poll_options, public.poll_votes from anon, authenticated;
grant select on public.itinerary_items, public.packing_items, public.polls, public.poll_options, public.poll_votes to authenticated;

drop policy if exists itinerary_items_select on public.itinerary_items;
create policy itinerary_items_select on public.itinerary_items for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists packing_items_select on public.packing_items;
create policy packing_items_select on public.packing_items for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists polls_select on public.polls;
create policy polls_select on public.polls for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists poll_options_select on public.poll_options;
create policy poll_options_select on public.poll_options for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists poll_votes_select on public.poll_votes;
create policy poll_votes_select on public.poll_votes for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());

-- ===========================================================================
-- Itinerary functions
-- ===========================================================================
create or replace function public.save_itinerary_item(
  p_trip uuid, p_item uuid, p_day date, p_start_time time, p_title text, p_location text, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_me uuid; v_item public.itinerary_items; v_id uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);
  v_me := public.my_member_id(p_trip);
  if nullif(btrim(p_title), '') is null then raise exception 'Add a title'; end if;
  if p_day is null or p_day < v_trip.start_date - 1 or p_day > v_trip.end_date + 1 then
    raise exception 'Pick a day during the trip (% to %)', v_trip.start_date, v_trip.end_date;
  end if;
  if p_item is null then
    if (select count(*) from public.itinerary_items where trip_id = p_trip) >= 300 then raise exception 'This itinerary is full (300 items)'; end if;
    insert into public.itinerary_items(trip_id, day, start_time, title, location, notes, created_by_member)
    values (p_trip, p_day, p_start_time, btrim(p_title), nullif(btrim(p_location), ''), nullif(btrim(p_notes), ''), v_me)
    returning id into v_id;
    perform public._log(p_trip, 'itinerary.added', 'itinerary_item', v_id, json_build_object('title', btrim(p_title), 'day', p_day)::jsonb);
    return v_id;
  end if;
  select * into v_item from public.itinerary_items where id = p_item and trip_id = p_trip;
  if not found then raise exception 'That plan was not found'; end if;
  if v_item.created_by_member <> v_me and not public.is_trip_organizer(p_trip) then
    raise exception 'Only the person who added it or an organizer can edit it' using errcode = '42501';
  end if;
  update public.itinerary_items set day = p_day, start_time = p_start_time, title = btrim(p_title),
    location = nullif(btrim(p_location), ''), notes = nullif(btrim(p_notes), ''), updated_at = now()
  where id = p_item;
  return p_item;
end $$;

create or replace function public.delete_itinerary_item(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.itinerary_items;
begin
  select * into v_item from public.itinerary_items where id = p_item;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  if v_item.created_by_member <> public.my_member_id(v_item.trip_id) and not public.is_trip_organizer(v_item.trip_id) then
    raise exception 'Only the person who added it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.itinerary_items where id = p_item;
end $$;

-- ===========================================================================
-- Packing functions
-- ===========================================================================
create or replace function public.add_packing_item(p_trip uuid, p_label text, p_category text, p_claim boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_me uuid; v_id uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  v_me := public.my_member_id(p_trip);
  if nullif(btrim(p_label), '') is null then raise exception 'Add an item'; end if;
  if (select count(*) from public.packing_items where trip_id = p_trip) >= 300 then raise exception 'This packing list is full (300 items)'; end if;
  insert into public.packing_items(trip_id, label, category, claimed_by_member, created_by_member)
  values (p_trip, btrim(p_label), coalesce(nullif(p_category, ''), 'other'), case when p_claim then v_me end, v_me)
  returning id into v_id;
  return v_id;
end $$;

-- Claim an item for yourself, or let go of it. Organizers can also release someone else's claim.
create or replace function public.claim_packing_item(p_item uuid, p_claim boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.packing_items; v_me uuid;
begin
  select * into v_item from public.packing_items where id = p_item for update;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  v_me := public.my_member_id(v_item.trip_id);
  if p_claim then
    if v_item.claimed_by_member is not null and v_item.claimed_by_member <> v_me then
      raise exception 'Someone else is already bringing this';
    end if;
    update public.packing_items set claimed_by_member = v_me where id = p_item;
  else
    if v_item.claimed_by_member is distinct from v_me and not public.is_trip_organizer(v_item.trip_id) then
      raise exception 'Only the person bringing it or an organizer can change this' using errcode = '42501';
    end if;
    update public.packing_items set claimed_by_member = null, packed = false where id = p_item;
  end if;
end $$;

create or replace function public.set_packing_packed(p_item uuid, p_packed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.packing_items; v_me uuid;
begin
  select * into v_item from public.packing_items where id = p_item;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  v_me := public.my_member_id(v_item.trip_id);
  if v_item.claimed_by_member is null then
    -- Packing an unclaimed item means you're bringing it.
    update public.packing_items set claimed_by_member = v_me, packed = p_packed where id = p_item;
  elsif v_item.claimed_by_member = v_me or public.is_trip_organizer(v_item.trip_id) then
    update public.packing_items set packed = p_packed where id = p_item;
  else
    raise exception 'Only the person bringing it can tick it off' using errcode = '42501';
  end if;
end $$;

create or replace function public.delete_packing_item(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.packing_items;
begin
  select * into v_item from public.packing_items where id = p_item;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  if v_item.created_by_member <> public.my_member_id(v_item.trip_id) and not public.is_trip_organizer(v_item.trip_id) then
    raise exception 'Only the person who added it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.packing_items where id = p_item;
end $$;

-- ===========================================================================
-- Poll functions
-- ===========================================================================
create or replace function public.create_poll(p_trip uuid, p_question text, p_options text[], p_allow_multiple boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_me uuid; v_id uuid; v_opts text[]; v_name text; i int;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);
  v_me := public.my_member_id(p_trip);
  if nullif(btrim(p_question), '') is null then raise exception 'Add a question'; end if;
  select array_agg(o order by ord) into v_opts from (
    select distinct on (lower(btrim(o))) btrim(o) as o, ord
    from unnest(coalesce(p_options, '{}')) with ordinality as t(o, ord)
    where nullif(btrim(o), '') is not null
    order by lower(btrim(o)), ord
  ) x;
  if coalesce(array_length(v_opts, 1), 0) < 2 then raise exception 'Add at least two different choices'; end if;
  if array_length(v_opts, 1) > 12 then raise exception 'A poll can have up to 12 choices'; end if;
  if (select count(*) from public.polls where trip_id = p_trip) >= 100 then raise exception 'This trip already has 100 polls'; end if;
  insert into public.polls(trip_id, question, allow_multiple, created_by_member)
  values (p_trip, btrim(p_question), coalesce(p_allow_multiple, false), v_me) returning id into v_id;
  for i in 1 .. array_length(v_opts, 1) loop
    insert into public.poll_options(poll_id, trip_id, label, sort_order) values (v_id, p_trip, left(v_opts[i], 120), i);
  end loop;
  select display_name into v_name from public.trip_members where id = v_me;
  perform public._notify_trip(p_trip, v_uid, 'poll_created', 'New poll', v_name || ' asked: ' || btrim(p_question), '/trips/' || p_trip || '/plan?section=polls');
  perform public._log(p_trip, 'poll.created', 'poll', v_id, json_build_object('question', btrim(p_question))::jsonb);
  return v_id;
end $$;

-- Replace your votes on a poll with the given choices (an empty list clears your vote).
create or replace function public.vote_poll(p_poll uuid, p_option_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_poll public.polls; v_me uuid; v_n int;
begin
  select * into v_poll from public.polls where id = p_poll;
  if not found or not public.is_trip_member(v_poll.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_poll.trip_id);
  if v_poll.status <> 'open' then raise exception 'This poll is closed'; end if;
  v_me := public.my_member_id(v_poll.trip_id);
  select count(distinct o) into v_n from unnest(coalesce(p_option_ids, '{}')) o;
  if v_n > 1 and not v_poll.allow_multiple then raise exception 'Pick just one choice in this poll'; end if;
  if exists (select 1 from unnest(coalesce(p_option_ids, '{}')) o
             where not exists (select 1 from public.poll_options where id = o and poll_id = p_poll)) then
    raise exception 'That choice is not part of this poll';
  end if;
  delete from public.poll_votes where poll_id = p_poll and member_id = v_me;
  insert into public.poll_votes(poll_id, option_id, trip_id, member_id)
  select distinct p_poll, o, v_poll.trip_id, v_me from unnest(coalesce(p_option_ids, '{}')) o;
end $$;

create or replace function public.set_poll_status(p_poll uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_poll public.polls;
begin
  select * into v_poll from public.polls where id = p_poll;
  if not found or not public.is_trip_member(v_poll.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_poll.trip_id);
  if v_poll.created_by_member <> public.my_member_id(v_poll.trip_id) and not public.is_trip_organizer(v_poll.trip_id) then
    raise exception 'Only the person who made the poll or an organizer can change it' using errcode = '42501';
  end if;
  if p_status = 'deleted' then
    delete from public.polls where id = p_poll;
  elsif p_status in ('open','closed') then
    update public.polls set status = p_status where id = p_poll;
    if p_status = 'closed' then
      perform public._log(v_poll.trip_id, 'poll.closed', 'poll', p_poll, json_build_object('question', v_poll.question)::jsonb);
    end if;
  else
    raise exception 'Unknown status';
  end if;
end $$;

-- ===========================================================================
-- Receipt functions
-- ===========================================================================
-- Attach (or clear, with null) a receipt photo already uploaded to receipts/<trip>/<expense>/<file>.
create or replace function public.set_expense_receipt(p_expense uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_exp public.expenses;
begin
  select * into v_exp from public.expenses where id = p_expense and deleted_at is null;
  if not found or not public.is_trip_member(v_exp.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_exp.trip_id);
  if v_exp.created_by <> v_uid and not public.is_trip_organizer(v_exp.trip_id) then
    raise exception 'Only the person who added the expense or an organizer can change its receipt' using errcode = '42501';
  end if;
  if p_path is not null and (p_path not like v_exp.trip_id::text || '/' || v_exp.id::text || '/%' or p_path like '%..%') then
    raise exception 'Invalid receipt location';
  end if;
  update public.expenses set receipt_path = p_path where id = p_expense;
  perform public._log(v_exp.trip_id, case when p_path is null then 'receipt.removed' else 'receipt.added' end,
    'expense', p_expense, json_build_object('description', v_exp.description)::jsonb);
end $$;

-- Used by storage policies: may the current user touch receipt files for this trip?
create or replace function public.can_access_receipt_folder(p_folder text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_folder is null or p_folder !~ '^[0-9a-fA-F-]{36}$' then return false; end if;
  return public.is_trip_member(p_folder::uuid);
end $$;

-- ===========================================================================
-- Realtime + grants
-- ===========================================================================
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['itinerary_items','packing_items','polls','poll_options','poll_votes'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

revoke execute on function
  public.save_itinerary_item(uuid, uuid, date, time, text, text, text), public.delete_itinerary_item(uuid),
  public.add_packing_item(uuid, text, text, boolean), public.claim_packing_item(uuid, boolean),
  public.set_packing_packed(uuid, boolean), public.delete_packing_item(uuid),
  public.create_poll(uuid, text, text[], boolean), public.vote_poll(uuid, uuid[]), public.set_poll_status(uuid, text),
  public.set_expense_receipt(uuid, text), public.can_access_receipt_folder(text)
from public, anon;
grant execute on function
  public.save_itinerary_item(uuid, uuid, date, time, text, text, text), public.delete_itinerary_item(uuid),
  public.add_packing_item(uuid, text, text, boolean), public.claim_packing_item(uuid, boolean),
  public.set_packing_packed(uuid, boolean), public.delete_packing_item(uuid),
  public.create_poll(uuid, text, text[], boolean), public.vote_poll(uuid, uuid[]), public.set_poll_status(uuid, text),
  public.set_expense_receipt(uuid, text), public.can_access_receipt_folder(text)
to authenticated;

-- ===== 20261211000009_receipts_storage.sql =====
-- Private bucket for receipt photos. Files live at receipts/<trip id>/<expense id>/<file>.
-- Only members of that trip can upload, view or delete them; links are short-lived signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 8388608, array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;

drop policy if exists "receipts read trip members" on storage.objects;
create policy "receipts read trip members" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and public.can_access_receipt_folder((storage.foldername(name))[1]));

drop policy if exists "receipts upload trip members" on storage.objects;
create policy "receipts upload trip members" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and public.can_access_receipt_folder((storage.foldername(name))[1]));

drop policy if exists "receipts delete trip members" on storage.objects;
-- Delete: your own uploads, or files no longer attached to an expense (detaching has its own permission check).
create policy "receipts delete trip members" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and public.can_access_receipt_folder((storage.foldername(name))[1])
         and (owner = auth.uid() or not exists (select 1 from public.expenses e where e.receipt_path = storage.objects.name)));

-- ===== 20261212000010_money_photos_map.sql =====
-- Currency conversion on expenses, payment handles (Venmo / Cash App / PayPal), budgets,
-- shared photo album and trip map pins. Safe to run more than once.

-- ===========================================================================
-- Currency: an expense can be paid in another currency. amount_cents is always in the trip currency;
-- the original amount and the rate used are kept so everyone can see how it was converted.
-- ===========================================================================
alter table public.expenses add column if not exists original_currency text check (original_currency ~ '^[A-Z]{3}$');
alter table public.expenses add column if not exists original_amount_cents bigint check (original_amount_cents > 0);
alter table public.expenses add column if not exists fx_rate numeric(18,8) check (fx_rate > 0);
alter table public.expenses add column if not exists fx_source text check (char_length(fx_source) <= 80);

create or replace function public.set_expense_fx(
  p_expense uuid, p_original_currency text, p_original_amount_cents bigint, p_rate numeric, p_source text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_exp public.expenses; v_trip public.trips; v_expected bigint;
begin
  select * into v_exp from public.expenses where id = p_expense and deleted_at is null;
  if not found or not public.is_trip_member(v_exp.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(v_exp.trip_id);
  if v_exp.created_by <> v_uid and not public.is_trip_organizer(v_exp.trip_id) then
    raise exception 'Only the person who added the expense or an organizer can change it' using errcode = '42501';
  end if;
  if p_original_currency is null or upper(p_original_currency) = v_trip.currency then
    update public.expenses set original_currency = null, original_amount_cents = null, fx_rate = null, fx_source = null where id = p_expense;
    return;
  end if;
  if p_original_amount_cents is null or p_original_amount_cents <= 0 or p_rate is null or p_rate <= 0 then
    raise exception 'Enter the amount and exchange rate';
  end if;
  -- The trip-currency total must match amount x rate (within a cent per 100 units, for rounding).
  v_expected := round(p_original_amount_cents * p_rate);
  if abs(v_expected - v_exp.amount_cents) > greatest(1, v_exp.amount_cents / 10000) then
    raise exception 'The converted total does not match the amount and rate';
  end if;
  update public.expenses set original_currency = upper(p_original_currency), original_amount_cents = p_original_amount_cents,
    fx_rate = p_rate, fx_source = nullif(btrim(p_source), '')
  where id = p_expense;
end $$;

-- ===========================================================================
-- Payment handles, per trip member. Used to build "Pay with Venmo / Cash App / PayPal" links.
-- TripSplit never sees or confirms the money: the recipient still confirms receipt in the app.
-- ===========================================================================
alter table public.trip_members add column if not exists venmo text check (venmo ~ '^[A-Za-z0-9_-]{1,30}$');
alter table public.trip_members add column if not exists cashapp text check (cashapp ~ '^[A-Za-z][A-Za-z0-9_-]{0,19}$');
alter table public.trip_members add column if not exists paypal text check (paypal ~ '^[A-Za-z0-9]{1,30}$');

create or replace function public.set_payment_handles(p_trip uuid, p_venmo text, p_cashapp text, p_paypal text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_me uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_me := public.my_member_id(p_trip);
  update public.trip_members set
    venmo = nullif(regexp_replace(btrim(coalesce(p_venmo, '')), '^@', ''), ''),
    cashapp = nullif(regexp_replace(btrim(coalesce(p_cashapp, '')), '^\$', ''), ''),
    paypal = nullif(regexp_replace(btrim(coalesce(p_paypal, '')), '^(https?://)?(www\.)?paypal\.me/', '', 'i'), '')
  where id = v_me;
end $$;

-- ===========================================================================
-- Budgets: the trip total lives on trips.budget_cents; optional per-category limits here.
-- ===========================================================================
create table if not exists public.trip_category_budgets (
  trip_id uuid not null references public.trips(id) on delete cascade,
  category text not null check (char_length(category) <= 40),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents < 100000000000),
  primary key (trip_id, category)
);

create or replace function public.set_trip_budget(p_trip uuid, p_budget_cents bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_active_user();
  if not public.is_trip_organizer(p_trip) then raise exception 'Only organizers can change the budget' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if p_budget_cents is not null and (p_budget_cents <= 0 or p_budget_cents >= 100000000000) then raise exception 'Enter a budget above zero'; end if;
  update public.trips set budget_cents = p_budget_cents, updated_at = now() where id = p_trip;
  perform public._log(p_trip, 'budget.updated', 'trip', p_trip, json_build_object('budget_cents', p_budget_cents)::jsonb);
end $$;

create or replace function public.set_category_budget(p_trip uuid, p_category text, p_amount_cents bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_active_user();
  if not public.is_trip_organizer(p_trip) then raise exception 'Only organizers can change the budget' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if p_amount_cents is null or p_amount_cents = 0 then
    delete from public.trip_category_budgets where trip_id = p_trip and category = p_category;
  elsif p_amount_cents < 0 then raise exception 'Enter a budget above zero';
  else
    insert into public.trip_category_budgets(trip_id, category, amount_cents) values (p_trip, p_category, p_amount_cents)
    on conflict (trip_id, category) do update set amount_cents = excluded.amount_cents;
  end if;
end $$;

-- ===========================================================================
-- Shared photo album (files in the private "trip-photos" bucket at <trip>/<file>)
-- ===========================================================================
create table if not exists public.trip_photos (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  path text not null unique check (char_length(path) <= 300),
  caption text check (char_length(caption) <= 300),
  uploaded_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists trip_photos_trip_idx on public.trip_photos(trip_id, created_at desc);

create or replace function public.add_trip_photo(p_trip uuid, p_path text, p_caption text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_me uuid; v_id uuid; v_name text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if p_path is null or p_path not like p_trip::text || '/%' or p_path like '%..%' then raise exception 'Invalid photo location'; end if;
  if (select count(*) from public.trip_photos where trip_id = p_trip) >= 2000 then raise exception 'This album is full (2,000 photos)'; end if;
  v_me := public.my_member_id(p_trip);
  insert into public.trip_photos(trip_id, path, caption, uploaded_by_member)
  values (p_trip, p_path, nullif(btrim(p_caption), ''), v_me) returning id into v_id;
  -- One notification per person per hour at most, so a batch upload doesn't spam the group.
  if not exists (select 1 from public.trip_photos where trip_id = p_trip and uploaded_by_member = v_me
                 and id <> v_id and created_at > now() - interval '1 hour') then
    select display_name into v_name from public.trip_members where id = v_me;
    perform public._notify_trip(p_trip, v_uid, 'photos_added', 'New trip photos', v_name || ' added photos to the album', '/trips/' || p_trip || '/plan?section=photos');
  end if;
  return v_id;
end $$;

create or replace function public.delete_trip_photo(p_photo uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_photo public.trip_photos;
begin
  select * into v_photo from public.trip_photos where id = p_photo;
  if not found or not public.is_trip_member(v_photo.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if v_photo.uploaded_by_member <> public.my_member_id(v_photo.trip_id) and not public.is_trip_organizer(v_photo.trip_id) then
    raise exception 'Only the person who added it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.trip_photos where id = p_photo;
  return v_photo.path;  -- the client deletes the file itself
end $$;

-- Generic: may the current user touch files in this trip's folder?
create or replace function public.can_access_trip_folder(p_folder text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_folder is null or p_folder !~ '^[0-9a-fA-F-]{36}$' then return false; end if;
  return public.is_trip_member(p_folder::uuid);
end $$;

-- ===========================================================================
-- Trip map pins
-- ===========================================================================
create table if not exists public.trip_pins (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 120),
  kind text not null default 'activity' check (kind in ('stay','food','activity','transport','other')),
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  address text check (char_length(address) <= 300),
  note text check (char_length(note) <= 500),
  created_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists trip_pins_trip_idx on public.trip_pins(trip_id);

create or replace function public.add_trip_pin(p_trip uuid, p_label text, p_kind text, p_lat double precision, p_lon double precision, p_address text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_id uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if nullif(btrim(p_label), '') is null then raise exception 'Give the pin a name'; end if;
  if (select count(*) from public.trip_pins where trip_id = p_trip) >= 300 then raise exception 'This map is full (300 pins)'; end if;
  insert into public.trip_pins(trip_id, label, kind, lat, lon, address, note, created_by_member)
  values (p_trip, btrim(p_label), coalesce(nullif(p_kind, ''), 'activity'), p_lat, p_lon, nullif(btrim(p_address), ''), nullif(btrim(p_note), ''), public.my_member_id(p_trip))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.delete_trip_pin(p_pin uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_pin public.trip_pins;
begin
  select * into v_pin from public.trip_pins where id = p_pin;
  if not found or not public.is_trip_member(v_pin.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_pin.trip_id);
  if v_pin.created_by_member <> public.my_member_id(v_pin.trip_id) and not public.is_trip_organizer(v_pin.trip_id) then
    raise exception 'Only the person who added it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.trip_pins where id = p_pin;
end $$;

-- ===========================================================================
-- RLS, realtime, grants
-- ===========================================================================
alter table public.trip_category_budgets enable row level security;
alter table public.trip_photos enable row level security;
alter table public.trip_pins enable row level security;
revoke all on public.trip_category_budgets, public.trip_photos, public.trip_pins from anon, authenticated;
grant select on public.trip_category_budgets, public.trip_photos, public.trip_pins to authenticated;

drop policy if exists trip_category_budgets_select on public.trip_category_budgets;
create policy trip_category_budgets_select on public.trip_category_budgets for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists trip_photos_select on public.trip_photos;
create policy trip_photos_select on public.trip_photos for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists trip_pins_select on public.trip_pins;
create policy trip_pins_select on public.trip_pins for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['trip_category_budgets','trip_photos','trip_pins'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

revoke execute on function
  public.set_expense_fx(uuid, text, bigint, numeric, text), public.set_payment_handles(uuid, text, text, text),
  public.set_trip_budget(uuid, bigint), public.set_category_budget(uuid, text, bigint),
  public.add_trip_photo(uuid, text, text), public.delete_trip_photo(uuid), public.can_access_trip_folder(text),
  public.add_trip_pin(uuid, text, text, double precision, double precision, text, text), public.delete_trip_pin(uuid)
from public, anon;
grant execute on function
  public.set_expense_fx(uuid, text, bigint, numeric, text), public.set_payment_handles(uuid, text, text, text),
  public.set_trip_budget(uuid, bigint), public.set_category_budget(uuid, text, bigint),
  public.add_trip_photo(uuid, text, text), public.delete_trip_photo(uuid), public.can_access_trip_folder(text),
  public.add_trip_pin(uuid, text, text, double precision, double precision, text, text), public.delete_trip_pin(uuid)
to authenticated;

-- ===== 20261212000011_photos_storage.sql =====
-- Private bucket for the shared trip photo album. Files live at trip-photos/<trip id>/<file>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-photos', 'trip-photos', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif'])
on conflict (id) do nothing;

drop policy if exists "trip photos read members" on storage.objects;
create policy "trip photos read members" on storage.objects for select to authenticated
  using (bucket_id = 'trip-photos' and public.can_access_trip_folder((storage.foldername(name))[1]));

drop policy if exists "trip photos upload members" on storage.objects;
create policy "trip photos upload members" on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-photos' and public.can_access_trip_folder((storage.foldername(name))[1]));

drop policy if exists "trip photos delete members" on storage.objects;
-- Delete: your own uploads, or files no longer listed in the album (the row is removed first, with its own permission check).
create policy "trip photos delete members" on storage.objects for delete to authenticated
  using (bucket_id = 'trip-photos' and public.can_access_trip_folder((storage.foldername(name))[1])
         and (owner = auth.uid() or not exists (select 1 from public.trip_photos p where p.path = storage.objects.name)));

-- ===== 20261212000012_notes_comments.sql =====
-- Trip notes (shared info board: flight numbers, addresses, door codes, Wi-Fi) and comments on expenses.

create table if not exists public.trip_notes (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 4000),
  pinned boolean not null default false,
  created_by_member uuid not null references public.trip_members(id),
  updated_by_member uuid references public.trip_members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists trip_notes_trip_idx on public.trip_notes(trip_id);

create or replace function public.save_trip_note(p_trip uuid, p_note uuid, p_title text, p_body text, p_pinned boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_me uuid; v_id uuid; v_name text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if nullif(btrim(p_title), '') is null then raise exception 'Give the note a title'; end if;
  if char_length(coalesce(p_body, '')) > 4000 then raise exception 'Notes can be up to 4,000 characters'; end if;
  v_me := public.my_member_id(p_trip);
  if p_note is null then
    if (select count(*) from public.trip_notes where trip_id = p_trip) >= 200 then raise exception 'This trip has the maximum of 200 notes'; end if;
    insert into public.trip_notes(trip_id, title, body, pinned, created_by_member)
    values (p_trip, btrim(p_title), coalesce(p_body, ''), coalesce(p_pinned, false), v_me) returning id into v_id;
    select display_name into v_name from public.trip_members where id = v_me;
    perform public._log(p_trip, 'note.added', 'trip_note', v_id, jsonb_build_object('title', btrim(p_title)));
    perform public._notify_trip(p_trip, v_uid, 'note_added', 'New trip note', v_name || ' added: ' || btrim(p_title), '/trips/' || p_trip || '/plan?section=notes');
  else
    update public.trip_notes set title = btrim(p_title), body = coalesce(p_body, ''), pinned = coalesce(p_pinned, false),
      updated_by_member = v_me, updated_at = now()
    where id = p_note and trip_id = p_trip returning id into v_id;
    if v_id is null then raise exception 'Note not found'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.delete_trip_note(p_note uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_n public.trip_notes;
begin
  select * into v_n from public.trip_notes where id = p_note;
  if not found or not public.is_trip_member(v_n.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_n.trip_id);
  if v_n.created_by_member <> public.my_member_id(v_n.trip_id) and not public.is_trip_organizer(v_n.trip_id) then
    raise exception 'Only the person who wrote it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.trip_notes where id = p_note;
end $$;

create table if not exists public.expense_comments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  expense_id uuid not null references public.expenses(id) on delete cascade,
  member_id uuid not null references public.trip_members(id),
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists expense_comments_expense_idx on public.expense_comments(expense_id);
create index if not exists expense_comments_trip_idx on public.expense_comments(trip_id);

create or replace function public.add_expense_comment(p_expense uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_e public.expenses; v_me uuid; v_id uuid; v_name text; r record;
begin
  select * into v_e from public.expenses where id = p_expense and deleted_at is null;
  if not found or not public.is_trip_member(v_e.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_e.trip_id);
  if nullif(btrim(p_body), '') is null then raise exception 'Write a comment first'; end if;
  if char_length(btrim(p_body)) > 1000 then raise exception 'Comments can be up to 1,000 characters'; end if;
  if (select count(*) from public.expense_comments where expense_id = p_expense) >= 200 then raise exception 'This expense has too many comments'; end if;
  v_me := public.my_member_id(v_e.trip_id);
  insert into public.expense_comments(trip_id, expense_id, member_id, body) values (v_e.trip_id, p_expense, v_me, btrim(p_body)) returning id into v_id;
  select display_name into v_name from public.trip_members where id = v_me;
  -- Tell the people involved in this expense (payers, people in the split, whoever added it), not the whole trip.
  for r in
    select distinct m.user_id from public.trip_members m
    where m.trip_id = v_e.trip_id and m.status = 'active' and m.user_id is not null and m.user_id <> v_uid
      and (m.user_id = v_e.created_by
           or m.id in (select member_id from public.expense_payers where expense_id = p_expense)
           or m.id in (select member_id from public.expense_participants where expense_id = p_expense))
  loop
    insert into public.notifications(user_id, trip_id, type, title, body, link)
    values (r.user_id, v_e.trip_id, 'expense_comment', 'Comment on ' || v_e.description, v_name || ': ' || left(btrim(p_body), 140), '/trips/' || v_e.trip_id || '/expenses');
  end loop;
  return v_id;
end $$;

create or replace function public.delete_expense_comment(p_comment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_c public.expense_comments;
begin
  select * into v_c from public.expense_comments where id = p_comment;
  if not found or not public.is_trip_member(v_c.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if v_c.member_id <> public.my_member_id(v_c.trip_id) and not public.is_trip_organizer(v_c.trip_id) then
    raise exception 'Only the person who wrote it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.expense_comments where id = p_comment;
end $$;

alter table public.trip_notes enable row level security;
alter table public.expense_comments enable row level security;
revoke all on public.trip_notes, public.expense_comments from anon, authenticated;
grant select on public.trip_notes, public.expense_comments to authenticated;
drop policy if exists trip_notes_select on public.trip_notes;
create policy trip_notes_select on public.trip_notes for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists expense_comments_select on public.expense_comments;
create policy expense_comments_select on public.expense_comments for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['trip_notes','expense_comments'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

revoke execute on function
  public.save_trip_note(uuid, uuid, text, text, boolean), public.delete_trip_note(uuid),
  public.add_expense_comment(uuid, text), public.delete_expense_comment(uuid)
from public, anon;
grant execute on function
  public.save_trip_note(uuid, uuid, text, text, boolean), public.delete_trip_note(uuid),
  public.add_expense_comment(uuid, text), public.delete_expense_comment(uuid)
to authenticated;

-- ===== 20261213000013_site_usage.sql =====
-- Privacy-friendly usage counts for the admin dashboard.
-- No IP addresses, no browser fingerprints, no third-party trackers. Each browser keeps a random
-- visitor id in localStorage; we store only (day, visitor id) and (day, page) counters.
-- Browsers that send "Do Not Track" are not counted.

create table if not exists public.site_visitors (
  day date not null,
  visitor_id uuid not null,
  views int not null default 1,
  signed_in boolean not null default false,
  primary key (day, visitor_id)
);

create table if not exists public.site_page_views (
  day date not null,
  path text not null check (char_length(path) <= 80),
  views int not null default 1,
  primary key (day, path)
);

alter table public.site_visitors enable row level security;
alter table public.site_page_views enable row level security;
revoke all on public.site_visitors, public.site_page_views from anon, authenticated;
-- No select policies: only the admin RPC below reads these tables.

create or replace function public.log_visit(p_visitor uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
declare v_path text; v_day date := (now() at time zone 'utc')::date;
begin
  if p_visitor is null then return; end if;
  -- Collapse ids so trip pages count as one page and no trip id is stored.
  v_path := regexp_replace(coalesce(p_path, '/'), '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', ':id', 'gi');
  v_path := regexp_replace(v_path, '^/join/[A-Za-z]{4}$', '/join/:code');
  v_path := left(split_part(split_part(v_path, '?', 1), '#', 1), 80);
  if v_path !~ '^/[A-Za-z0-9/:_-]*$' then v_path := '/other'; end if;

  insert into public.site_visitors(day, visitor_id, signed_in) values (v_day, p_visitor, auth.uid() is not null)
  on conflict (day, visitor_id) do update
    set views = least(public.site_visitors.views + 1, 10000),
        signed_in = public.site_visitors.signed_in or excluded.signed_in;

  -- A single visitor can't inflate page counts much: cap each visitor at 500 counted views a day.
  if (select views from public.site_visitors where day = v_day and visitor_id = p_visitor) <= 500 then
    insert into public.site_page_views(day, path) values (v_day, v_path)
    on conflict (day, path) do update set views = public.site_page_views.views + 1;
  end if;
end $$;

create or replace function public.admin_usage(p_days int default 30) returns json
language plpgsql stable security definer set search_path = public as $$
declare v_days int := least(greatest(coalesce(p_days, 30), 7), 365); v_today date := (now() at time zone 'utc')::date;
begin
  perform public._assert_admin();
  return json_build_object(
    'days', v_days,
    'visitors_today', (select count(*) from public.site_visitors where day = v_today),
    'visitors_7d', (select count(distinct visitor_id) from public.site_visitors where day > v_today - 7),
    'visitors_30d', (select count(distinct visitor_id) from public.site_visitors where day > v_today - 30),
    'visitors_all_time', (select count(distinct visitor_id) from public.site_visitors),
    'page_views_today', (select coalesce(sum(views), 0) from public.site_page_views where day = v_today),
    'page_views_30d', (select coalesce(sum(views), 0) from public.site_page_views where day > v_today - 30),
    'first_counted_day', (select min(day) from public.site_visitors),
    'signups_7d', (select count(*) from public.profiles where not is_anonymous and created_at > now() - interval '7 days'),
    'new_people_7d', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'trips_7d', (select count(*) from public.trips where created_at > now() - interval '7 days'),
    'expenses_7d', (select count(*) from public.expenses where deleted_at is null and created_at > now() - interval '7 days'),
    'daily', (select json_agg(json_build_object(
        'day', d::date,
        'visitors', (select count(*) from public.site_visitors v where v.day = d::date),
        'page_views', (select coalesce(sum(views), 0) from public.site_page_views p where p.day = d::date),
        'new_people', (select count(*) from public.profiles pr where (pr.created_at at time zone 'utc')::date = d::date),
        'trips', (select count(*) from public.trips t where (t.created_at at time zone 'utc')::date = d::date)
      ) order by d)
      from generate_series(v_today - (v_days - 1), v_today, interval '1 day') d),
    'top_pages', coalesce((select json_agg(x) from (
        select path, sum(views) as views from public.site_page_views where day > v_today - v_days
        group by path order by sum(views) desc limit 12) x), '[]'::json)
  );
end $$;

revoke execute on function public.log_visit(uuid, text), public.admin_usage(int) from public;
grant execute on function public.log_visit(uuid, text) to anon, authenticated;
revoke execute on function public.admin_usage(int) from anon;
grant execute on function public.admin_usage(int) to authenticated;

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

-- ===== 20261215000016_zelle.sql =====
-- Zelle as a way to get paid. Zelle has no web link that opens a payment, so the app shows the
-- person's Zelle email or phone with a copy button; you send it from your own bank's app.
-- TripSplit never moves money: the person paid still confirms receipt in the app.
alter table public.trip_members add column if not exists zelle text
  check (zelle is null or (char_length(zelle) <= 100 and (zelle ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or zelle ~ '^\+?1?[0-9]{10}$')));

create or replace function public.set_zelle(p_trip uuid, p_zelle text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_val text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_val := btrim(coalesce(p_zelle, ''));
  if v_val !~ '@' then v_val := regexp_replace(v_val, '[\s().-]', '', 'g'); else v_val := lower(v_val); end if;
  if v_val <> '' and not (v_val ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_val ~ '^\+?1?[0-9]{10}$') then
    raise exception 'Enter the email or US phone number you use for Zelle';
  end if;
  update public.trip_members set zelle = nullif(v_val, '') where id = public.my_member_id(p_trip);
end $$;

revoke execute on function public.set_zelle(uuid, text) from public, anon;
grant execute on function public.set_zelle(uuid, text) to authenticated;

-- ===== 20261217000017_pot_recurring.sql =====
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
