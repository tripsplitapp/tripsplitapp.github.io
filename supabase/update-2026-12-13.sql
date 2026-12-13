-- TripSplit update (2026-12-13): visitor counts for the admin dashboard (Admin > Usage).
-- Run this once in Supabase > SQL Editor > New query. Safe to run more than once.
-- No IP addresses or third-party trackers: only a random id per browser and page counts per day.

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
