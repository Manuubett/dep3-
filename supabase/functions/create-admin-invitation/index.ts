// Edge Function: create-admin-invitation
// The browser sends { email, role, unit_id }. This function verifies the caller's JWT, calls the
// service-role-only SQL function create_admin_invitation(), and emails the one-time token.
// The token is never returned to the browser.
//
// Secrets to set:  supabase secrets set RESEND_API_KEY=... MAIL_FROM="DEP <no-reply@yourdomain>" SITE_URL=https://your-portal-url
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: "Please sign in again." }, 401);

  let body: { email?: string; role?: string; unit_id?: string; access?: string };
  try { body = await req.json(); } catch { return json({ error: "Invalid request." }, 400); }
  const email = (body.email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !body.role || !body.unit_id) return json({ error: "Email, role and unit are required." }, 400);

  const access = body.access ?? "full";
  if (!["full", "secretary", "communication"].includes(access)) return json({ error: "Unknown access level." }, 400);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data, error } = await admin.rpc("create_admin_invitation", { p_inviter: user.id, p_email: email, p_role: body.role, p_unit_id: body.unit_id, p_access: access });
  if (error) return json({ error: error.message }, error.code === "42501" ? 403 : 400);
  const inv = Array.isArray(data) ? data[0] : data;

  const site = (Deno.env.get("SITE_URL") ?? req.headers.get("origin") ?? "").replace(/\/+$/, "");
  const link = `${site}/#/accept-invite?token=${inv.out_token}`;
  const key = Deno.env.get("RESEND_API_KEY");
  // No email service set up yet: hand the private link to the administrator so they can send it themselves (WhatsApp, SMS).
  if (!key) return json({ ok: true, emailed: false, link, invitation_id: inv.out_invitation_id, expires_at: inv.out_expires_at });
  const mail = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("MAIL_FROM"), to: email, subject: "You are invited to the DEP membership portal",
      text: `You have been invited as ${body.role.replace("_", " ")}${access === "secretary" ? " (Secretary)" : access === "communication" ? " (Communication team)" : ""}.\n\nSign in or create an account with this email address, then open:\n${link}\n\nThis link works once and expires ${new Date(inv.out_expires_at).toUTCString()}.` }),
  });
  if (!mail.ok) return json({ ok: true, emailed: false, link, invitation_id: inv.out_invitation_id, expires_at: inv.out_expires_at });
  return json({ ok: true, emailed: true, invitation_id: inv.out_invitation_id, expires_at: inv.out_expires_at });
});
