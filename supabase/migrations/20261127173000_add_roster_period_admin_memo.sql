-- =============================================================================
-- Migration: Add admin_memo column to roster_periods for monthly admin notes
-- =============================================================================

alter table public.roster_periods
  add column if not exists admin_memo text;

comment on column public.roster_periods.admin_memo is
  'Owner-only monthly planning memo / scratchpad for this roster period.';
