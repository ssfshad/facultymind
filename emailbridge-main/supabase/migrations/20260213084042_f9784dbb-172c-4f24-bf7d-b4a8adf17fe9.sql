
-- Add digest scheduling preferences to profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS digest_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS digest_interval_hours integer NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS digest_hour_utc integer NOT NULL DEFAULT 9,
  ADD COLUMN IF NOT EXISTS last_digest_sent_at timestamptz DEFAULT NULL;

-- Drop and recreate the view with new columns
DROP VIEW IF EXISTS public.profiles_safe;

CREATE VIEW public.profiles_safe
WITH (security_invoker = true)
AS
SELECT
  p.id,
  p.user_id,
  p.full_name,
  p.avatar_url,
  p.gmail_history_id,
  p.gmail_watch_expiry,
  p.is_banned,
  p.telegram_chat_id,
  p.created_at,
  p.updated_at,
  p.digest_enabled,
  p.digest_interval_hours,
  p.digest_hour_utc,
  p.last_digest_sent_at,
  (EXISTS (
    SELECT 1 FROM public.oauth_tokens ot
    WHERE ot.user_id = p.user_id AND ot.provider_token IS NOT NULL
  )) AS has_gmail_token
FROM public.profiles p;
