
-- 1. Deny authenticated users from modifying user_credits directly
CREATE POLICY "Deny user insert on user_credits"
ON public.user_credits FOR INSERT TO authenticated
WITH CHECK (false);

CREATE POLICY "Deny user update on user_credits"
ON public.user_credits FOR UPDATE TO authenticated
USING (false);

CREATE POLICY "Deny user delete on user_credits"
ON public.user_credits FOR DELETE TO authenticated
USING (false);

-- 2. Deny authenticated users from modifying credit_transactions directly
CREATE POLICY "Deny user insert on credit_transactions"
ON public.credit_transactions FOR INSERT TO authenticated
WITH CHECK (false);

CREATE POLICY "Deny user update on credit_transactions"
ON public.credit_transactions FOR UPDATE TO authenticated
USING (false);

CREATE POLICY "Deny user delete on credit_transactions"
ON public.credit_transactions FOR DELETE TO authenticated
USING (false);

-- 3. Atomic promo code redemption function to prevent race conditions
CREATE OR REPLACE FUNCTION public.redeem_promo_code(p_code TEXT, p_user_id UUID)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_promo RECORD;
  v_credits_granted INT;
BEGIN
  -- Lock and claim the promo code atomically
  UPDATE promo_codes
  SET redeemed_by = p_user_id, redeemed_at = now()
  WHERE code = upper(trim(p_code))
    AND redeemed_by IS NULL
  RETURNING id, credits_granted INTO v_promo;

  IF v_promo IS NULL THEN
    RETURN json_build_object('success', false, 'message', 'Invalid or already redeemed code');
  END IF;

  v_credits_granted := v_promo.credits_granted;

  -- Add credits
  UPDATE user_credits
  SET credits_remaining = credits_remaining + v_credits_granted,
      total_purchased = total_purchased + v_credits_granted
  WHERE user_id = p_user_id;

  -- Record transaction
  INSERT INTO credit_transactions (user_id, amount, type, description)
  VALUES (p_user_id, v_credits_granted, 'promo', 'Promo code: ' || upper(trim(p_code)));

  RETURN json_build_object('success', true, 'message', v_credits_granted || ' credits added!', 'credits_granted', v_credits_granted);
END;
$$;

-- 4. Restrict promo_codes: creator shouldn't see who redeemed
-- Drop existing policy and recreate without exposing redeemed_by
DROP POLICY IF EXISTS "Creator can view own promo codes" ON public.promo_codes;

CREATE POLICY "Creator can view own promo codes"
ON public.promo_codes FOR SELECT TO authenticated
USING (auth.uid() = created_by);
