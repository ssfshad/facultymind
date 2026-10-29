
-- Create a safe view that excludes sensitive token columns
CREATE VIEW public.profiles_safe
WITH (security_invoker = on) AS
  SELECT 
    id, user_id, full_name, avatar_url, 
    telegram_chat_id, gmail_watch_expiry, gmail_history_id,
    (provider_token IS NOT NULL) AS has_gmail_token,
    created_at, updated_at
  FROM public.profiles;

-- Drop the permissive SELECT policy on the base table
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;

-- Create a restrictive SELECT policy that denies direct reads
CREATE POLICY "Deny direct profile reads"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (false);
