-- =============================================================================
-- Migration: MO Course Attachments Schema
-- Table: public.mo_course_attachments
-- Description:
--   Stores uploaded Google Drive files and external Drive/document links
--   (letters, certificates, etc.) attached to MO course dates.
--   - MOs can view and manage only their own attachments.
--   - Owner and ADMIN-PTPO can view and manage all MOs' attachments.
--   - EPs can view/preview all MOs' attachments (read-only).
-- =============================================================================

create table if not exists public.mo_course_attachments (
  id bigint generated always as identity primary key,
  staff_id bigint not null references public.staff_directory(id) on delete cascade,
  course_date date not null,
  attachment_type text not null default 'certificate',
  source_type text not null default 'upload',
  file_name text not null,
  mime_type text null,
  size_bytes bigint null,
  drive_file_id text null,
  drive_parent_id text null,
  external_url text not null,
  sha256 text null,
  created_at timestamptz not null default now(),
  created_by uuid null default auth.uid() references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid null references auth.users(id) on delete set null,
  constraint mo_course_attachments_type_chk check (attachment_type in ('letter', 'certificate', 'other')),
  constraint mo_course_attachments_source_chk check (source_type in ('upload', 'link')),
  constraint mo_course_attachments_file_name_chk check (btrim(file_name) <> '' and char_length(file_name) <= 255),
  constraint mo_course_attachments_size_chk check (size_bytes is null or size_bytes >= 0),
  constraint mo_course_attachments_url_chk check (btrim(external_url) <> '' and external_url ~* '^https://')
);

comment on table public.mo_course_attachments is
  'Course attendance attachments (letters, certificates) stored in Google Drive or linked by URL.';

create index if not exists mo_course_attachments_staff_date_idx
  on public.mo_course_attachments (staff_id, course_date desc);
create index if not exists mo_course_attachments_course_date_idx
  on public.mo_course_attachments (course_date desc);
create index if not exists mo_course_attachments_created_by_idx
  on public.mo_course_attachments (created_by);
create index if not exists mo_course_attachments_updated_by_idx
  on public.mo_course_attachments (updated_by);

drop trigger if exists trg_mo_course_attachments_updated_at on public.mo_course_attachments;
create trigger trg_mo_course_attachments_updated_at
  before update on public.mo_course_attachments
  for each row execute function private.trg_set_updated_at();

grant select, insert, update, delete on public.mo_course_attachments to authenticated;
grant all on public.mo_course_attachments to service_role;

alter table public.mo_course_attachments enable row level security;

drop policy if exists "mo_course_attachments_select" on public.mo_course_attachments;
create policy "mo_course_attachments_select"
  on public.mo_course_attachments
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

drop policy if exists "mo_course_attachments_insert" on public.mo_course_attachments;
create policy "mo_course_attachments_insert"
  on public.mo_course_attachments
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

drop policy if exists "mo_course_attachments_update" on public.mo_course_attachments;
create policy "mo_course_attachments_update"
  on public.mo_course_attachments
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

drop policy if exists "mo_course_attachments_delete" on public.mo_course_attachments;
create policy "mo_course_attachments_delete"
  on public.mo_course_attachments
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
