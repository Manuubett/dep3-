// Edge Function: send-sms
// Body: { campaign_id }. Sends every queued/failed message of a campaign through Africa's Talking.
// The caller must be allowed to see the campaign (its creator, or a national administrator) -
// that is checked with the caller's own JWT, so row level security decides.
//
// Secrets:  supabase secrets set AT_USERNAME=... AT_API_KEY=... [AT_ENV=sandbox]
// Sender ID is read from system_settings.sms_sender_id (blank = provider default).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const BATCH = 100;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: "Please sign in again." }, 401);

  const { campaign_id } = await req.json().catch(() => ({}));
  if (!campaign_id) return json({ error: "campaign_id is required" }, 400);
  const { data: camp } = await asUser.from("sms_campaigns").select("id,message,status").eq("id", campaign_id).maybeSingle();
  if (!camp) return json({ error: "Campaign not found." }, 404);

  const user_ = Deno.env.get("AT_USERNAME"); const key = Deno.env.get("AT_API_KEY");
  if (!user_ || !key) return json({ error: "SMS is not configured. Set AT_USERNAME and AT_API_KEY." }, 500);
  const endpoint = Deno.env.get("AT_ENV") === "sandbox" ? "https://api.sandbox.africastalking.com/version1/messaging" : "https://api.africastalking.com/version1/messaging";

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: s } = await admin.from("system_settings").select("value").eq("key", "sms_sender_id").maybeSingle();
  const sender = typeof s?.value === "string" ? s.value.trim() : "";

  await admin.from("sms_campaigns").update({ status: "sending" }).eq("id", campaign_id);
  const { data: todo } = await admin.from("sms_messages").select("id,phone").eq("campaign_id", campaign_id).in("status", ["queued", "failed"]);
  let sent = 0; let failed = 0;

  for (let i = 0; i < (todo ?? []).length; i += BATCH) {
    const chunk = todo!.slice(i, i + BATCH);
    const form = new URLSearchParams({ username: user_, to: chunk.map((m) => m.phone).join(","), message: camp.message });
    if (sender) form.set("from", sender);
    let recipients: { number: string; statusCode: number; status: string; messageId: string }[] = [];
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { apiKey: key, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: form });
      const body = await res.json();
      recipients = body?.SMSMessageData?.Recipients ?? [];
      if (!res.ok && !recipients.length) throw new Error(body?.SMSMessageData?.Message ?? `Provider error ${res.status}`);
    } catch (e) {
      await admin.from("sms_messages").update({ status: "failed", error: String((e as Error).message).slice(0, 200) }).in("id", chunk.map((m) => m.id));
      failed += chunk.length; continue;
    }
    const byNumber = new Map(recipients.map((r) => [r.number, r]));
    for (const m of chunk) {
      const r = byNumber.get(m.phone);
      const ok = r && [100, 101, 102].includes(r.statusCode);
      await admin.from("sms_messages").update(ok
        ? { status: "sent", provider_message_id: r.messageId, sent_at: new Date().toISOString(), error: null }
        : { status: "failed", error: (r?.status ?? "Not accepted by provider").slice(0, 200) }).eq("id", m.id);
      if (ok) sent++; else failed++;
    }
  }
  await admin.from("sms_campaigns").update({ status: sent > 0 || !(todo ?? []).length ? "sent" : "failed", sent_at: new Date().toISOString() }).eq("id", campaign_id);
  return json({ ok: true, sent, failed });
});
