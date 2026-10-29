
DROP POLICY IF EXISTS "Users can view relevant promo codes" ON public.promo_codes;

CREATE POLICY "Users can view own promo codes"
  ON public.promo_codes FOR SELECT
  TO authenticated
  USING (
    auth.uid() = created_by
    OR auth.uid() = redeemed_by
  );
