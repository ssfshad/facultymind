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
    // Verify webhook secret token from query parameter
    const url = new URL(req.url);
    const token = url.searchParams.get("token");
    const expectedToken = Deno.env.get("GMAIL_WEBHOOK_SECRET");

    if (!expectedToken || token !== expectedToken) {
      console.error("Webhook auth failed: invalid or missing token");
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Pub/Sub sends a POST with a JSON body containing the message
    const body = await req.json();
    const message = body?.message;

    if (!message?.data) {
      return new Response(JSON.stringify({ error: "No message data" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Decode the Pub/Sub message (base64 encoded)
    const decoded = atob(message.data);
    const notification = JSON.parse(decoded);
    const { emailAddress, historyId } = notification;

    console.log(`Gmail notification for ${emailAddress}, historyId: ${historyId}`);

    if (!emailAddress || !historyId) {
      return new Response(JSON.stringify({ error: "Invalid notification" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Use service role to bypass RLS
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Find the user by email using paginated lookup (avoids fetching all users at once)
    let authUser: any = null;
    let page = 1;
    while (!authUser) {
      const { data: usersPage, error: userError } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 100 });
      if (userError) throw userError;
      authUser = usersPage.users.find((u: any) => u.email === emailAddress);
      if (authUser || usersPage.users.length < 100) break;
      page++;
    }

    if (!authUser) {
      console.log(`No user found for email: ${emailAddress}`);
      return new Response(JSON.stringify({ ok: true, skipped: "user not found" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Get user's Gmail tokens from oauth_tokens
    const { data: tokens, error: tokenError } = await supabaseAdmin
      .from("oauth_tokens")
      .select("provider_token, provider_refresh_token")
      .eq("user_id", authUser.id)
      .maybeSingle();

    // Get gmail_history_id from profiles
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("gmail_history_id")
      .eq("user_id", authUser.id)
      .maybeSingle();

    if (tokenError) throw tokenError;
    if (!tokens?.provider_token) {
      console.log(`No provider token for user: ${authUser.id}`);
      return new Response(JSON.stringify({ ok: true, skipped: "no token" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Fetch new messages using Gmail API history
    const startHistoryId = profile?.gmail_history_id || historyId;
    let accessToken = tokens.provider_token;

    // Try fetching history; if 401, refresh the token
    let historyResponse = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/history?startHistoryId=${startHistoryId}&historyTypes=messageAdded`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    if (historyResponse.status === 401 && tokens.provider_refresh_token) {
      // Token expired, try refreshing
      console.log("Access token expired, attempting refresh...");
      const refreshResult = await refreshAccessToken(tokens.provider_refresh_token);
      if (refreshResult.access_token) {
        accessToken = refreshResult.access_token;
        // Update the stored token in oauth_tokens
        await supabaseAdmin
          .from("oauth_tokens")
          .update({ provider_token: accessToken })
          .eq("user_id", authUser.id);

        historyResponse = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/history?startHistoryId=${startHistoryId}&historyTypes=messageAdded`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
      }
    }

    if (!historyResponse.ok) {
      const errText = await historyResponse.text();
      console.error(`Gmail history API error: ${historyResponse.status} - ${errText}`);
      return new Response(JSON.stringify({ ok: true, skipped: "history fetch failed" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const historyData = await historyResponse.json();
    const messageIds = new Set<string>();

    // Collect unique message IDs from history
    if (historyData.history) {
      for (const entry of historyData.history) {
        if (entry.messagesAdded) {
          for (const msg of entry.messagesAdded) {
            messageIds.add(msg.message.id);
          }
        }
      }
    }

    console.log(`Found ${messageIds.size} new messages`);

    // Fetch and store each new message
    for (const msgId of messageIds) {
      try {
        const msgResponse = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msgId}?format=full`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );

        if (!msgResponse.ok) {
          console.error(`Failed to fetch message ${msgId}: ${msgResponse.status}`);
          continue;
        }

        const msgData = await msgResponse.json();
        const headers = msgData.payload?.headers || [];

        const getHeader = (name: string) =>
          headers.find((h: { name: string; value: string }) =>
            h.name.toLowerCase() === name.toLowerCase()
          )?.value || "";

        const fromRaw = getHeader("From");
        const fromMatch = fromRaw.match(/^(.+?)\s*<(.+?)>$/);
        const fromName = fromMatch ? fromMatch[1].replace(/"/g, "").trim() : "";
        const fromEmail = fromMatch ? fromMatch[2] : fromRaw;

        // Extract body from payload
        const body = extractBody(msgData.payload);

        const emailRecord = {
          user_id: authUser.id,
          gmail_message_id: msgId,
          thread_id: msgData.threadId || null,
          from_email: fromEmail,
          from_name: fromName || null,
          subject: getHeader("Subject") || "(no subject)",
          snippet: msgData.snippet || null,
          body: body || null,
          labels: msgData.labelIds || [],
          is_read: !(msgData.labelIds || []).includes("UNREAD"),
          message_id_header: getHeader("Message-ID") || null,
          received_at: msgData.internalDate
            ? new Date(parseInt(msgData.internalDate)).toISOString()
            : new Date().toISOString(),
        };

        const { data: upsertedEmail, error: insertError } = await supabaseAdmin
          .from("emails")
          .upsert(emailRecord, { onConflict: "user_id,gmail_message_id" })
          .select("id")
          .maybeSingle();

        if (insertError) {
          console.error(`Failed to upsert email ${msgId}:`, insertError);
        } else if (upsertedEmail) {
          // Deduct 1 credit for processing this email
          await deductCredit(supabaseAdmin, authUser.id);

          // Trigger AI categorization in background (non-blocking)
          triggerAICategorization(upsertedEmail.id).catch((err) =>
            console.error(`AI categorization failed for ${msgId}:`, err)
          );
        }
      } catch (msgError) {
        console.error(`Error processing message ${msgId}:`, msgError);
      }
    }

    // Update the user's history ID
    await supabaseAdmin
      .from("profiles")
      .update({ gmail_history_id: historyId })
      .eq("user_id", authUser.id);

    return new Response(
      JSON.stringify({ ok: true, processed: messageIds.size }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    console.error("Webhook error:", error);
    // Always return 200 to Pub/Sub to avoid retries on app errors
    return new Response(
      JSON.stringify({ ok: true, error: "Processing error" }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});

function extractBody(payload: any): string {
  if (!payload) return "";

  // Check for direct body data
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  // Check parts recursively
  if (payload.parts) {
    // Prefer text/plain, fallback to text/html
    const textPart = payload.parts.find((p: any) => p.mimeType === "text/plain");
    if (textPart?.body?.data) {
      return decodeBase64Url(textPart.body.data);
    }

    const htmlPart = payload.parts.find((p: any) => p.mimeType === "text/html");
    if (htmlPart?.body?.data) {
      return decodeBase64Url(htmlPart.body.data);
    }

    // Check nested multipart
    for (const part of payload.parts) {
      const nested = extractBody(part);
      if (nested) return nested;
    }
  }

  return "";
}

function decodeBase64Url(data: string): string {
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/");
  try {
    return atob(base64);
  } catch {
    return "";
  }
}

async function refreshAccessToken(refreshToken: string): Promise<{ access_token?: string }> {
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");

  if (!clientId || !clientSecret) {
    console.log("Token refresh requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
    return {};
  }

  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error(`Token refresh failed: ${response.status} - ${errText}`);
      return {};
    }

    const data = await response.json();
    return { access_token: data.access_token };
  } catch (err) {
    console.error("Token refresh error:", err);
    return {};
  }
}

async function triggerAICategorization(emailId: string): Promise<void> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const response = await fetch(`${supabaseUrl}/functions/v1/ai-categorize`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    body: JSON.stringify({ emailId }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`AI categorize failed: ${response.status} - ${errText}`);
  }

  const result = await response.json();
  console.log(`AI categorized email ${emailId}: ${result.category}`);
}

async function deductCredit(supabaseAdmin: any, userId: string): Promise<void> {
  const { data: credits } = await supabaseAdmin
    .from("user_credits")
    .select("credits_remaining, total_used")
    .eq("user_id", userId)
    .maybeSingle();

  if (!credits || credits.credits_remaining <= 0) {
    console.log(`User ${userId} has no credits remaining, skipping deduction`);
    return;
  }

  await supabaseAdmin
    .from("user_credits")
    .update({
      credits_remaining: credits.credits_remaining - 1,
      total_used: credits.total_used + 1,
    })
    .eq("user_id", userId);

  await supabaseAdmin.from("credit_transactions").insert({
    user_id: userId,
    amount: -1,
    type: "usage",
    description: "Email processed",
  });
}
