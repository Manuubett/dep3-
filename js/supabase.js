import { SUPABASE_URL, SUPABASE_ANON_KEY, DEMO } from './config.js';

export let sb;
if (DEMO) {
  sb = (await import('./demo.js')).createDemoClient();
} else {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
}

export function toError(e) {
  if (e instanceof Error && !e.code && !e.details) return e;
  const err = new Error((e && e.message) || 'Something went wrong');
  err.code = e && e.code;
  if (err.code === '23505') err.message = 'That record already exists (duplicate value).';
  else if (/row-level security|permission denied/i.test(err.message)) err.message = 'You do not have permission to do that.';
  else if (/Failed to fetch|NetworkError/i.test(err.message)) err.message = 'Network problem. Check your connection and try again.';
  return err;
}

/** Await a Supabase query builder; throws a friendly Error, returns { data, count }. */
export async function run(query) {
  const { data, error, count } = await query;
  if (error) throw toError(error);
  return { data, count };
}

/** Call a Postgres function (RPC); throws a friendly Error. */
export async function rpc(name, args = {}) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw toError(error);
  return data;
}
