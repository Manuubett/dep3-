// Edge Function: send-scheduled - run every minute by a Supabase Cron job.
// Sends campaigns whose scheduled time has arrived.
// Deploy:  supabase functions deploy send-scheduled --no-verify-jwt
// Secret:  supabase secrets set CRON_KEY=<long random string>
// Cron job (Dashboard > Integrations > Cron): every minute, invoke this function with HTTP header  x-cron-key: <CRON_KEY>
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendCampaign } from "../_shared/sender.ts";

Deno.serve(async (req) => {
  const key = Deno.env.get("CRON_KEY");
  if (!key || req.headers.get("x-cron-key") !== key) return new Response("Forbidden", { status: 403 });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // claim due campaigns (the status change stops two runs from sending the same one)
  const { data: due } = await admin.from("sms_campaigns").update({ status: "queued" })
    .eq("status", "scheduled").lte("scheduled_for", new Date().toISOString()).select("id").limit(20);
  const results = [];
  for (const c of due ?? []) {
    try { results.push({ id: c.id, ...(await sendCampaign(admin, c.id)) }); }
    catch (e) { await admin.from("sms_campaigns").update({ status: "failed" }).eq("id", c.id); results.push({ id: c.id, error: (e as Error).message }); }
  }
  return new Response(JSON.stringify({ ran: results.length, results }), { headers: { "Content-Type": "application/json" } });
});
