
-- Recreate profiles_safe view with has_gmail_token from oauth_tokens
DROP VIEW IF EXISTS public.profiles_safe;
CREATE VIEW public.profiles_safe
WITH (security_invoker = on) AS
SELECT
  p.id, p.user_id, p.full_name, p.avatar_url, p.telegram_chat_id,
  p.gmail_history_id, p.gmail_watch_expiry, p.created_at, p.updated_at,
  (ot.provider_token IS NOT NULL) AS has_gmail_token
FROM public.profiles p
LEFT JOIN public.oauth_tokens ot ON ot.user_id = p.user_id;
