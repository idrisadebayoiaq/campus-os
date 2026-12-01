import * as DocumentPicker from "expo-document-picker";
import { Directory, File, FileMode, Paths } from "expo-file-system";
import { onBeforeSignOut } from "@/src/lib/auth";
import { formatBytes } from "@/src/lib/chat-media";
import { scopedKey } from "@/src/lib/offline";
import { supabase } from "@/src/lib/supabase";
import { uploadLocalFile } from "@/src/lib/upload";

/** Private bucket: `<user_id>/<uuid>.pdf`, readable by the owner only. Never Cloudinary. */
export const LIBRARY_BUCKET = "library-files";
export const MAX_LIBRARY_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_LIBRARY_FILES = 100;
export const MAX_LIBRARY_BYTES = 500 * 1024 * 1024;

export type LibraryFile = {
  id: string;
  user_id: string;
  title: string;
  author: string | null;
  tag: string | null;
  file_path: string;
  file_size: number;
  mime: string;
  pages: number | null;
  last_page: number;
  progress: number;
  favourite: boolean;
  last_opened_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LibraryQuota = {
  used_files: number;
  used_bytes: number;
  max_files: number;
  max_bytes: number;
  max_file_bytes: number;
};

export type PickedPdf = { uri: string; name: string; size: number };

const COLUMNS =
  "id, user_id, title, author, tag, file_path, file_size, mime, pages, last_page, progress, favourite, last_opened_at, created_at, updated_at";

export class LibraryError extends Error {}

export const libraryCacheKey = (userId: string | null | undefined) => scopedKey("study:library-files", userId);

function uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function friendly(message: string | undefined, fallback: string) {
  const m = message ?? "";
  if (/library is full|upload the file first|only pdf/i.test(m)) return m;
  if (/row-level security|unauthorized|403/i.test(m)) return "Your library is full. Delete a file to make space, then try again.";
  if (/maximum allowed size|too large|413/i.test(m)) return "Files can be up to 50 MB.";
  if (/mime|content type/i.test(m)) return "Only PDF files can be added.";
  if (/network|fetch|timed? ?out/i.test(m)) return "No connection. Check your internet and try again.";
  return m || fallback;
}

export function titleFromFileName(name: string) {
  const base = name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return (base || "Untitled").slice(0, 200);
}

/** True when the first KB contains the `%PDF-` signature (readers accept a little leading junk). */
function hasPdfSignature(file: File) {
  let handle: ReturnType<File["open"]> | null = null;
  try {
    handle = file.open(FileMode.ReadOnly);
    const head = handle.readBytesSync(1024);
    for (let i = 0; i + 4 < head.length; i++) {
      if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    handle?.close();
  }
}

/** Opens the system file picker for one PDF and validates it. Returns null if cancelled. */
export async function pickPdf(): Promise<PickedPdf | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ["application/pdf"], copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.length) return null;
  const asset = res.assets[0];
  const name = asset.name || "document.pdf";
  if (!/\.pdf$/i.test(name) && asset.mimeType !== "application/pdf") throw new LibraryError("Only PDF files can be added for now.");
  const file = new File(asset.uri);
  const size = asset.size ?? (file.exists ? file.size : 0);
  if (!size) throw new LibraryError("That file is empty.");
  if (size > MAX_LIBRARY_FILE_BYTES) throw new LibraryError(`That PDF is ${formatBytes(size)}. Files can be up to 50 MB.`);
  if (!hasPdfSignature(file)) throw new LibraryError("That file isn't a valid PDF.");
  return { uri: asset.uri, name, size };
}

export async function libraryQuota(): Promise<LibraryQuota> {
  const { data, error } = await supabase.rpc("library_quota");
  if (error) throw new LibraryError(friendly(error.message, "Couldn't check your library space."));
  return data as LibraryQuota;
}

export async function fetchLibrary(): Promise<LibraryFile[]> {
  const { data, error } = await supabase.from("library_files").select(COLUMNS).order("created_at", { ascending: false }).limit(200);
  if (error) throw new LibraryError(friendly(error.message, "Couldn't load your library."));
  return (data ?? []) as LibraryFile[];
}

export async function fetchLibraryFile(id: string): Promise<LibraryFile | null> {
  const { data, error } = await supabase.from("library_files").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new LibraryError(friendly(error.message, "Couldn't open this file."));
  return (data as LibraryFile | null) ?? null;
}

/** Checks space, uploads to the private bucket, then saves the row. Removes the upload if saving fails. */
export async function addPdfToLibrary(
  userId: string,
  picked: PickedPdf,
  meta: { title: string; author?: string | null; tag?: string | null },
  onProgress?: (fraction: number) => void,
): Promise<LibraryFile> {
  const quota = await libraryQuota();
  if (quota.used_files >= quota.max_files) throw new LibraryError(`Your library is full (${quota.max_files} files). Delete a file to add another.`);
  if (quota.used_bytes + picked.size > quota.max_bytes) {
    throw new LibraryError(`Not enough space: ${formatBytes(quota.max_bytes - quota.used_bytes) || "0 MB"} left of ${formatBytes(quota.max_bytes)}.`);
  }

  const path = `${userId}/${uuid()}.pdf`;
  try {
    await uploadLocalFile(LIBRARY_BUCKET, path, picked.uri, "application/pdf", { onProgress });
  } catch (e) {
    throw new LibraryError(friendly(e instanceof Error ? e.message : undefined, "Upload failed. Try again."));
  }

  const { data, error } = await supabase
    .from("library_files")
    .insert({
      title: meta.title.trim().slice(0, 200) || titleFromFileName(picked.name),
      author: meta.author?.trim().slice(0, 120) || null,
      tag: meta.tag?.trim().slice(0, 40) || null,
      file_path: path,
      file_size: picked.size,
    })
    .select(COLUMNS)
    .single();
  if (error || !data) {
    await supabase.storage.from(LIBRARY_BUCKET).remove([path]);
    throw new LibraryError(friendly(error?.message, "Couldn't save the file. Try again."));
  }
  const item = data as LibraryFile;
  try {
    new File(picked.uri).copySync(cachedFile(item.id));
  } catch {
    /* it downloads on first open instead */
  }
  return item;
}

export async function updateLibraryFile(id: string, patch: Partial<Pick<LibraryFile, "title" | "author" | "tag" | "favourite">>) {
  const { data, error } = await supabase.from("library_files").update(patch).eq("id", id).select(COLUMNS).single();
  if (error || !data) throw new LibraryError(friendly(error?.message, "Couldn't update the file."));
  return data as LibraryFile;
}

export async function saveReadingProgress(id: string, page: number, pages: number) {
  const { error } = await supabase
    .from("library_files")
    .update({
      last_page: Math.max(1, page),
      pages: pages > 0 ? pages : null,
      progress: pages > 0 ? Math.min(1, page / pages) : 0,
      last_opened_at: new Date().toISOString(),
    })
    .eq("id", id);
  return !error;
}

/** Deletes the row (server), the stored object and the offline copy. */
export async function deleteLibraryFile(item: Pick<LibraryFile, "id" | "file_path">) {
  const { data, error } = await supabase.rpc("delete_library_item", { p_id: item.id });
  if (error) throw new LibraryError(friendly(error.message, "Couldn't delete the file."));
  await supabase.storage.from(LIBRARY_BUCKET).remove([(data as string | null) || item.file_path]);
  removeCachedFile(item.id);
}

let sweptOrphans = false;

/** Removes uploads that never got saved, or whose delete was interrupted. Once per app session. */
export async function sweepLibraryOrphans() {
  if (sweptOrphans) return;
  sweptOrphans = true;
  const { data, error } = await supabase.rpc("my_library_orphans");
  const paths = (data as string[] | null) ?? [];
  if (error || paths.length === 0) return;
  await supabase.storage.from(LIBRARY_BUCKET).remove(paths);
}

/** Account deletion: removes every stored library object and row for this user, plus offline copies. */
export async function purgeMyLibrary(userId: string) {
  const bucket = supabase.storage.from(LIBRARY_BUCKET);
  for (let round = 0; round < 20; round++) {
    const { data, error } = await bucket.list(userId, { limit: 100 });
    const paths = (data ?? []).filter((o) => o.id).map((o) => `${userId}/${o.name}`);
    if (error || paths.length === 0) break;
    const { error: removeError } = await bucket.remove(paths);
    if (removeError) break;
  }
  await supabase.from("library_files").delete().eq("user_id", userId);
  clearLibraryCache();
}

/* ------------------------------ offline copies ------------------------------ */

function libraryDir() {
  const dir = new Directory(Paths.cache, "library");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function cachedFile(id: string) {
  return new File(libraryDir(), `${id}.pdf`);
}

export function isCached(item: Pick<LibraryFile, "id" | "file_size">) {
  try {
    const f = cachedFile(item.id);
    return f.exists && f.size === item.file_size;
  } catch {
    return false;
  }
}

export function removeCachedFile(id: string) {
  try {
    const f = cachedFile(id);
    if (f.exists) f.delete();
  } catch {
    /* best effort */
  }
}

export function clearLibraryCache() {
  try {
    const dir = new Directory(Paths.cache, "library");
    if (dir.exists) dir.delete();
  } catch {
    /* best effort */
  }
}

/** Returns the offline copy, downloading it through a short-lived signed link if needed. */
export async function ensureLocalCopy(item: Pick<LibraryFile, "id" | "file_path" | "file_size">, onProgress?: (fraction: number) => void) {
  const dest = cachedFile(item.id);
  if (dest.exists && dest.size === item.file_size) return dest;
  const { data, error } = await supabase.storage.from(LIBRARY_BUCKET).createSignedUrl(item.file_path, 3600);
  if (error || !data?.signedUrl) throw new LibraryError(friendly(error?.message, "Couldn't download the file. Check your connection."));
  try {
    await File.downloadFileAsync(data.signedUrl, dest, {
      idempotent: true,
      onProgress: onProgress
        ? ({ bytesWritten, totalBytes }) => onProgress(Math.min(1, bytesWritten / (totalBytes > 0 ? totalBytes : item.file_size)))
        : undefined,
    });
  } catch (e) {
    removeCachedFile(item.id);
    throw new LibraryError(friendly(e instanceof Error ? e.message : undefined, "Couldn't download the file. Check your connection."));
  }
  if (!dest.exists || !hasPdfSignature(dest)) {
    removeCachedFile(item.id);
    throw new LibraryError("The downloaded file isn't a valid PDF.");
  }
  return dest;
}

onBeforeSignOut(async () => clearLibraryCache());
