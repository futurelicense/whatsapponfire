import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL, key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!url || !key) throw new Error("Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local");

// The server only renders the page shell, so it never holds anyone's session.
const browser = typeof window !== "undefined";
export const supabase = createClient(url, key, { auth: { persistSession: browser, autoRefreshToken: browser, detectSessionInUrl: browser } });
