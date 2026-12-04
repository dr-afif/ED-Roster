-- =============================================================================
-- Migration: Allow EP_PASSIVE slot_type in public.roster_ep_assignments
-- =============================================================================

alter table public.roster_ep_assignments
  drop constraint if exists roster_ep_assignments_slot_type_check;

alter table public.roster_ep_assignments
  add constraint roster_ep_assignments_slot_type_check
  check (slot_type in ('EP_OFFICE_HOUR', 'EP_ONCALL', 'EP_PASSIVE'));
