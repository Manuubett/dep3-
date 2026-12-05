// Edge Function: sms-delivery  (Africa's Talking delivery report callback)
// Deploy WITHOUT JWT verification:  supabase functions deploy sms-delivery --no-verify-jwt
// Then set the callback URL in Africa's Talking (SMS > Delivery Reports) to:
//   https://<project-ref>.supabase.co/functions/v1/sms-delivery?key=<SMS_WEBHOOK_KEY>
// Secret:  supabase secrets set SMS_WEBHOOK_KEY=<long random string>
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async (req) => {
  const key = new URL(req.url).searchParams.get("key");
  if (!key || key !== Deno.env.get("SMS_WEBHOOK_KEY")) return new Response("Forbidden", { status: 403 });
  if (req.method !== "POST") return new Response("ok");

  const f = await req.formData().catch(() => null);
  const id = f?.get("id")?.toString(); const status = f?.get("status")?.toString() ?? "";
  if (!id) return new Response("ok");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  if (status === "Success") await admin.from("sms_messages").update({ status: "delivered", delivered_at: new Date().toISOString() }).eq("provider_message_id", id);
  else if (["Failed", "Rejected", "Expired", "Undelivered"].some((x) => status.includes(x)))
    await admin.from("sms_messages").update({ status: "failed", error: (f?.get("failureReason")?.toString() || status).slice(0, 200) }).eq("provider_message_id", id);
  return new Response("ok");
});
