// Fill these in from Supabase -> Project Settings -> API.
// The anon key is designed to be public; Row Level Security protects the data.
// NEVER put the service-role key in this file.
export const SUPABASE_URL = 'https://YOUR-PROJECT-REF.supabase.co';
export const SUPABASE_ANON_KEY = 'YOUR-ANON-PUBLIC-KEY';

export const DOCUMENT_BUCKET = 'dep-documents';
export const PAGE_SIZE = 25;
export const INVITE_FUNCTION = 'create-admin-invitation';

// Demo mode: runs the whole portal against an in-memory fake backend so you can click through every role.
// Active when the keys above are still placeholders, or when the page URL has ?demo
export const DEMO = SUPABASE_URL.includes('YOUR-PROJECT-REF') || new URLSearchParams(location.search).has('demo');
