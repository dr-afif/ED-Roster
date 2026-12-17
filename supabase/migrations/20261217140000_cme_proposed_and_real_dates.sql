-- =============================================================================
-- Migration: CME Proposed Date/Month, Real Presented Date & Carry-Forward
-- Table: public.cme_sessions
-- Description:
--   - presentation_date becomes nullable (Proposed Date; may be month-only/TBD).
--   - schedule_year tracks the scheduled/origin year (for carry-forward).
--   - proposed_month (1..12) tracks month-only or proposed month.
--   - real_date tracks the actual date the CME was presented ("Real Date").
-- =============================================================================

alter table public.cme_sessions
  alter column presentation_date drop not null,
  add column if not exists schedule_year integer not null
    default (extract(year from (now() at time zone 'Asia/Kuala_Lumpur'))::integer),
  add column if not exists proposed_month smallint null,
  add column if not exists real_date date null;

update public.cme_sessions
set
  schedule_year = extract(year from presentation_date)::integer,
  proposed_month = extract(month from presentation_date)::smallint
where presentation_date is not null;

alter table public.cme_sessions
  drop constraint if exists cme_sessions_schedule_year_chk,
  add constraint cme_sessions_schedule_year_chk
    check (schedule_year between 2020 and 2050),
  drop constraint if exists cme_sessions_proposed_month_chk,
  add constraint cme_sessions_proposed_month_chk
    check (proposed_month is null or (proposed_month between 1 and 12));

create index if not exists cme_sessions_schedule_year_idx
  on public.cme_sessions (
    schedule_year asc,
    proposed_month asc nulls last,
    presentation_date asc nulls last,
    id asc
  );

create index if not exists cme_sessions_real_date_idx
  on public.cme_sessions (real_date asc)
  where real_date is not null;

create index if not exists cme_sessions_pending_carry_idx
  on public.cme_sessions (schedule_year asc)
  where real_date is null and status in ('scheduled', 'postponed');
