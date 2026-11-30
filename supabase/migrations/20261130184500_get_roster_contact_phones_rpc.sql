-- =============================================================================
-- Migration: Expose active staff contact phone numbers to approved users
-- for Roster PDF Export contact tables (without exposing full staff_profiles).
-- =============================================================================

create or replace function public.get_roster_contact_phones()
returns table (
  staff_id bigint,
  phone text
)
language sql
security definer
set search_path = ''
as $$
  select sp.staff_id, sp.phone
  from public.staff_profiles sp
  join public.staff_directory sd on sd.id = sp.staff_id
  where (select private.is_active_approved_user())
    and sd.active = true
    and sp.phone is not null
    and trim(sp.phone) <> '';
$$;

revoke all on function public.get_roster_contact_phones() from public, anon;
grant execute on function public.get_roster_contact_phones() to authenticated, service_role;
