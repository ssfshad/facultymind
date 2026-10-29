
-- Recreate profiles_safe view with security_invoker so it respects RLS on underlying tables
CREATE OR REPLACE VIEW public.profiles_safe
WITH (security_invoker = true)
AS
SELECT
  p.id,
  p.user_id,
  p.full_name,
  p.avatar_url,
  p.telegram_chat_id,
  p.gmail_history_id,
  p.gmail_watch_expiry,
  p.created_at,
  p.updated_at,
  (ot.provider_token IS NOT NULL) AS has_gmail_token
FROM profiles p
LEFT JOIN oauth_tokens ot ON ot.user_id = p.user_id;
