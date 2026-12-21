import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * With SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set the app uses Supabase. Without them it runs in
 * demo mode on sample bookings in memory, so a preview link works before any accounts exist.
 */
export const isDemo = !(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

let client: SupabaseClient | null = null;
export function db() {
  if (!client) {
    client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false },
    });
  }
  return client;
}
