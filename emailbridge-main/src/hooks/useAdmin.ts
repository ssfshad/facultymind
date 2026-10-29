import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export function useAdmin() {
  const { user } = useAuth();
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setIsAdmin(false);
      setLoading(false);
      return;
    }
    (supabase as any)
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("role", "admin")
      .maybeSingle()
      .then(({ data }: any) => {
        setIsAdmin(!!data);
        setLoading(false);
      });
  }, [user]);

  // Fetch all users (profiles + credits) for admin panel
  // NOTE: telegram_chat_id intentionally excluded for privacy
  const fetchAllUsers = useCallback(async () => {
    if (!user) return [];
    const { data: profiles } = await (supabase as any)
      .from("profiles")
      .select("user_id, full_name, avatar_url, is_banned, created_at");

    const { data: credits } = await (supabase as any)
      .from("user_credits")
      .select("user_id, credits_remaining, total_used, total_purchased");

    // Merge
    const creditMap = new Map((credits || []).map((c: any) => [c.user_id, c]));
    return (profiles || []).map((p: any) => ({
      ...p,
      credits: creditMap.get(p.user_id) || null,
    }));
  }, [user]);

  const fetchAllPromoCodes = useCallback(async () => {
    if (!user) return [];
    const { data } = await (supabase as any)
      .from("promo_codes")
      .select("*")
      .order("created_at", { ascending: false });
    return data || [];
  }, [user]);

  const banUser = useCallback(async (userId: string, ban: boolean) => {
    const { error } = await (supabase as any)
      .from("profiles")
      .update({ is_banned: ban })
      .eq("user_id", userId);
    return !error;
  }, []);

  const updateUserCredits = useCallback(async (userId: string, credits: number) => {
    const { error } = await (supabase as any)
      .from("user_credits")
      .update({ credits_remaining: credits })
      .eq("user_id", userId);
    return !error;
  }, []);

  const deleteUser = useCallback(async (userId: string) => {
    // Delete profile (cascading will handle related data via RLS)
    await (supabase as any).from("emails").delete().eq("user_id", userId);
    await (supabase as any).from("oauth_tokens").delete().eq("user_id", userId);
    await (supabase as any).from("user_credits").delete().eq("user_id", userId);
    const { error } = await (supabase as any).from("profiles").delete().eq("user_id", userId);
    return !error;
  }, []);

  return {
    isAdmin,
    loading,
    fetchAllUsers,
    fetchAllPromoCodes,
    banUser,
    updateUserCredits,
    deleteUser,
  };
}
