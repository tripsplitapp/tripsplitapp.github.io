-- TripSplit update (2026-12-15): Zelle as a way to get paid. Run once in Supabase > SQL Editor > New query. Safe to run more than once.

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
