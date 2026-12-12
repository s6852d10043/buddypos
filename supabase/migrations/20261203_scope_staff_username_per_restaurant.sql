-- Scope staff_accounts username uniqueness per restaurant (case-insensitive)
-- Safe because both StaffLoginScreen and staff-line-otp authenticate using store_code (restaurant_id) + username.

ALTER TABLE public.staff_accounts
  DROP CONSTRAINT IF EXISTS idx_staff_accounts_unique_username;

DROP INDEX IF EXISTS public.idx_staff_accounts_unique_username;

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_accounts_unique_username
  ON public.staff_accounts (restaurant_id, lower(username));
