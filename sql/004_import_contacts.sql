-- Migration 004: bulk contact import from the portal (Excel/CSV upload). Run after 002.
begin;
set local search_path to public, extensions, pg_temp;

create function public.import_contacts(p_rows jsonb)
returns table (out_inserted int, out_skipped int)
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb; v_phone text; v_ward uuid; v_n int := 0; v_skip int := 0; v_cnt int;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Expected a list of rows'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Import up to 2000 rows at a time'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      v_phone := public.normalize_ke_phone(r->>'phone');
      v_ward  := nullif(r->>'ward_id', '')::uuid;
      if v_phone is null or btrim(coalesce(r->>'name', '')) = ''
         or not (case when v_ward is null then public.is_national_admin()
                      else public.admin_can_access_unit(v_ward) end) then
        v_skip := v_skip + 1; continue;
      end if;
      insert into public.contacts (full_name, phone, ward_id, polling_station, created_by, source)
      values (regexp_replace(btrim(r->>'name'), '\s+', ' ', 'g'), v_phone, v_ward,
              nullif(btrim(coalesce(r->>'polling_station', '')), ''), auth.uid(), 'import')
      on conflict (phone) where deleted_at is null do nothing;
      get diagnostics v_cnt = row_count;
      if v_cnt = 1 then v_n := v_n + 1; else v_skip := v_skip + 1; end if;
    exception when others then
      v_skip := v_skip + 1;
    end;
  end loop;

  perform public.log_audit('import_contacts', 'contacts', null, jsonb_build_object('inserted', v_n, 'skipped', v_skip));
  return query select v_n, v_skip;
end $$;

grant execute on function public.import_contacts(jsonb) to authenticated;
commit;
