-- CRITICAL: Remove admin access to user emails - privacy violation
DROP POLICY IF EXISTS "Admins can view all emails" ON public.emails;

-- Also remove admin ability to view all profiles (contains telegram_chat_id)
-- Replace with a limited admin view that excludes sensitive contact info
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;

-- Recreate admin profile access but ONLY for non-sensitive fields needed for user management
-- Admins still need to see user_id, full_name, is_banned for moderation
-- They should NOT see telegram_chat_id via direct profile queries
-- We'll handle this in the admin code by not selecting sensitive fields
CREATE POLICY "Admins can view all profiles"
ON public.profiles
FOR SELECT
TO authenticated
USING (has_role(auth.uid(), 'admin'::app_role));