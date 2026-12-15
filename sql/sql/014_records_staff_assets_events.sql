-- 014: Party records: staff records, asset register, event records.
--  * Staff records are restricted to Party HQ administrators with full access. The list shows only names and titles.
--    Opening a full record is written to the audit log. No payroll, no ID copies, no passwords.
--  * Assets are managed by Party HQ administrators with full access.
--  * Event records are kept by administrators who manage contacts, for their own area, and can link a meeting.
-- Run once, after 013.
begin;
set local search_path to public, extensions, pg_temp;

-- ---------------------------------------------------------------- staff
create table public.staff_records (
  id               uuid primary key default gen_random_uuid(),
  full_name        text not null check (char_length(btrim(full_name)) between 2 and 120),
  job_title        text not null check (char_length(btrim(job_title)) between 2 and 120),
  department       text check (char_length(department) <= 120),
  responsibilities text check (char_length(responsibilities) <= 2000),
  phone            text check (char_length(phone) <= 30),
  email            text check (char_length(email) <= 160),
  work_unit_id     uuid references public.organizational_units(id) on delete set null,
  status           text not null default 'active' check (status in ('active', 'left')),
  start_date       date,
  end_date         date,
  notes            text check (char_length(notes) <= 2000),
  created_by       uuid, updated_by uuid,
  created_at       timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.staff_records enable row level security;   -- no select policy: reads go through the logged functions below
create trigger trg_staff_updated before update on public.staff_records for each row execute function public.set_updated_at();

create function public.list_staff_records()
returns table (id uuid, full_name text, job_title text, department text, status text)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null or not public.is_national_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query select s.id, s.full_name, s.job_title, s.department, s.status from public.staff_records s order by s.status, s.full_name;
end $$;

create function public.view_staff_record(p_id uuid)
returns setof public.staff_records
language plpgsql security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null or not public.is_national_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public.log_audit('view_staff_record', 'staff_records', p_id::text, '{}'::jsonb);
  return query select * from public.staff_records where id = p_id;
end $$;

create function public.save_staff_record(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid := p_id; v_unit uuid := nullif(p_data->>'work_unit_id', '')::uuid; v_status text := coalesce(nullif(p_data->>'status', ''), 'active');
begin
  if auth.uid() is null or not public.is_national_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_data->>'full_name', ''))) < 2 then raise exception 'Enter the staff member''s name'; end if;
  if char_length(btrim(coalesce(p_data->>'job_title', ''))) < 2 then raise exception 'Enter the job title'; end if;
  if v_status not in ('active', 'left') then raise exception 'Choose active or left'; end if;
  if v_unit is not null and not exists (select 1 from public.organizational_units where id = v_unit) then raise exception 'Choose a valid office'; end if;
  if v_id is null then
    insert into public.staff_records (full_name, job_title, department, responsibilities, phone, email, work_unit_id, status, start_date, end_date, notes, created_by, updated_by)
    values (btrim(p_data->>'full_name'), btrim(p_data->>'job_title'), nullif(btrim(p_data->>'department'), ''), nullif(btrim(p_data->>'responsibilities'), ''), nullif(btrim(p_data->>'phone'), ''), nullif(btrim(p_data->>'email'), ''),
            v_unit, v_status, nullif(p_data->>'start_date', '')::date, nullif(p_data->>'end_date', '')::date, nullif(btrim(p_data->>'notes'), ''), auth.uid(), auth.uid())
    returning id into v_id;
    perform public.log_audit('create_staff_record', 'staff_records', v_id::text, '{}'::jsonb);
  else
    update public.staff_records set full_name = btrim(p_data->>'full_name'), job_title = btrim(p_data->>'job_title'), department = nullif(btrim(p_data->>'department'), ''),
      responsibilities = nullif(btrim(p_data->>'responsibilities'), ''), phone = nullif(btrim(p_data->>'phone'), ''), email = nullif(btrim(p_data->>'email'), ''), work_unit_id = v_unit,
      status = v_status, start_date = nullif(p_data->>'start_date', '')::date, end_date = nullif(p_data->>'end_date', '')::date, notes = nullif(btrim(p_data->>'notes'), ''), updated_by = auth.uid()
    where id = v_id;
    if not found then raise exception 'Record not found'; end if;
    perform public.log_audit('update_staff_record', 'staff_records', v_id::text, '{}'::jsonb);
  end if;
  return v_id;
end $$;

-- used only by the Backups page: all staff records in one logged call
create function public.export_staff_records()
returns setof public.staff_records
language plpgsql security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null or not public.is_national_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public.log_audit('export_staff_records', 'staff_records', null, '{}'::jsonb);
  return query select * from public.staff_records order by created_at;
end $$;

-- ---------------------------------------------------------------- assets
create sequence public.asset_tag_seq start 1;
create table public.assets (
  id            uuid primary key default gen_random_uuid(),
  asset_tag     text not null unique default ('AST-' || lpad(nextval('public.asset_tag_seq')::text, 4, '0')),
  name          text not null check (char_length(btrim(name)) between 2 and 120),
  category      text not null default 'other' check (category in ('computer', 'phone', 'printer', 'furniture', 'vehicle', 'stock', 'other')),
  serial_number text check (char_length(serial_number) <= 80),
  quantity      int not null default 1 check (quantity between 0 and 100000),
  condition     text not null default 'good' check (condition in ('good', 'fair', 'poor', 'damaged')),
  status        text not null default 'in_use' check (status in ('in_use', 'in_store', 'under_repair', 'disposed', 'lost')),
  holder_name   text check (char_length(holder_name) <= 120),
  location_unit_id uuid references public.organizational_units(id) on delete set null,
  purchase_date date,
  value_kes     numeric(12, 2) check (value_kes is null or value_kes >= 0),
  notes         text check (char_length(notes) <= 2000),
  created_by    uuid, updated_by uuid,
  created_at    timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.assets enable row level security;
create policy assets_select on public.assets for select to authenticated using (public.is_national_admin());
create trigger trg_assets_updated before update on public.assets for each row execute function public.set_updated_at();

create function public.save_asset(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid := p_id; v_unit uuid := nullif(p_data->>'location_unit_id', '')::uuid;
        v_cat text := coalesce(nullif(p_data->>'category', ''), 'other'); v_cond text := coalesce(nullif(p_data->>'condition', ''), 'good'); v_status text := coalesce(nullif(p_data->>'status', ''), 'in_use');
        v_qty int := coalesce(nullif(p_data->>'quantity', '')::int, 1); v_val numeric := nullif(p_data->>'value_kes', '')::numeric;
begin
  if auth.uid() is null or not public.is_national_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_data->>'name', ''))) < 2 then raise exception 'Enter the item name'; end if;
  if v_qty < 0 or v_qty > 100000 then raise exception 'Enter a quantity from 0 to 100000'; end if;
  if v_val is not null and v_val < 0 then raise exception 'The value cannot be negative'; end if;
  if v_unit is not null and not exists (select 1 from public.organizational_units where id = v_unit) then raise exception 'Choose a valid office'; end if;
  if v_id is null then
    insert into public.assets (name, category, serial_number, quantity, condition, status, holder_name, location_unit_id, purchase_date, value_kes, notes, created_by, updated_by)
    values (btrim(p_data->>'name'), v_cat, nullif(btrim(p_data->>'serial_number'), ''), v_qty, v_cond, v_status, nullif(btrim(p_data->>'holder_name'), ''), v_unit,
            nullif(p_data->>'purchase_date', '')::date, v_val, nullif(btrim(p_data->>'notes'), ''), auth.uid(), auth.uid()) returning id into v_id;
    perform public.log_audit('create_asset', 'assets', v_id::text, '{}'::jsonb);
  else
    update public.assets set name = btrim(p_data->>'name'), category = v_cat, serial_number = nullif(btrim(p_data->>'serial_number'), ''), quantity = v_qty, condition = v_cond, status = v_status,
      holder_name = nullif(btrim(p_data->>'holder_name'), ''), location_unit_id = v_unit, purchase_date = nullif(p_data->>'purchase_date', '')::date, value_kes = v_val,
      notes = nullif(btrim(p_data->>'notes'), ''), updated_by = auth.uid() where id = v_id;
    if not found then raise exception 'Record not found'; end if;
    perform public.log_audit('update_asset', 'assets', v_id::text, '{}'::jsonb);
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------- event records
create table public.event_records (
  id             uuid primary key default gen_random_uuid(),
  title          text not null check (char_length(btrim(title)) between 2 and 120),
  event_type     text not null default 'meeting' check (event_type in ('meeting', 'rally', 'training', 'outreach', 'agm', 'other')),
  event_date     date not null,
  venue          text check (char_length(venue) <= 160),
  unit_id        uuid not null references public.organizational_units(id) on delete restrict,
  meeting_id     uuid references public.meetings(id) on delete set null,
  attendance_count int check (attendance_count is null or attendance_count between 0 and 1000000),
  status         text not null default 'held' check (status in ('planned', 'held', 'cancelled')),
  summary        text check (char_length(summary) <= 4000),
  actions        text check (char_length(actions) <= 4000),
  created_by     uuid, updated_by uuid,
  created_at     timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index idx_event_records_date on public.event_records (event_date desc);
alter table public.event_records enable row level security;
create policy events_select on public.event_records for select to authenticated using (public.has_duty('contacts') and public.can_access_unit_for(unit_id, 'contacts'));
create trigger trg_events_updated before update on public.event_records for each row execute function public.set_updated_at();

create function public.save_event_record(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid := p_id; v_unit uuid := nullif(p_data->>'unit_id', '')::uuid; v_meet uuid := nullif(p_data->>'meeting_id', '')::uuid;
        v_type text := coalesce(nullif(p_data->>'event_type', ''), 'meeting'); v_status text := coalesce(nullif(p_data->>'status', ''), 'held');
        v_date date := nullif(p_data->>'event_date', '')::date; v_att int := nullif(p_data->>'attendance_count', '')::int;
begin
  if auth.uid() is null or not public.has_duty('contacts') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_data->>'title', ''))) < 2 then raise exception 'Enter the event title'; end if;
  if v_date is null then raise exception 'Choose the date'; end if;
  if v_unit is null or not public.can_access_unit_for(v_unit, 'contacts') then raise exception 'That area is outside your area' using errcode = '42501'; end if;
  if v_att is not null and (v_att < 0 or v_att > 1000000) then raise exception 'Enter a valid attendance number'; end if;
  if v_meet is not null and not exists (select 1 from public.meetings m where m.id = v_meet and public.can_access_unit_for(m.scope_unit_id, 'contacts')) then
    raise exception 'That meeting is outside your area' using errcode = '42501'; end if;
  if v_id is null then
    insert into public.event_records (title, event_type, event_date, venue, unit_id, meeting_id, attendance_count, status, summary, actions, created_by, updated_by)
    values (btrim(p_data->>'title'), v_type, v_date, nullif(btrim(p_data->>'venue'), ''), v_unit, v_meet, v_att, v_status, nullif(btrim(p_data->>'summary'), ''), nullif(btrim(p_data->>'actions'), ''), auth.uid(), auth.uid()) returning id into v_id;
    perform public.log_audit('create_event_record', 'event_records', v_id::text, '{}'::jsonb);
  else
    if not exists (select 1 from public.event_records e where e.id = v_id and public.can_access_unit_for(e.unit_id, 'contacts')) then raise exception 'Record not found' using errcode = '42501'; end if;
    update public.event_records set title = btrim(p_data->>'title'), event_type = v_type, event_date = v_date, venue = nullif(btrim(p_data->>'venue'), ''), unit_id = v_unit, meeting_id = v_meet,
      attendance_count = v_att, status = v_status, summary = nullif(btrim(p_data->>'summary'), ''), actions = nullif(btrim(p_data->>'actions'), ''), updated_by = auth.uid() where id = v_id;
    perform public.log_audit('update_event_record', 'event_records', v_id::text, '{}'::jsonb);
  end if;
  return v_id;
end $$;

revoke all on function public.list_staff_records(), public.view_staff_record(uuid), public.export_staff_records(), public.save_staff_record(uuid, jsonb), public.save_asset(uuid, jsonb), public.save_event_record(uuid, jsonb) from public;
grant execute on function public.list_staff_records(), public.view_staff_record(uuid), public.export_staff_records(), public.save_staff_record(uuid, jsonb), public.save_asset(uuid, jsonb), public.save_event_record(uuid, jsonb) to authenticated;
grant select on public.assets, public.event_records to authenticated;
grant select, insert, update, delete on public.staff_records, public.assets, public.event_records to service_role;

commit;
