import type { SupabaseClient } from "@supabase/supabase-js";

/** Private chat text is stored encrypted on the server; messages_readable returns it decrypted. */
export const ENCRYPTED_PREFIX = "enc1:";
export const ENCRYPTED_LABEL = "🔒 Encrypted message";

export function isEncrypted(body: string | null | undefined): body is string {
  return typeof body === "string" && body.startsWith(ENCRYPTED_PREFIX);
}

/** Never show raw ciphertext: anything still encrypted becomes a short label. */
export function readableBody<T extends string | null | undefined>(body: T): T | string {
  return isEncrypted(body) ? ENCRYPTED_LABEL : body;
}

export function withReadableBody<T extends { body?: string | null }>(row: T): T {
  return isEncrypted(row.body) ? { ...row, body: ENCRYPTED_LABEL } : row;
}

/** One message from messages_readable (RLS still applies). */
export async function fetchReadableMessage<T>(
  supabase: SupabaseClient,
  id: string,
  columns: string,
): Promise<T | null> {
  const { data } = await supabase.from("messages_readable").select(columns).eq("id", id).maybeSingle();
  return (data as T | null) ?? null;
}

/** Realtime payloads carry the stored (possibly encrypted) body; swap in the readable row. */
export async function readableRealtimeRow<T extends { id: string; body?: string | null }>(
  supabase: SupabaseClient,
  row: T,
  columns: string,
): Promise<T> {
  if (!isEncrypted(row.body)) return row;
  const fresh = await fetchReadableMessage<T>(supabase, row.id, columns);
  return withReadableBody(fresh ? { ...row, ...fresh } : row);
}

/** Decrypts the bodies of rows that came from the messages table (e.g. embedded selects). */
export async function decryptBodies<T>(
  supabase: SupabaseClient,
  rows: T[],
  get: (row: T) => { id: string; body: string | null } | null | undefined,
  set: (row: T, body: string | null) => T,
): Promise<T[]> {
  const ids = rows.map(get).filter((m): m is { id: string; body: string } => Boolean(m && isEncrypted(m.body))).map((m) => m.id);
  if (!ids.length) return rows;
  const { data } = await supabase.from("messages_readable").select("id, body").in("id", ids);
  const byId = new Map(((data ?? []) as { id: string; body: string | null }[]).map((r) => [r.id, r.body]));
  return rows.map((row) => {
    const m = get(row);
    if (!m || !isEncrypted(m.body)) return row;
    return set(row, readableBody(byId.has(m.id) ? byId.get(m.id)! : m.body));
  });
}
