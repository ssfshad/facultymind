
-- User credits table
CREATE TABLE public.user_credits (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE,
  credits_remaining INTEGER NOT NULL DEFAULT 50,
  free_tier_limit INTEGER NOT NULL DEFAULT 50,
  total_purchased INTEGER NOT NULL DEFAULT 0,
  total_used INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.user_credits ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own credits" ON public.user_credits FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Service role full access to user_credits" ON public.user_credits FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Credit transactions ledger
CREATE TABLE public.credit_transactions (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL,
  amount INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('free_grant', 'purchase', 'usage', 'promo')),
  description TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own transactions" ON public.credit_transactions FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Service role full access to credit_transactions" ON public.credit_transactions FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Promo codes table (admin creates, anyone redeems once)
CREATE TABLE public.promo_codes (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  credits_granted INTEGER NOT NULL DEFAULT 50,
  created_by UUID NOT NULL,
  redeemed_by UUID,
  redeemed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.promo_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Creator can view own promo codes" ON public.promo_codes FOR SELECT TO authenticated USING (auth.uid() = created_by);
CREATE POLICY "Authenticated users can redeem promo codes" ON public.promo_codes FOR UPDATE TO authenticated USING (redeemed_by IS NULL) WITH CHECK (auth.uid() = redeemed_by);
CREATE POLICY "Authenticated users can create promo codes" ON public.promo_codes FOR INSERT TO authenticated WITH CHECK (auth.uid() = created_by);
CREATE POLICY "Service role full access to promo_codes" ON public.promo_codes FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Auto-create credits row when a new user signs up (trigger on profiles insert)
CREATE OR REPLACE FUNCTION public.create_user_credits()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.user_credits (user_id, credits_remaining)
  VALUES (NEW.user_id, 50)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER on_profile_created_add_credits
AFTER INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.create_user_credits();

-- Update timestamp trigger for user_credits
CREATE TRIGGER update_user_credits_updated_at
BEFORE UPDATE ON public.user_credits
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();
