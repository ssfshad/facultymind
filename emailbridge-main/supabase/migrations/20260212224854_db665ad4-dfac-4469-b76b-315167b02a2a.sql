
-- Drop the old restrictive policy
DROP POLICY IF EXISTS "Creator can view own promo codes" ON public.promo_codes;

-- Add policy: creators see their own codes, redeemers see theirs, and anyone authenticated can see unredeemed codes
CREATE POLICY "Users can view relevant promo codes"
  ON public.promo_codes FOR SELECT
  TO authenticated
  USING (
    auth.uid() = created_by
    OR auth.uid() = redeemed_by
    OR redeemed_by IS NULL
  );
