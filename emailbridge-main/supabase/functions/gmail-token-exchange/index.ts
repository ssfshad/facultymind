import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const VERSION = "v1.0.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(async (req) => {
  console.log(`[${VERSION}] gmail-token-exchange called, method: ${req.method}`);

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { code, redirectUri } = await req.json();

    if (!code || !redirectUri) {
      return new Response(
        JSON.stringify({ error: "code and redirectUri are required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Verify the user's auth token
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUser = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: userError } = await supabaseUser.auth.getUser();
    if (userError || !user) {
      console.log(`[${VERSION}] Auth failed: ${userError?.message}`);
      return new Response(JSON.stringify({ error: "Invalid token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(`[${VERSION}] User verified: ${user.id}`);

    // Exchange the authorization code for tokens with Google
    const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
    const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");

    if (!clientId || !clientSecret) {
      console.error(`[${VERSION}] Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET`);
      return new Response(
        JSON.stringify({ error: "Server configuration error: missing Google credentials" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    const tokenData = await tokenResponse.json();
    console.log(`[${VERSION}] Google token exchange status: ${tokenResponse.status}`);

    if (!tokenResponse.ok || !tokenData.access_token) {
      console.error(`[${VERSION}] Token exchange failed:`, tokenData);
      return new Response(
        JSON.stringify({ error: tokenData.error_description || "Token exchange failed" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Store tokens in the oauth_tokens table (service-role only)
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { error: updateError } = await supabaseAdmin
      .from("oauth_tokens")
      .upsert({
        user_id: user.id,
        provider_token: tokenData.access_token,
        provider_refresh_token: tokenData.refresh_token || null,
      }, { onConflict: "user_id" });

    if (updateError) {
      console.error(`[${VERSION}] Failed to store tokens:`, updateError);
      return new Response(
        JSON.stringify({ error: "Failed to store tokens" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    console.log(`[${VERSION}] Tokens stored successfully for user ${user.id}`);

    // Auto-activate Gmail Watch so the user never has to do it manually
    try {
      const PUBSUB_TOPIC = "projects/emailbridge-mvp/topics/gmail-notifications";
      const watchResponse = await fetch(
        "https://gmail.googleapis.com/gmail/v1/users/me/watch",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenData.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            topicName: PUBSUB_TOPIC,
            labelIds: ["INBOX"],
          }),
        }
      );

      if (watchResponse.ok) {
        const watchData = await watchResponse.json();
        console.log(`[${VERSION}] Gmail watch auto-activated:`, watchData);
        const expiryDate = new Date(parseInt(watchData.expiration)).toISOString();
        await supabaseAdmin
          .from("profiles")
          .update({
            gmail_history_id: watchData.historyId,
            gmail_watch_expiry: expiryDate,
          })
          .eq("user_id", user.id);
      } else {
        const errText = await watchResponse.text();
        console.error(`[${VERSION}] Auto-watch failed (non-blocking): ${watchResponse.status} - ${errText}`);
      }
    } catch (watchErr) {
      console.error(`[${VERSION}] Auto-watch error (non-blocking):`, watchErr);
    }

    return new Response(
      JSON.stringify({ success: true }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error(`[${VERSION}] Error:`, error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
