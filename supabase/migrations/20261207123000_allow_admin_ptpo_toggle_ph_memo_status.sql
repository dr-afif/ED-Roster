-- =============================================================================
-- Migration: Allow active ADMIN-PTPO users to toggle GHKA memo submission status
-- =============================================================================

create or replace function private.is_active_admin_ptpo()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.allowed_users au
    join public.staff_directory sd on sd.id = au.staff_id
    where au.auth_user_id = (select auth.uid())
      and au.status = 'active'
      and sd.active = true
      and (
        upper(coalesce(sd.staff_group, '')) like '%PTPO%'
        or upper(coalesce(sd.staff_code, '')) like 'PTPO%'
      )
  );
$$;

revoke all on function private.is_active_admin_ptpo() from public, anon, authenticated;
grant execute on function private.is_active_admin_ptpo() to authenticated, service_role;

create or replace function public.toggle_ph_memo_status(
  p_staff_id bigint,
  p_replacement_date date,
  p_holiday_date date default null,
  p_memo_month text default '',
  p_is_submitted boolean default true
)
returns public.ph_memo_submissions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.ph_memo_submissions;
  v_curr_staff_id bigint;
begin
  v_curr_staff_id := (select private.current_active_staff_id());

  if not (
    (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
    or v_curr_staff_id = p_staff_id
  ) then
    raise exception 'Unauthorized: Cannot toggle memo status for another staff member.'
      using errcode = '42501';
  end if;

  insert into public.ph_memo_submissions (
    staff_id,
    holiday_date,
    replacement_date,
    memo_month,
    is_submitted,
    submitted_at,
    updated_at
  )
  values (
    p_staff_id,
    p_holiday_date,
    p_replacement_date,
    coalesce(nullif(p_memo_month, ''), to_char(p_replacement_date, 'YYYY-MM')),
    p_is_submitted,
    case when p_is_submitted then now() else null end,
    now()
  )
  on conflict (staff_id, replacement_date) do update
  set is_submitted = excluded.is_submitted,
      holiday_date = coalesce(excluded.holiday_date, public.ph_memo_submissions.holiday_date),
      submitted_at = case when excluded.is_submitted then now() else null end,
      updated_at = now()
  returning * into v_res;

  return v_res;
end;
$$;

revoke all on function public.toggle_ph_memo_status(bigint, date, date, text, boolean) from public, anon, authenticated;
grant execute on function public.toggle_ph_memo_status(bigint, date, date, text, boolean) to authenticated, service_role;

alter policy "ph_memo_submissions_staff_insert"
  on public.ph_memo_submissions
  with check (
    staff_id = (select private.current_active_staff_id())
    or (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  );

alter policy "ph_memo_submissions_staff_update"
  on public.ph_memo_submissions
  using (
    staff_id = (select private.current_active_staff_id())
    or (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  )
  with check (
    staff_id = (select private.current_active_staff_id())
    or (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  );

alter policy "ph_memo_submissions_staff_delete"
  on public.ph_memo_submissions
  using (
    staff_id = (select private.current_active_staff_id())
    or (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  );
