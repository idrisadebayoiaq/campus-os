import { isFullUrl } from "@/lib/media-url";
import { createClient } from "@/lib/supabase/client";

export { isFullUrl, publicMediaUrl } from "@/lib/media-url";

/** Buckets whose files are public; these go to Cloudinary first. Private files never use these helpers. */
export type PublicBucket = "avatars" | "listing-media" | "business-media" | "room-covers";

/** Smaller, auto-format images on delivery; videos are served as uploaded. */
function deliveryUrl(secureUrl: string, resourceType: string) {
  if (resourceType !== "image") return secureUrl;
  return secureUrl.replace("/image/upload/", "/image/upload/f_auto,q_auto/");
}

async function uploadToCloudinary(bucket: PublicBucket, file: File) {
  const supabase = createClient();
  const { data: sign, error } = await supabase.functions.invoke("cloudinary-sign", { body: { kind: bucket } });
  if (error || !sign?.signature || !sign?.uploadUrl) throw new Error("Media upload isn't available right now.");
  const form = new FormData();
  form.append("file", file);
  form.append("api_key", String(sign.apiKey));
  form.append("timestamp", String(sign.timestamp));
  form.append("folder", String(sign.folder));
  form.append("signature", String(sign.signature));
  const res = await fetch(String(sign.uploadUrl), { method: "POST", body: form });
  const body = (await res.json().catch(() => null)) as { secure_url?: string; resource_type?: string } | null;
  if (!res.ok || !body?.secure_url) throw new Error(`Upload failed (${res.status})`);
  return deliveryUrl(body.secure_url, body.resource_type ?? "image");
}

/**
 * Uploads public media to Cloudinary, falling back to the Supabase bucket if Cloudinary fails.
 * `storagePath` is set only for the Supabase fallback, so callers know what to remove later.
 */
export async function uploadPublicMedia(
  bucket: PublicBucket,
  path: string,
  file: File,
  opts: { upsert?: boolean } = {},
): Promise<{ url: string; storagePath: string | null }> {
  try {
    return { url: await uploadToCloudinary(bucket, file), storagePath: null };
  } catch {
    const supabase = createClient();
    const { error } = await supabase.storage
      .from(bucket)
      .upload(path, file, { contentType: file.type || undefined, upsert: opts.upsert ?? false });
    if (error) throw new Error(error.message);
    return { url: supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl, storagePath: path };
  }
}

/** Removes a Supabase-stored file; Cloudinary URLs and empty refs are skipped. */
export async function removePublicMedia(bucket: PublicBucket, storagePath: string | null | undefined) {
  if (!storagePath || isFullUrl(storagePath)) return;
  await createClient().storage.from(bucket).remove([storagePath]);
}
