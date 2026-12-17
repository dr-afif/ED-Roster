-- =============================================================================
-- Migration: CME (Continuous Medical Education) Sessions & Slides Schema
-- Table: public.cme_sessions
-- Description:
--   Stores the department CME presentation timetable and attached/linked
--   presentation slides stored in Google Drive (PRESENTATION SLIDES folder).
--   - All active approved staff can view the full CME timetable & preview slides.
--   - Presenters can edit their own session's title/notes and upload/link slides.
--   - Owner and ADMIN-PTPO can add, edit, sync, and delete all CME sessions.
-- =============================================================================

create table if not exists public.cme_sessions (
  id bigint generated always as identity primary key,
  presentation_date date not null,
  staff_id bigint null references public.staff_directory(id) on delete set null,
  presenter_name text not null,
  cme_title text not null default '',
  notes text not null default '',
  status text not null default 'scheduled',
  slide_source text null,
  slide_file_name text null,
  slide_mime_type text null,
  slide_size_bytes bigint null,
  slide_drive_file_id text null,
  slide_drive_parent_id text null,
  slide_url text null,
  slide_sha256 text null,
  slide_uploaded_at timestamptz null,
  source_system text not null default 'app',
  created_at timestamptz not null default now(),
  created_by uuid null default auth.uid() references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid null references auth.users(id) on delete set null,
  constraint cme_sessions_presenter_chk check (btrim(presenter_name) <> '' and char_length(presenter_name) <= 150),
  constraint cme_sessions_title_chk check (char_length(cme_title) <= 300),
  constraint cme_sessions_notes_chk check (char_length(notes) <= 1000),
  constraint cme_sessions_status_chk check (status in ('scheduled', 'completed', 'postponed', 'cancelled')),
  constraint cme_sessions_slide_source_chk check (slide_source is null or slide_source in ('upload', 'link')),
  constraint cme_sessions_slide_name_chk check (slide_file_name is null or char_length(slide_file_name) <= 255),
  constraint cme_sessions_slide_size_chk check (slide_size_bytes is null or slide_size_bytes >= 0),
  constraint cme_sessions_slide_url_chk check (slide_url is null or slide_url ~* '^https://'),
  constraint cme_sessions_source_system_chk check (source_system in ('app', 'google_sheet'))
);

comment on table public.cme_sessions is
  'Department Continuous Medical Education (CME) presentation timetable and slide metadata.';

create index if not exists cme_sessions_date_idx
  on public.cme_sessions (presentation_date asc, id asc);
create index if not exists cme_sessions_staff_id_idx
  on public.cme_sessions (staff_id);
create index if not exists cme_sessions_created_by_idx
  on public.cme_sessions (created_by);
create index if not exists cme_sessions_updated_by_idx
  on public.cme_sessions (updated_by);

drop trigger if exists trg_cme_sessions_updated_at on public.cme_sessions;
create trigger trg_cme_sessions_updated_at
  before update on public.cme_sessions
  for each row execute function private.trg_set_updated_at();

grant select, insert, update, delete on public.cme_sessions to authenticated;
grant all on public.cme_sessions to service_role;

alter table public.cme_sessions enable row level security;

drop policy if exists "cme_sessions_select" on public.cme_sessions;
create policy "cme_sessions_select"
  on public.cme_sessions
  for select
  to authenticated
  using (
    (select private.is_active_approved_user())
    or (select private.is_active_owner())
  );

drop policy if exists "cme_sessions_insert" on public.cme_sessions;
create policy "cme_sessions_insert"
  on public.cme_sessions
  for insert
  to authenticated
  with check (
    (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  );

drop policy if exists "cme_sessions_update" on public.cme_sessions;
create policy "cme_sessions_update"
  on public.cme_sessions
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

drop policy if exists "cme_sessions_delete" on public.cme_sessions;
create policy "cme_sessions_delete"
  on public.cme_sessions
  for delete
  to authenticated
  using (
    (select private.is_active_owner())
    or (select private.is_active_admin_ptpo())
  );
