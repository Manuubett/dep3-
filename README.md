# DEP Membership Portal (front end)

No build step. Plain ES modules, hash routing, Supabase JS from a CDN.

## Try it now
    cd dep-pms-web && python3 -m http.server 8765
    open http://localhost:8765/index.html?demo
Demo mode fakes Supabase in memory (`js/demo.js`) with seeded people at every level. Pick a person on the sign-in screen.

## Connect to your database
1. Run the schema SQL in a new Supabase project and complete its "AFTER RUNNING" steps.
2. Put your project URL and anon key in `js/config.js` (demo mode switches off automatically).
3. Deploy the invite function:
       supabase functions deploy create-admin-invitation
       supabase secrets set RESEND_API_KEY=... MAIL_FROM="DEP <no-reply@your.domain>" SITE_URL=https://your-portal-url
4. Auth > URL configuration: add your portal URL as Site URL and redirect URL.
5. Host the folder on any static host (Netlify, Cloudflare Pages, Supabase Storage).

## Screens
Members: sign up / sign in / reset password, overview with the five-level approval chain, individual and organisation applications, document upload, representatives, notifications.
Administrators: review queue, application detail with approve/reject, applications, memberships, administrators + invitations, accept invitation.
National only: party structure, settings, audit log, membership status changes.

## Contacts and SMS
Run in the Supabase SQL editor, in this order: `sql/002_contacts_sms.sql`, then `sql/004_import_contacts.sql`, then `sql/005_set_contact_ward.sql`.
Deploy the functions and set secrets:

    supabase functions deploy send-sms
    supabase functions deploy sms-delivery --no-verify-jwt
    supabase secrets set AT_USERNAME=your_username AT_API_KEY=your_key
    supabase secrets set SMS_WEBHOOK_KEY=$(openssl rand -hex 24)
    # testing first? add: supabase secrets set AT_ENV=sandbox   (username must be "sandbox")

In Africa's Talking, set the delivery report callback to
`https://<project-ref>.supabase.co/functions/v1/sms-delivery?key=<SMS_WEBHOOK_KEY>`.
Set the registered sender name in Settings > `sms_sender_id` (SQL: `update system_settings set value = '"DEP"' where key = 'sms_sender_id';`).
Screens: Contacts (search, add, import Excel/CSV, stop messages), Send SMS (audience by area and polling station, live recipient count, character counter), SMS history and per-campaign delivery.
Contacts live at ward level. Administrators only see and message contacts inside their own area; branch administrators have no contacts.

## Known gaps
- National ID is not collected. The schema expects an Edge Function to encrypt it; add that function and a field on the apply form.
- Non-national admins cannot see names of other admins (`profiles` RLS is own-row or national). The list falls back to "Administrator". Add a scoped view if you want names.
- Transfers between branches and membership renewals have no screens (no database functions for them yet).
