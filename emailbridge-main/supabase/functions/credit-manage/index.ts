import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Get user from JWT
    const token = authHeader?.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { action, amount, type, description } = await req.json();

    if (action === "add_credits") {
      // Only internal service calls (from other edge functions) are allowed to add credits
      // Check if the request uses the service role key (internal call)
      const authToken = authHeader?.replace("Bearer ", "") || "";
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
      if (authToken !== serviceRoleKey) {
        return new Response(JSON.stringify({ error: "Forbidden: admin only" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Validate amount
      const parsedAmount = Number(amount);
      if (!Number.isInteger(parsedAmount) || parsedAmount < 1 || parsedAmount > 1000) {
        return new Response(JSON.stringify({ error: "Invalid amount (1-1000)" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: current } = await supabaseAdmin
        .from("user_credits")
        .select("credits_remaining, total_purchased")
        .eq("user_id", user.id)
        .maybeSingle();

      if (!current) {
        return new Response(JSON.stringify({ error: "No credit record found" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await supabaseAdmin
        .from("user_credits")
        .update({
          credits_remaining: current.credits_remaining + parsedAmount,
          total_purchased: type === "purchase" ? current.total_purchased + parsedAmount : current.total_purchased,
        })
        .eq("user_id", user.id);

      await supabaseAdmin.from("credit_transactions").insert({
        user_id: user.id,
        amount: parsedAmount,
        type: type || "purchase",
        description: description || `Added ${parsedAmount} credits`,
      });

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "use_credit") {
      const { data: current } = await supabaseAdmin
        .from("user_credits")
        .select("credits_remaining, total_used")
        .eq("user_id", user.id)
        .maybeSingle();

      if (!current || current.credits_remaining <= 0) {
        return new Response(JSON.stringify({ error: "No credits remaining" }), {
          status: 402,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await supabaseAdmin
        .from("user_credits")
        .update({
          credits_remaining: current.credits_remaining - 1,
          total_used: current.total_used + 1,
        })
        .eq("user_id", user.id);

      await supabaseAdmin.from("credit_transactions").insert({
        user_id: user.id,
        amount: -1,
        type: "usage",
        description: description || "Email processed",
      });

      return new Response(JSON.stringify({ success: true, remaining: current.credits_remaining - 1 }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Invalid action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Credit manage error:", error);
    return new Response(JSON.stringify({ error: "An internal error occurred. Please try again." }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
