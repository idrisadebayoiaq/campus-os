import * as ImagePicker from "expo-image-picker";
import type { SupabaseClient } from "@supabase/supabase-js";
import { uploadLocalFile } from "@/src/lib/upload";

/** Lets the user choose a photo and uploads it as evidence for a marketplace order. Returns the storage path. */
export async function pickAndUploadEvidence(supabase: SupabaseClient, orderId: string, userId: string): Promise<string | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.6 });
  if (res.canceled || !res.assets[0]) return null;
  const a = res.assets[0];
  const ext = a.mimeType?.includes("png") ? "png" : "jpg";
  const path = `${orderId}/${userId}/${Date.now()}.${ext}`;
  return uploadLocalFile("market-evidence", path, a.uri, a.mimeType ?? `image/${ext === "jpg" ? "jpeg" : ext}`);
}
