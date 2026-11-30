import { File } from "expo-file-system";
import { supabase } from "@/src/lib/supabase";

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

/**
 * Streams a local file (camera, gallery or document picker uri) into Supabase Storage.
 * Expo's fetch can't send React Native `{ uri, name, type }` FormData parts, and reading
 * big videos into memory is slow, so the native uploader sends the file straight from disk.
 */
export async function uploadLocalFile(
  bucket: string,
  path: string,
  uri: string,
  contentType: string,
  opts: { upsert?: boolean; onProgress?: (fraction: number) => void } = {},
) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in again to upload.");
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
    onProgress: opts.onProgress
      ? ({ bytesSent, totalBytes }) => {
          if (totalBytes > 0) opts.onProgress?.(Math.min(1, bytesSent / totalBytes));
        }
      : undefined,
  });
  if (res.status < 200 || res.status >= 300) {
    let message = `Upload failed (${res.status})`;
    try {
      const body = JSON.parse(res.body) as { message?: string; error?: string };
      message = body.message || body.error || message;
    } catch {
      /* not JSON */
    }
    throw new Error(message);
  }
  return path;
}

/** A multipart part for a local file that Expo's fetch can send (it reads the bytes on send). */
export function localFilePart(uri: string, name: string, type: string): Blob {
  const file = new File(uri);
  return { name, type, bytes: () => file.bytes() } as unknown as Blob;
}
