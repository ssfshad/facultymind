
-- Fix: Recreate profiles_safe view with security_invoker=on
-- This makes the view respect the calling user's RLS policies
DROP VIEW IF EXISTS public.profiles_safe;

-- First, replace the deny-all SELECT policy with a proper one
-- so security_invoker=on works (caller needs SELECT on base table)
DROP POLICY IF EXISTS "Deny direct profile reads" ON public.profiles;

CREATE POLICY "Users can view own profile"
ON public.profiles
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

-- Recreate view with security_invoker=on (inherits caller's RLS)
-- This means only the user's own row is visible, enforced by base table RLS
CREATE VIEW public.profiles_safe
WITH (security_invoker = on) AS
SELECT
  id,
  user_id,
  full_name,
  avatar_url,
  telegram_chat_id,
  gmail_history_id,
  gmail_watch_expiry,
  (provider_token IS NOT NULL) AS has_gmail_token,
  created_at,
  updated_at
FROM public.profiles;
