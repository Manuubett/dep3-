-- =====================================================================
-- DEP-PMS  |  Migration 002: contacts + SMS campaigns
-- Run ONCE in the Supabase SQL editor, AFTER the main schema.
-- Single transaction: if anything fails, nothing is applied.
-- Clients get SELECT only; changes go through SECURITY DEFINER functions.
-- Messages are actually sent by an Edge Function (service role), not here.
-- =====================================================================
begin;
set local search_path to public, extensions, pg_temp;

-- Kenyan mobile numbers -> +2547XXXXXXXX / +2541XXXXXXXX, or NULL if not valid.
create function public.normalize_ke_phone(p text)
returns text language sql immutable as $$
  with d as (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as x)
  select case
    when x ~ '^254[17]\d{8}$' then '+' || x
    when x ~ '^0[17]\d{8}$'   then '+254' || substr(x, 2)
    when x ~ '^[17]\d{8}$'    then '+254' || x
  end from d
$$;

-- ---------------------------------------------------------------------
-- Contacts: people we may message. Separate from formal memberships.
-- ---------------------------------------------------------------------
create table public.contacts (
  id              uuid primary key default gen_random_uuid(),
  full_name       text not null check (btrim(full_name) <> ''),
  phone           text not null check (phone ~ '^\+254[17]\d{8}$'),
  ward_id         uuid references public.organizational_units(id) on delete restrict,
  polling_station text,
  consent_status  text not null default 'unknown' check (consent_status in ('unknown','opted_in','opted_out')),
  opted_out_at    timestamptz,
  source          text,
  notes           text,
  created_by      uuid references public.profiles(id) on delete set null,
  deleted_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index uq_contact_phone on public.contacts (phone) where deleted_at is null;
create index idx_contacts_ward on public.contacts (ward_id);
create index idx_contacts_polling on public.contacts (lower(polling_station));

create trigger trg_contacts_updated_at before update on public.contacts
  for each row execute function public.set_updated_at();

create function public.validate_contact_ward()
returns trigger language plpgsql as $$
begin
  if new.ward_id is not null and not exists (
    select 1 from public.organizational_units where id = new.ward_id and unit_type = 'ward') then
    raise exception 'A contact can only be placed in a ward';
  end if;
  return new;
end $$;
create trigger trg_contacts_ward before insert or update on public.contacts
  for each row execute function public.validate_contact_ward();

-- ---------------------------------------------------------------------
-- SMS campaigns and per-recipient delivery records
-- ---------------------------------------------------------------------
create table public.sms_campaigns (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (btrim(name) <> ''),
  message         text not null check (char_length(btrim(message)) between 1 and 640),
  audience        jsonb not null default '{}'::jsonb,
  status          text not null default 'queued' check (status in ('queued','sending','sent','failed')),
  recipient_count int  not null default 0,
  created_by      uuid not null references public.profiles(id) on delete restrict,
  created_at      timestamptz not null default now(),
  sent_at         timestamptz
);
create index idx_campaigns_by on public.sms_campaigns (created_by, created_at desc);

create table public.sms_messages (
  id                  uuid primary key default gen_random_uuid(),
  campaign_id         uuid not null references public.sms_campaigns(id) on delete cascade,
  contact_id          uuid references public.contacts(id) on delete set null,
  phone               text not null,
  status              text not null default 'queued' check (status in ('queued','sent','delivered','failed')),
  provider_message_id text,
  error               text,
  sent_at             timestamptz,
  delivered_at        timestamptz,
  created_at          timestamptz not null default now()
);
create index idx_sms_campaign on public.sms_messages (campaign_id, status);
create index idx_sms_provider on public.sms_messages (provider_message_id);

insert into public.system_settings (key, value, description) values
  ('sms_provider',  '"africastalking"', 'SMS provider used by the send-sms Edge Function'),
  ('sms_sender_id', '""',               'Registered alphanumeric sender ID (blank = provider default)')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- Functions (callable by signed-in administrators)
-- ---------------------------------------------------------------------
create function public.add_contact(
  p_name text, p_phone text, p_ward uuid default null, p_polling_station text default null
) returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_phone text := public.normalize_ke_phone(p_phone);
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  if v_phone is null then raise exception 'Enter a valid Kenyan phone number, e.g. 0712 345 678'; end if;
  if p_ward is null then
    if not public.is_national_admin() then raise exception 'Choose a ward' using errcode = '42501'; end if;
  elsif not public.admin_can_access_unit(p_ward) then
    raise exception 'That ward is outside your scope' using errcode = '42501';
  end if;
  insert into public.contacts (full_name, phone, ward_id, polling_station, created_by, source)
  values (btrim(p_name), v_phone, p_ward, nullif(btrim(p_polling_station), ''), auth.uid(), 'manual')
  returning id into v_id;
  perform public.log_audit('add_contact', 'contacts', v_id::text, '{}'::jsonb);
  return v_id;
end $$;

create function public.set_contact_opt_out(p_contact uuid, p_opted_out boolean)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_ward uuid;
begin
  select ward_id into v_ward from public.contacts where id = p_contact and deleted_at is null;
  if not found then raise exception 'Contact not found'; end if;
  if not public.is_admin() or not (case when v_ward is null then public.is_national_admin()
                                        else public.admin_can_access_unit(v_ward) end) then
    raise exception 'Outside your administrative scope' using errcode = '42501';
  end if;
  update public.contacts
     set consent_status = case when p_opted_out then 'opted_out' else 'opted_in' end,
         opted_out_at   = case when p_opted_out then now() end
   where id = p_contact;
  perform public.log_audit('set_contact_opt_out', 'contacts', p_contact::text, jsonb_build_object('opted_out', p_opted_out));
end $$;

-- Builds the recipient list inside the caller's scope. Opted-out contacts are never included.
-- p_unit_ids: any units (county/constituency/ward) to target; NULL = everyone in scope.
create function public.create_sms_campaign(
  p_name text, p_message text, p_unit_ids uuid[] default null, p_polling_station text default null
) returns table (out_campaign_id uuid, out_recipients int)
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_n int;
begin
  if v_uid is null or not public.is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  if coalesce(btrim(p_message), '') = '' then raise exception 'Write a message first'; end if;
  if char_length(btrim(p_message)) > 640 then raise exception 'Message is too long (640 characters maximum)'; end if;

  create temp table _targets on commit drop as
  select c.id as contact_id, c.phone
    from public.contacts c
   where c.deleted_at is null and c.consent_status <> 'opted_out'
     and (case when c.ward_id is null then public.is_national_admin() and p_unit_ids is null
               else public.admin_can_access_unit(c.ward_id) end)
     and (p_unit_ids is null or (c.ward_id is not null and exists (
            select 1 from unnest(p_unit_ids) u where public.is_unit_within(c.ward_id, u))))
     and (p_polling_station is null or lower(c.polling_station) = lower(btrim(p_polling_station)));

  select count(*) into v_n from _targets;
  if v_n = 0 then raise exception 'No contacts match that audience'; end if;

  insert into public.sms_campaigns (name, message, audience, recipient_count, created_by)
  values (btrim(p_name), btrim(p_message),
          jsonb_build_object('unit_ids', p_unit_ids, 'polling_station', p_polling_station), v_n, v_uid)
  returning id into v_id;

  insert into public.sms_messages (campaign_id, contact_id, phone)
  select v_id, contact_id, phone from _targets;

  perform public.log_audit('create_sms_campaign', 'sms_campaigns', v_id::text,
                           jsonb_build_object('recipients', v_n));
  return query select v_id, v_n;
end $$;

-- ---------------------------------------------------------------------
-- Row level security (read-only for clients)
-- ---------------------------------------------------------------------
alter table public.contacts      enable row level security;
alter table public.sms_campaigns enable row level security;
alter table public.sms_messages  enable row level security;

create policy contacts_select on public.contacts for select to authenticated
  using (deleted_at is null and public.is_admin()
         and (case when ward_id is null then public.is_national_admin()
                   else public.admin_can_access_unit(ward_id) end));
create policy campaigns_select on public.sms_campaigns for select to authenticated
  using (created_by = auth.uid() or public.is_national_admin());
create policy sms_messages_select on public.sms_messages for select to authenticated
  using (exists (select 1 from public.sms_campaigns c
                  where c.id = campaign_id and (c.created_by = auth.uid() or public.is_national_admin())));

grant select on public.contacts, public.sms_campaigns, public.sms_messages to authenticated;
grant execute on function
  public.add_contact(text, text, uuid, text),
  public.set_contact_opt_out(uuid, boolean),
  public.create_sms_campaign(text, text, uuid[], text)
  to authenticated;
grant execute on function public.normalize_ke_phone(text) to authenticated, service_role;
grant select, insert, update, delete on public.contacts, public.sms_campaigns, public.sms_messages to service_role;

commit;

-- VERIFICATION (each should return zero rows)
--   select tablename from pg_tables where schemaname = 'public' and not rowsecurity;
