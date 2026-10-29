import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

interface UserCredits {
  credits_remaining: number;
  free_tier_limit: number;
  total_purchased: number;
  total_used: number;
}

export function useCredits() {
  const { user } = useAuth();
  const [credits, setCredits] = useState<UserCredits | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchCredits = useCallback(async () => {
    if (!user) return;
    const { data } = await (supabase as any)
      .from("user_credits")
      .select("credits_remaining, free_tier_limit, total_purchased, total_used")
      .eq("user_id", user.id)
      .maybeSingle();
    setCredits(data || null);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    fetchCredits();
  }, [fetchCredits]);

  const redeemPromoCode = useCallback(
    async (code: string): Promise<{ success: boolean; message: string }> => {
      if (!user) return { success: false, message: "Not logged in" };

      try {
        const { data, error } = await (supabase as any).rpc("redeem_promo_code", {
          p_code: code,
          p_user_id: user.id,
        });

        if (error) return { success: false, message: "Failed to redeem code" };

        const result = typeof data === "string" ? JSON.parse(data) : data;

        if (result.success) {
          await fetchCredits();
        }

        return { success: result.success, message: result.message };
      } catch {
        return { success: false, message: "Failed to redeem code" };
      }
    },
    [user, fetchCredits]
  );

  return { credits, loading, refetch: fetchCredits, redeemPromoCode };
}
