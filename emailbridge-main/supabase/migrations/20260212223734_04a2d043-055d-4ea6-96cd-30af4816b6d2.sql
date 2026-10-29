
-- 1. Create separate table for OAuth tokens (service-role only)
CREATE TABLE public.oauth_tokens (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE,
  provider_token TEXT,
  provider_refresh_token TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.oauth_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role full access to oauth_tokens"
ON public.oauth_tokens FOR ALL TO service_role
USING (true) WITH CHECK (true);

-- 2. Migrate existing token data
INSERT INTO public.oauth_tokens (user_id, provider_token, provider_refresh_token)
SELECT user_id, provider_token, provider_refresh_token
FROM public.profiles
WHERE provider_token IS NOT NULL OR provider_refresh_token IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

-- 3. Drop view that depends on token columns
DROP VIEW IF EXISTS public.profiles_safe;

-- 4. Remove token columns from profiles
ALTER TABLE public.profiles DROP COLUMN IF EXISTS provider_token;
ALTER TABLE public.profiles DROP COLUMN IF EXISTS provider_refresh_token;

-- 5. Recreate view without token columns
CREATE VIEW public.profiles_safe
WITH (security_invoker = on) AS
SELECT
  id, user_id, full_name, avatar_url, telegram_chat_id,
  gmail_history_id, gmail_watch_expiry, created_at, updated_at
FROM public.profiles;

-- 6. Add trigger
CREATE TRIGGER update_oauth_tokens_updated_at
BEFORE UPDATE ON public.oauth_tokens
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();
