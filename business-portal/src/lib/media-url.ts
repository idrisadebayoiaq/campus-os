const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const FULL_URL = /^https?:\/\//i;

/** True when a stored media reference is already a full URL (Cloudinary) rather than a storage path. */
export function isFullUrl(ref: string | null | undefined) {
  return Boolean(ref && FULL_URL.test(ref));
}

/** Rows may hold a full URL or a path inside a public Supabase bucket; both resolve to a usable URL. */
export function publicMediaUrl(bucket: string, ref: string | null | undefined) {
  if (!ref) return null;
  if (FULL_URL.test(ref)) return ref;
  return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${ref.replace(/^\/+/, "")}`;
}
