-- Migration 005: let administrators place a contact into a ward (e.g. rows imported without one). Run after 002.
begin;
set local search_path to public, extensions, pg_temp;

create function public.set_contact_ward(p_contact uuid, p_ward uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_old uuid;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  select ward_id into v_old from public.contacts where id = p_contact and deleted_at is null;
  if not found then raise exception 'Contact not found'; end if;
  if not (case when v_old is null then public.is_national_admin() else public.admin_can_access_unit(v_old) end)
     or not public.admin_can_access_unit(p_ward) then
    raise exception 'Outside your administrative scope' using errcode = '42501';
  end if;
  update public.contacts set ward_id = p_ward where id = p_contact;   -- trigger checks it is a ward
  perform public.log_audit('set_contact_ward', 'contacts', p_contact::text, jsonb_build_object('ward_id', p_ward));
end $$;

grant execute on function public.set_contact_ward(uuid, uuid) to authenticated;
commit;
