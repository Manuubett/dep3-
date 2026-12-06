// Shared by send-sms (send now) and send-scheduled (cron). Sends every queued/failed message of a campaign
// through Africa's Talking. People who opted out after the list was built are skipped.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const BATCH = 100;

export async function sendCampaign(admin: SupabaseClient, campaignId: string) {
  const user = Deno.env.get("AT_USERNAME"); const key = Deno.env.get("AT_API_KEY");
  if (!user || !key) throw new Error("SMS is not configured. Set AT_USERNAME and AT_API_KEY.");
  const endpoint = Deno.env.get("AT_ENV") === "sandbox" ? "https://api.sandbox.africastalking.com/version1/messaging" : "https://api.africastalking.com/version1/messaging";

  const { data: camp } = await admin.from("sms_campaigns").select("id,message").eq("id", campaignId).maybeSingle();
  if (!camp) throw new Error("Campaign not found");
  const { data: s } = await admin.from("system_settings").select("value").eq("key", "sms_sender_id").maybeSingle();
  const sender = typeof s?.value === "string" ? s.value.trim() : "";

  await admin.from("sms_campaigns").update({ status: "sending" }).eq("id", campaignId);
  const { data: all } = await admin.from("sms_messages").select("id,phone,contact_id").eq("campaign_id", campaignId).in("status", ["queued", "failed"]);

  // skip anyone who opted out since the list was built
  const ids = (all ?? []).map((m) => m.contact_id).filter(Boolean);
  const out = new Set<string>();
  if (ids.length) { const { data: o } = await admin.from("contacts").select("id").in("id", ids).eq("consent_status", "opted_out"); (o ?? []).forEach((r) => out.add(r.id)); }
  const skip = (all ?? []).filter((m) => m.contact_id && out.has(m.contact_id));
  if (skip.length) await admin.from("sms_messages").update({ status: "skipped", error: "Opted out before sending" }).in("id", skip.map((m) => m.id));
  const todo = (all ?? []).filter((m) => !(m.contact_id && out.has(m.contact_id)));

  let sent = 0; let failed = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const chunk = todo.slice(i, i + BATCH);
    const form = new URLSearchParams({ username: user, to: chunk.map((m) => m.phone).join(","), message: camp.message });
    if (sender) form.set("from", sender);
    let recipients: { number: string; statusCode: number; status: string; messageId: string }[] = [];
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { apiKey: key, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: form });
      const raw = await res.text();
      let body: any = null;
      try { body = JSON.parse(raw); } catch { /* provider sent plain text, e.g. an authentication error */ }
      if (!body) throw new Error(`SMS provider said: ${raw.slice(0, 150)}`);
      recipients = body?.SMSMessageData?.Recipients ?? [];
      if (!res.ok && !recipients.length) throw new Error(body?.SMSMessageData?.Message ?? `Provider error ${res.status}`);
    } catch (e) {
      await admin.from("sms_messages").update({ status: "failed", error: String((e as Error).message).slice(0, 200) }).in("id", chunk.map((m) => m.id));
      failed += chunk.length; continue;
    }
    const byNumber = new Map(recipients.map((r) => [r.number, r]));
    for (const m of chunk) {
      const r = byNumber.get(m.phone); const ok = r && [100, 101, 102].includes(r.statusCode);
      await admin.from("sms_messages").update(ok
        ? { status: "sent", provider_message_id: r.messageId, sent_at: new Date().toISOString(), error: null }
        : { status: "failed", error: (r?.status ?? "Not accepted by provider").slice(0, 200) }).eq("id", m.id);
      if (ok) sent++; else failed++;
    }
  }
  await admin.from("sms_campaigns").update({ status: sent > 0 || todo.length === 0 ? "sent" : "failed", sent_at: new Date().toISOString() }).eq("id", campaignId);
  return { sent, failed, skipped: skip.length };
}
