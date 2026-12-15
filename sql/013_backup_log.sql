-- 013: Record when a Party HQ administrator downloads a backup, and show when the last one was taken.
-- Run once. Nothing else changes.
begin;
set local search_path to public, extensions, pg_temp;

create function public.record_backup_download(p_summary jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null or not public.is_national_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public.log_audit('backup_download', 'backup', null, coalesce(p_summary, '{}'::jsonb));
end $$;

create function public.last_backup_download()
returns timestamptz language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null or not public.is_national_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select max(created_at) from public.audit_logs where action = 'backup_download');
end $$;

revoke all on function public.record_backup_download(jsonb), public.last_backup_download() from public;
grant execute on function public.record_backup_download(jsonb), public.last_backup_download() to authenticated;

commit;
