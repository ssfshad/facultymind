import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const VERSION = "v1.0.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const SYSTEM_PROMPT = `You are an email triage assistant for a busy freelancer. Analyze each email and return a JSON response with exactly two fields:

1. "category": One of these values:
   - "URGENT" — Requires immediate action: client deadlines, payment issues, time-sensitive requests, important meetings
   - "IMPORTANT" — Needs attention soon: project updates, follow-ups, business opportunities, invoices
   - "FYI" — Good to know: newsletters they subscribed to, industry updates, non-urgent notifications
   - "NOISE" — Can be ignored: marketing spam, automated notifications, promotional offers, social media alerts

2. "summary": A concise 1-2 sentence summary of the email's key point and any required action.

Respond ONLY with valid JSON. No markdown, no explanation.`;

Deno.serve(async (req) => {
  console.log(`[${VERSION}] ai-categorize called, method: ${req.method}`);

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Validate service role key — this function is internal-only
  const authHeader = req.headers.get("Authorization") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  if (authHeader !== `Bearer ${serviceRoleKey}`) {
    return new Response(
      JSON.stringify({ error: "Unauthorized" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    const { emailId } = await req.json();

    if (!emailId) {
      return new Response(
        JSON.stringify({ error: "emailId is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Fetch the email
    const { data: email, error: fetchError } = await supabaseAdmin
      .from("emails")
      .select("id, from_email, from_name, subject, snippet, body")
      .eq("id", emailId)
      .maybeSingle();

    if (fetchError) throw fetchError;
    if (!email) {
      return new Response(
        JSON.stringify({ error: "Email not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Build the email context for AI (limit body to avoid token overflow)
    const bodyPreview = email.body ? email.body.slice(0, 2000) : "";
    const emailContext = [
      `From: ${email.from_name || ""} <${email.from_email}>`,
      `Subject: ${email.subject || "(no subject)"}`,
      `Preview: ${email.snippet || ""}`,
      bodyPreview ? `Body:\n${bodyPreview}` : "",
    ].filter(Boolean).join("\n");

    // Call Lovable AI Gateway
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) {
      throw new Error("LOVABLE_API_KEY is not configured");
    }

    console.log(`[${VERSION}] Categorizing email: ${email.subject}`);

    const aiResponse = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-3-flash-preview",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: emailContext },
        ],
        temperature: 0.1,
      }),
    });

    if (!aiResponse.ok) {
      const errText = await aiResponse.text();
      console.error(`[${VERSION}] AI gateway error ${aiResponse.status}: ${errText}`);

      if (aiResponse.status === 429) {
        return new Response(
          JSON.stringify({ error: "Rate limited, please try again later" }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (aiResponse.status === 402) {
        return new Response(
          JSON.stringify({ error: "AI credits exhausted" }),
          { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      throw new Error(`AI gateway error: ${aiResponse.status}`);
    }

    const aiData = await aiResponse.json();
    const content = aiData.choices?.[0]?.message?.content || "";

    console.log(`[${VERSION}] AI raw response: ${content}`);

    // Parse the AI response
    let category = "FYI";
    let summary = email.snippet || "";

    try {
      // Strip potential markdown code fences
      const cleaned = content.replace(/```json\n?|\n?```/g, "").trim();
      const parsed = JSON.parse(cleaned);
      if (parsed.category && ["URGENT", "IMPORTANT", "FYI", "NOISE"].includes(parsed.category)) {
        category = parsed.category;
      }
      if (parsed.summary) {
        summary = parsed.summary;
      }
    } catch (parseErr) {
      console.error(`[${VERSION}] Failed to parse AI response:`, parseErr);
      // Fallback: try to extract category from text
      if (content.includes("URGENT")) category = "URGENT";
      else if (content.includes("IMPORTANT")) category = "IMPORTANT";
      else if (content.includes("NOISE")) category = "NOISE";
    }

    // Update the email with AI results
    const { error: updateError } = await supabaseAdmin
      .from("emails")
      .update({
        ai_category: category,
        ai_summary: summary,
        ai_processed_at: new Date().toISOString(),
      })
      .eq("id", emailId);

    if (updateError) {
      console.error(`[${VERSION}] Failed to update email:`, updateError);
      throw updateError;
    }

    console.log(`[${VERSION}] Email categorized: ${category} - ${summary.slice(0, 50)}`);

    // Trigger Telegram notification for URGENT or IMPORTANT emails
    if (category === "URGENT" || category === "IMPORTANT") {
      triggerTelegramNotify(emailId, email).catch((err) =>
        console.error(`[${VERSION}] Telegram notify failed:`, err)
      );
    }

    return new Response(
      JSON.stringify({ success: true, category, summary }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error(`[${VERSION}] Error:`, error);
    return new Response(
      JSON.stringify({ error: "An internal error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

async function triggerTelegramNotify(emailId: string, email: { id: string }): Promise<void> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // Get the user_id from the email record
  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
  const { data: emailRecord } = await supabaseAdmin
    .from("emails")
    .select("user_id")
    .eq("id", emailId)
    .maybeSingle();

  if (!emailRecord?.user_id) {
    console.log("No user_id found for email, skipping Telegram notify");
    return;
  }

  const response = await fetch(`${supabaseUrl}/functions/v1/telegram-notify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    body: JSON.stringify({ emailId, userId: emailRecord.user_id }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Telegram notify failed: ${response.status} - ${errText}`);
  }

  console.log(`Telegram notification triggered for email ${emailId}`);
}
