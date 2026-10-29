
-- Add RLS policies for oauth_tokens so users can only access their own tokens
CREATE POLICY "Users can view own tokens"
  ON public.oauth_tokens FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users can update own tokens"
  ON public.oauth_tokens FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own tokens"
  ON public.oauth_tokens FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own tokens"
  ON public.oauth_tokens FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);
