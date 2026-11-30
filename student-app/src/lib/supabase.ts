import "react-native-url-polyfill/auto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";

/**
 * Use AsyncStorage for auth (not SecureStore).
 * Supabase session JSON often exceeds SecureStore’s ~2KB limit and can crash logins.
 */
const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const supabaseConfigured = Boolean(url && anonKey);

export const supabase = createClient(
  url || "https://placeholder.supabase.co",
  anonKey || "placeholder",
  {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  },
);

let channelSeq = 0;

/**
 * Realtime channel with a per-mount unique topic. `supabase.channel(name)` hands back an
 * already-subscribed channel when the same screen is mounted twice (e.g. opened from a
 * notification while it is still in the stack), and adding listeners to it throws.
 */
export function liveChannel(name: string) {
  channelSeq += 1;
  return supabase.channel(`${name}:${Date.now().toString(36)}${channelSeq}`);
}
