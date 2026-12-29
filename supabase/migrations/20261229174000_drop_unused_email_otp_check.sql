-- =============================================================================
-- Migration: Drop unused can_request_email_otp helper
-- (Switched temporary access to owner-issued temporary credentials)
-- =============================================================================

drop function if exists public.can_request_email_otp(text);
