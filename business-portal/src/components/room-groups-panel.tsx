"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { messageOf, rpc } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type Group = { id: string; name: string; description: string; max_members: number };

export function RoomGroupsPanel({ roomId, groups, sizes, membersCanGroup }: { roomId: string; groups: Group[]; sizes: Record<string, number>; membersCanGroup: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [max, setMax] = useState(12);
  const [allow, setAllow] = useState(membersCanGroup);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supabase = createClient();

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <label className="flex items-start gap-3 rounded-2xl border border-border bg-surface p-4 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={allow}
          disabled={busy !== null}
          onChange={(e) => {
            setAllow(e.target.checked);
            void run("allow", async () => void (await rpc(supabase, "set_room_members_can_group", { p_room: roomId, p_on: e.target.checked })));
          }}
        />
        <span>
          <span className="font-medium">Let students start their own groups</span>
          <span className="block text-muted">Each group gets its own chat inside the room.</span>
        </span>
      </label>

      <section className="space-y-4 rounded-3xl border border-border p-5 sm:p-6">
        <h2 className="text-lg font-semibold">New group</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Group A: Algebra" maxLength={60} />
          </Field>
          <Field label="Most people">
            <Input type="number" min={2} max={100} value={max} onChange={(e) => setMax(Number(e.target.value))} />
          </Field>
        </div>
        <Field label="What it is for (optional)">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Button
          disabled={busy !== null || name.trim().length < 2}
          onClick={() =>
            run("create", async () => {
              await rpc(supabase, "create_room_group", { p_room: roomId, p_name: name, p_description: description, p_max: max });
              setName("");
              setDescription("");
            })
          }
        >
          {busy === "create" ? "Creating…" : "Create group"}
        </Button>
      </section>

      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!groups.length ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">No groups yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {groups.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="font-medium">{g.name}</p>
                <p className="text-xs text-muted">
                  {sizes[g.id] ?? 0} / {g.max_members} students{g.description ? ` · ${g.description}` : ""}
                </p>
              </div>
              <Button variant="ghost" className="h-9" disabled={busy !== null} onClick={() => confirm(`Delete ${g.name}? Its chat is removed.`) && run(g.id, async () => void (await rpc(supabase, "delete_room_group", { p_group: g.id })))}>
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
