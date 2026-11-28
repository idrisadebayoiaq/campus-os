"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui";
import { messageOf, rpc } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type FileRow = { id: string; name: string; path: string; mime: string | null; size_bytes: number; created_at: string };

function size(n: number) {
  if (n > 1_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1000))} KB`;
}

export function RoomFilesPanel({ roomId, files }: { roomId: string; files: FileRow[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supabase = createClient();

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setBusy("upload");
    setError(null);
    try {
      for (const file of Array.from(list)) {
        if (file.size > 50 * 1024 * 1024) throw new Error(`${file.name} is over 50 MB.`);
        const ext = (file.name.split(".").pop() || "bin").toLowerCase().slice(0, 6);
        const path = `${roomId}/${crypto.randomUUID()}.${ext}`;
        const { error: upErr } = await supabase.storage.from("room-files").upload(path, file, { contentType: file.type || undefined, upsert: false });
        if (upErr) throw upErr;
        await rpc(supabase, "add_room_file", { p_room: roomId, p_name: file.name, p_path: path, p_mime: file.type || null, p_size: file.size });
      }
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  async function open(f: FileRow) {
    const { data } = await supabase.storage.from("room-files").createSignedUrl(f.path, 600);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
  }

  async function remove(f: FileRow) {
    if (!confirm(`Delete ${f.name}?`)) return;
    setBusy(f.id);
    setError(null);
    try {
      await supabase.storage.from("room-files").remove([f.path]);
      await rpc(supabase, "delete_room_file", { p_file: f.id });
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Notes, past questions and slides. Students are told when you add a file, and they can ask the AI about it.</p>
        <div>
          <input ref={input} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
          <Button onClick={() => input.current?.click()} disabled={busy !== null}>
            {busy === "upload" ? "Uploading…" : "Add files"}
          </Button>
        </div>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!files.length ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">No files yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{f.name}</p>
                <p className="text-xs text-muted">
                  {size(f.size_bytes)} · {new Date(f.created_at).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" className="h-9" onClick={() => open(f)}>
                  Open
                </Button>
                <Button variant="ghost" className="h-9" disabled={busy !== null} onClick={() => remove(f)}>
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
