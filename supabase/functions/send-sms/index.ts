// Edge Function: send-sms  - body { campaign_id }. Sends a campaign now.
// The caller must be able to see the campaign (its creator or a national administrator): row level security decides.
// Secrets: supabase secrets set AT_USERNAME=... AT_API_KEY=... [AT_ENV=sandbox]
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendCampaign } from "../_shared/sender.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: "Please sign in again." }, 401);

  const { campaign_id } = await req.json().catch(() => ({}));
  if (!campaign_id) return json({ error: "campaign_id is required" }, 400);
  const { data: camp } = await asUser.from("sms_campaigns").select("id,status").eq("id", campaign_id).maybeSingle();
  if (!camp) return json({ error: "Campaign not found." }, 404);
  if (camp.status === "scheduled") return json({ error: "This message is scheduled. It will be sent at its set time." }, 409);
  if (camp.status === "cancelled") return json({ error: "This message was cancelled." }, 409);
  try {
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    return json({ ok: true, ...(await sendCampaign(admin, campaign_id)) });
  } catch (e) { return json({ error: (e as Error).message }, 500); }
});
