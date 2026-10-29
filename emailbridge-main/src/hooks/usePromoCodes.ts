import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

interface PromoCode {
  id: string;
  code: string;
  credits_granted: number;
  redeemed_by: string | null;
  redeemed_at: string | null;
  created_at: string;
}

export function usePromoCodes() {
  const { user } = useAuth();
  const [codes, setCodes] = useState<PromoCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const fetchCodes = useCallback(async () => {
    if (!user) return;
    const { data } = await (supabase as any)
      .from("promo_codes")
      .select("*")
      .eq("created_by", user.id)
      .order("created_at", { ascending: false });
    setCodes(data || []);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    fetchCodes();
  }, [fetchCodes]);

  const generateCode = useCallback(
    async (creditsGranted: number = 50): Promise<string | null> => {
      if (!user) return null;
      setCreating(true);
      const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
      const code = `EB-${Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("")}`;
      const { error } = await (supabase as any)
        .from("promo_codes")
        .insert({ code, credits_granted: creditsGranted, created_by: user.id });
      setCreating(false);
      if (error) {
        console.error("Failed to create promo code:", error);
        return null;
      }
      await fetchCodes();
      return code;
    },
    [user, fetchCodes]
  );

  return { codes, loading, creating, generateCode, refetch: fetchCodes };
}
