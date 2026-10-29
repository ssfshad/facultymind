import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const VERSION = "v2.0.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(async (req) => {
  console.log(`[${VERSION}] gmail-watch called, method: ${req.method}`);

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { topicName } = await req.json();

    if (!topicName) {
      return new Response(
        JSON.stringify({ error: "topicName is required (e.g. projects/my-project/topics/gmail-notifications)" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Validate the auth token
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Verify the user
    const supabaseUser = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: userError } = await supabaseUser.auth.getUser();
    console.log(`[${VERSION}] getUser result: user=${user?.id}, error=${userError?.message}`);
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Invalid token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userId = user.id;

    // Get the user's Gmail token from oauth_tokens
    const { data: tokens, error: tokenError } = await supabaseAdmin
      .from("oauth_tokens")
      .select("provider_token, provider_refresh_token")
      .eq("user_id", userId)
      .maybeSingle();

    console.log(`[${VERSION}] Token lookup: found=${!!tokens}, hasToken=${!!tokens?.provider_token}, error=${tokenError?.message}`);
    if (tokenError) throw tokenError;
    if (!tokens?.provider_token) {
      return new Response(
        JSON.stringify({ error: "No Gmail token found. Please sign out and sign back in." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Get a valid access token, refreshing if needed
    let accessToken = tokens.provider_token;
    const validToken = await getValidToken(accessToken, tokens.provider_refresh_token, supabaseAdmin, userId);
    if (validToken) {
      accessToken = validToken;
    } else {
      return new Response(
        JSON.stringify({ error: "Gmail token expired. Please sign out and sign back in to reconnect." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Call Gmail watch API
    const watchResponse = await fetch(
      "https://gmail.googleapis.com/gmail/v1/users/me/watch",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          topicName,
          labelIds: ["INBOX"],
        }),
      }
    );

    if (!watchResponse.ok) {
      const errText = await watchResponse.text();
      console.error(`Gmail watch API error: ${watchResponse.status} - ${errText}`);
      return new Response(
        JSON.stringify({ error: `Gmail watch failed: ${errText}` }),
        { status: watchResponse.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const watchData = await watchResponse.json();
    console.log("Gmail watch established:", watchData);

    // Store the watch expiry and history ID
    const expiryDate = new Date(parseInt(watchData.expiration)).toISOString();
    await supabaseAdmin
      .from("profiles")
      .update({
        gmail_history_id: watchData.historyId,
        gmail_watch_expiry: expiryDate,
      })
      .eq("user_id", userId);

    return new Response(
      JSON.stringify({
        success: true,
        historyId: watchData.historyId,
        expiration: expiryDate,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Watch setup error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

async function getValidToken(
  currentToken: string, refreshToken: string | null, db: any, userId: string
): Promise<string | null> {
  // Test current token
  const testResp = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/profile",
    { headers: { Authorization: `Bearer ${currentToken}` } }
  );

  if (testResp.ok) return currentToken;

  // Try refresh
  if (!refreshToken) return null;

  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  if (!clientId || !clientSecret) return null;

  const refreshResp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });

  if (!refreshResp.ok) {
    console.error("Token refresh failed:", refreshResp.status);
    return null;
  }

  const data = await refreshResp.json();
  if (data.access_token) {
    await db
      .from("oauth_tokens")
      .update({ provider_token: data.access_token })
      .eq("user_id", userId);
    console.log(`[v2.0.0] Token refreshed for user ${userId}`);
    return data.access_token;
  }

  return null;
}
