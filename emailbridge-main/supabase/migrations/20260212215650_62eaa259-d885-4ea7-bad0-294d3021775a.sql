
-- Fix the view: use security_invoker=off with a WHERE clause for row filtering
-- This allows the view to read the base table while hiding sensitive columns
DROP VIEW IF EXISTS public.profiles_safe;

CREATE VIEW public.profiles_safe
WITH (security_invoker = off) AS
  SELECT 
    id, user_id, full_name, avatar_url, 
    telegram_chat_id, gmail_watch_expiry, gmail_history_id,
    (provider_token IS NOT NULL) AS has_gmail_token,
    created_at, updated_at
  FROM public.profiles
  WHERE user_id = auth.uid();
