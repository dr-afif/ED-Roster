-- =============================================================================
-- Migration: Add attendance_role (AJK / Participant) and course_scope (Internal / External)
-- to public.mo_course_records
-- =============================================================================

alter table public.mo_course_records
  add column if not exists attendance_role text null,
  add column if not exists course_scope text null;

alter table public.mo_course_records
  drop constraint if exists mo_course_records_role_chk,
  add constraint mo_course_records_role_chk
    check (attendance_role is null or attendance_role in ('ajk', 'participant'));

alter table public.mo_course_records
  drop constraint if exists mo_course_records_scope_chk,
  add constraint mo_course_records_scope_chk
    check (course_scope is null or course_scope in ('internal', 'external'));
