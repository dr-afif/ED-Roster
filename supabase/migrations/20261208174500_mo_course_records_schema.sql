-- =============================================================================
-- Migration: MO Course Attendance Records Schema
-- Tables: public.mo_course_records
-- Functions: private.is_active_ep()
-- Description:
--   Stores editable course metadata (course_title, comments) keyed by
--   (staff_id, course_date) for COURSE shifts derived from the roster.
--   - MOs can view and edit only their own records.
--   - Owner and ADMIN-PTPO can view and edit all MOs' records.
--   - EPs can view all MOs' records (read-only).
-- =============================================================================

-- 1. Helper function to identify active Emergency Physicians (EP)
create or replace function private.is_active_ep()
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
        upper(coalesce(sd.staff_group, '')) like 'EP%'
        or upper(coalesce(sd.staff_group, '')) like '%PHYSICIAN%'
        or upper(coalesce(sd.staff_code, '')) like 'EP-%'
      )
  );
$$;

revoke all on function private.is_active_ep() from public, anon, authenticated;
grant execute on function private.is_active_ep() to authenticated, service_role;

-- 2. Course attendance metadata table
create table if not exists public.mo_course_records (
  id bigint generated always as identity primary key,
  staff_id bigint not null references public.staff_directory(id) on delete cascade,
  course_date date not null,
  course_title text not null default '',
  comments text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid null default auth.uid() references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid null references auth.users(id) on delete set null,
  constraint mo_course_records_staff_date_key unique (staff_id, course_date),
  constraint mo_course_records_title_len_chk check (char_length(course_title) <= 250),
  constraint mo_course_records_comments_len_chk check (char_length(comments) <= 1000)
);

comment on table public.mo_course_records is
  'Editable course titles and comments for MO COURSE roster dates.';

-- 3. Indexes (all foreign keys indexed)
create index if not exists mo_course_records_course_date_idx
  on public.mo_course_records (course_date desc);
create index if not exists mo_course_records_created_by_idx
  on public.mo_course_records (created_by);
create index if not exists mo_course_records_updated_by_idx
  on public.mo_course_records (updated_by);

-- 4. Updated-at trigger
drop trigger if exists trg_mo_course_records_updated_at on public.mo_course_records;
create trigger trg_mo_course_records_updated_at
  before update on public.mo_course_records
  for each row execute function private.trg_set_updated_at();

-- 5. Grants & Row Level Security
grant select, insert, update, delete on public.mo_course_records to authenticated;
grant all on public.mo_course_records to service_role;

alter table public.mo_course_records enable row level security;

drop policy if exists "mo_course_records_select" on public.mo_course_records;
create policy "mo_course_records_select"
  on public.mo_course_records
  for select
  to authenticated
  using (
    (
      (select private.is_active_approved_user())
      and staff_id = (select private.current_active_staff_id())
    )
    or (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
    or (select private.is_active_ep())
  );

drop policy if exists "mo_course_records_insert" on public.mo_course_records;
create policy "mo_course_records_insert"
  on public.mo_course_records
  for insert
  to authenticated
  with check (
    (
      (select private.is_active_approved_user())
      and staff_id = (select private.current_active_staff_id())
    )
    or (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  );

drop policy if exists "mo_course_records_update" on public.mo_course_records;
create policy "mo_course_records_update"
  on public.mo_course_records
  for update
  to authenticated
  using (
    (
      (select private.is_active_approved_user())
      and staff_id = (select private.current_active_staff_id())
    )
    or (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  )
  with check (
    (
      (select private.is_active_approved_user())
      and staff_id = (select private.current_active_staff_id())
    )
    or (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  );

drop policy if exists "mo_course_records_delete" on public.mo_course_records;
create policy "mo_course_records_delete"
  on public.mo_course_records
  for delete
  to authenticated
  using (
    (
      (select private.is_active_approved_user())
      and staff_id = (select private.current_active_staff_id())
    )
    or (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  );
