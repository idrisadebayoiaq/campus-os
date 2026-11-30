import { File, UploadType } from "expo-file-system";
import { supabase } from "@/src/lib/supabase";

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

/** Public media lives on Cloudinary; private files (chat files, IDs, evidence, class/room files, notes) stay in Supabase. */
const CLOUDINARY_BUCKETS = new Set(["avatars", "post-media", "listing-media", "chat-media", "room-covers", "business-media"]);

type UploadOpts = { upsert?: boolean; onProgress?: (fraction: number) => void };

async function accessToken() {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in again to upload.");
  return token;
}

function errorFrom(body: string, fallback: string) {
  try {
    const parsed = JSON.parse(body) as { message?: string; error?: string | { message?: string } };
    if (typeof parsed.error === "object" && parsed.error?.message) return parsed.error.message;
    return parsed.message || (typeof parsed.error === "string" ? parsed.error : "") || fallback;
  } catch {
    return fallback;
  }
}

function progressHandler(onProgress?: (fraction: number) => void) {
  return onProgress
    ? ({ bytesSent, totalBytes }: { bytesSent: number; totalBytes: number }) => {
        if (totalBytes > 0) onProgress(Math.min(1, bytesSent / totalBytes));
      }
    : undefined;
}

/** Smaller, auto-format images on delivery; videos and files are served as uploaded. */
function deliveryUrl(secureUrl: string, resourceType: string) {
  if (resourceType !== "image") return secureUrl;
  return secureUrl.replace("/image/upload/", "/image/upload/f_auto,q_auto/");
}

async function uploadToCloudinary(bucket: string, uri: string, contentType: string, onProgress?: (fraction: number) => void) {
  const { data: sign, error } = await supabase.functions.invoke("cloudinary-sign", { body: { kind: bucket } });
  if (error || !sign?.signature) throw new Error("Media upload isn't available right now.");
  const res = await new File(uri).upload(sign.uploadUrl as string, {
    httpMethod: "POST",
    uploadType: UploadType.MULTIPART,
    fieldName: "file",
    mimeType: contentType || "application/octet-stream",
    parameters: {
      api_key: String(sign.apiKey),
      timestamp: String(sign.timestamp),
      folder: String(sign.folder),
      signature: String(sign.signature),
    },
    onProgress: progressHandler(onProgress),
  });
  if (res.status < 200 || res.status >= 300) throw new Error(errorFrom(res.body, `Upload failed (${res.status})`));
  const body = JSON.parse(res.body) as { secure_url?: string; resource_type?: string };
  if (!body.secure_url) throw new Error("Upload failed. Try again.");
  return deliveryUrl(body.secure_url, body.resource_type ?? "image");
}

async function uploadToSupabase(bucket: string, path: string, uri: string, contentType: string, opts: UploadOpts) {
  const token = await accessToken();
  const objectPath = path.split("/").map(encodeURIComponent).join("/");
  const res = await new File(uri).upload(`${SUPABASE_URL}/storage/v1/object/${bucket}/${objectPath}`, {
    httpMethod: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: ANON_KEY,
      "Content-Type": contentType || "application/octet-stream",
      "x-upsert": opts.upsert ? "true" : "false",
      "cache-control": "max-age=3600",
    },
    onProgress: progressHandler(opts.onProgress),
  });
  if (res.status < 200 || res.status >= 300) throw new Error(errorFrom(res.body, `Upload failed (${res.status})`));
  return path;
}

/**
 * Streams a local file (camera, gallery or document picker uri) straight from disk.
 * Public media buckets go to Cloudinary and resolve to a full https URL; private buckets go to
 * Supabase Storage and resolve to the storage path. `publicMediaUrl` accepts either.
 * If Cloudinary is unavailable, public media falls back to the Supabase bucket.
 */
export async function uploadLocalFile(bucket: string, path: string, uri: string, contentType: string, opts: UploadOpts = {}) {
  if (CLOUDINARY_BUCKETS.has(bucket)) {
    try {
      return await uploadToCloudinary(bucket, uri, contentType, opts.onProgress);
    } catch {
      opts.onProgress?.(0);
    }
  }
  return uploadToSupabase(bucket, path, uri, contentType, opts);
}

/** True when a stored media reference is already a full URL (Cloudinary) rather than a storage path. */
export function isFullUrl(ref: string | null | undefined): ref is string {
  return Boolean(ref && /^https?:\/\//i.test(ref));
}

/** A multipart part for a local file that Expo's fetch can send (it reads the bytes on send). */
export function localFilePart(uri: string, name: string, type: string): Blob {
  const file = new File(uri);
  return { name, type, bytes: () => file.bytes() } as unknown as Blob;
}
