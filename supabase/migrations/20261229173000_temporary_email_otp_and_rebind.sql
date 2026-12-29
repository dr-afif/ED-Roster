-- =============================================================================
-- Migration: Allowlisted Temporary Email OTP + Clean Email Rebind on Staff Edit
-- =============================================================================

-- 1. Pre-flight allowlist check for passwordless Email OTP sign-in.
--    Prevents unapproved emails from consuming Supabase Auth email quota.
create or replace function public.can_request_email_otp(p_email text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_normalized text;
begin
  if p_email is null then
    return false;
  end if;

  v_normalized := lower(btrim(p_email));
  if v_normalized = '' or position('@' in v_normalized) <= 1 then
    return false;
  end if;

  return exists (
    select 1
    from public.allowed_users au
    where au.email operator(extensions.=) v_normalized::extensions.citext
      and au.status in ('invited', 'active')
  );
end;
$$;

comment on function public.can_request_email_otp(text) is
  'Returns true only if the email exists in public.allowed_users with status invited or active.';

revoke all on function public.can_request_email_otp(text) from public;
grant execute on function public.can_request_email_otp(text) to anon, authenticated;

-- 2. Update admin_update_staff_member so changing a staff member''s email
--    cleanly unbinds the old auth_user_id and resets status to invited for
--    the new email while preserving all roster shifts, requests, and records.
create or replace function public.admin_update_staff_member(
  p_staff_id bigint,
  p_staff_code text,
  p_roster_name text,
  p_display_name text,
  p_staff_group text,
  p_phone text default null::text,
  p_registration_number text default null::text,
  p_email text default null::text,
  p_role text default null::text,
  p_active boolean default true,
  p_staff_number text default null::text,
  p_ic_number text default null::text
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_old_staff public.staff_directory%rowtype;
  v_normalized_email extensions.citext;
  v_allowed_row public.allowed_users%rowtype;
  v_existing_allowed_id bigint;
  v_email_changed boolean := false;
begin
  if not private.is_active_owner() then
    raise exception 'Unauthorized: Only an active owner may update staff members.'
      using errcode = '42501';
  end if;

  select * into v_old_staff from public.staff_directory where id = p_staff_id;
  if not found then
    raise exception 'Staff member % not found.', p_staff_id using errcode = 'P0002';
  end if;

  update public.staff_directory
  set staff_code = btrim(p_staff_code),
      roster_name = btrim(p_roster_name),
      display_name = btrim(p_display_name),
      staff_group = btrim(p_staff_group),
      active = p_active,
      updated_at = now(),
      updated_by = (select auth.uid())
  where id = p_staff_id;

  update public.staff_profiles
  set full_name = btrim(p_display_name),
      phone = nullif(btrim(p_phone), ''),
      registration_number = nullif(btrim(p_registration_number), ''),
      staff_number = nullif(btrim(p_staff_number), ''),
      ic_number = nullif(btrim(p_ic_number), ''),
      updated_at = now(),
      updated_by = (select auth.uid())
  where staff_id = p_staff_id;

  if p_email is not null and btrim(p_email) <> '' then
    v_normalized_email := lower(btrim(p_email))::extensions.citext;

    select *
      into v_allowed_row
    from public.allowed_users
    where staff_id = p_staff_id
      and status in ('invited', 'active', 'suspended')
    order by id desc
    limit 1;

    if found then
      v_email_changed := (v_allowed_row.email::text is distinct from v_normalized_email::text);

      if v_email_changed then
        if v_allowed_row.auth_user_id = (select auth.uid()) then
          raise exception 'Cannot change the email of your currently signed-in owner account.'
            using errcode = '42501';
        end if;

        if exists (
          select 1
          from public.allowed_users au
          where au.email operator(extensions.=) v_normalized_email
            and au.id <> v_allowed_row.id
        ) then
          raise exception 'Email address is already assigned to another allowlist record.'
            using errcode = '23505';
        end if;

        update public.allowed_users
        set email = v_normalized_email,
            role = coalesce(p_role, role),
            auth_user_id = null,
            status = case when status in ('active', 'invited') then 'invited' else status end,
            activated_at = case when status in ('active', 'invited') then null else activated_at end,
            invited_at = now(),
            invited_by = (select auth.uid()),
            updated_at = now(),
            updated_by = (select auth.uid())
        where id = v_allowed_row.id;

        update public.staff_profiles
        set email = v_normalized_email,
            auth_user_id = null,
            updated_at = now(),
            updated_by = (select auth.uid())
        where staff_id = p_staff_id;
      else
        update public.staff_profiles
        set email = v_normalized_email,
            updated_at = now(),
            updated_by = (select auth.uid())
        where staff_id = p_staff_id;

        update public.allowed_users
        set role = coalesce(p_role, role),
            updated_at = now(),
            updated_by = (select auth.uid())
        where id = v_allowed_row.id;
      end if;
    else
      update public.staff_profiles
      set email = v_normalized_email,
          updated_at = now(),
          updated_by = (select auth.uid())
      where staff_id = p_staff_id;

      select id
        into v_existing_allowed_id
      from public.allowed_users
      where email operator(extensions.=) v_normalized_email;

      if found then
        update public.allowed_users
        set staff_id = p_staff_id,
            role = coalesce(p_role, role),
            auth_user_id = null,
            status = case when status in ('active', 'invited') then 'invited' else status end,
            activated_at = case when status in ('active', 'invited') then null else activated_at end,
            updated_at = now(),
            updated_by = (select auth.uid())
        where id = v_existing_allowed_id;
      else
        insert into public.allowed_users (
          email,
          role,
          status,
          staff_id,
          invited_by,
          created_by,
          updated_by
        ) values (
          v_normalized_email,
          coalesce(p_role, 'staff'),
          'invited',
          p_staff_id,
          (select auth.uid()),
          (select auth.uid()),
          (select auth.uid())
        );
      end if;
    end if;
  elsif p_role is not null then
    update public.allowed_users
    set role = p_role,
        updated_at = now(),
        updated_by = (select auth.uid())
    where staff_id = p_staff_id
      and status in ('invited', 'active', 'suspended');
  end if;

  perform private.append_audit_event(
    p_actor_auth_user_id := (select auth.uid()),
    p_actor_staff_id := private.current_active_staff_id(),
    p_action := 'staff.updated',
    p_entity_type := 'staff_directory',
    p_entity_id := p_staff_id::text,
    p_operation_id := null,
    p_before_summary := jsonb_build_object(
      'roster_name', v_old_staff.roster_name,
      'staff_code', v_old_staff.staff_code,
      'staff_group', v_old_staff.staff_group,
      'active', v_old_staff.active
    ),
    p_after_summary := jsonb_build_object(
      'roster_name', btrim(p_roster_name),
      'staff_code', btrim(p_staff_code),
      'staff_group', btrim(p_staff_group),
      'active', p_active,
      'email_rebound', v_email_changed
    ),
    p_reason := 'Owner edited staff details'
  );

  return true;
end;
$$;
