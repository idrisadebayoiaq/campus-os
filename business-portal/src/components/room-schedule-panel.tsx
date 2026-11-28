"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { WEEKDAYS, messageOf, rpc, when } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type Slot = { id?: string; title: string; weekday: number | null; on_date: string | null; start_time: string; duration_min: number; mode: "voice" | "video" };
type Session = { id: string; title: string; mode: string; scheduled_at: string; ends_at: string; status: string; join_url: string | null; notes: string | null };

const selectClass = "h-11 w-full rounded-2xl border border-border bg-bg px-3 text-sm";

export function RoomSchedulePanel({ roomId, published, schedule, sessions }: { roomId: string; published: boolean; schedule: Slot[]; sessions: Session[] }) {
  const router = useRouter();
  const [slots, setSlots] = useState<Slot[]>(schedule.map((s) => ({ ...s, start_time: String(s.start_time).slice(0, 5) })));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oneOff, setOneOff] = useState({ title: "", at: "", minutes: "60", mode: "video" });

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

  const supabase = createClient();

  function update(i: number, patch: Partial<Slot>) {
    setSlots((all) => all.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  }

  const upcoming = sessions.filter((s) => s.status === "scheduled" || s.status === "live").sort((a, b) => (a.scheduled_at < b.scheduled_at ? -1 : 1));
  const past = sessions.filter((s) => s.status === "ended" || s.status === "cancelled");

  return (
    <div className="space-y-8">
      {error ? <p className="text-sm text-danger">{error}</p> : null}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Upcoming classes</h2>
        {!upcoming.length ? <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-8 text-center text-sm text-muted">No classes scheduled. Add a weekly time below or schedule one class.</p> : null}
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {upcoming.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="font-medium">
                  {s.title} {s.status === "live" ? <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-xs text-on-accent">Live</span> : null}
                </p>
                <p className="text-sm text-muted">
                  {when(s.scheduled_at)} · {s.mode}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {s.status === "scheduled" ? (
                  <Button
                    className="h-9"
                    disabled={!published || busy !== null}
                    onClick={() =>
                      run(`start-${s.id}`, async () => {
                        const row = await rpc<{ join_url: string | null }>(supabase, "start_room_session", { p_session: s.id });
                        if (row.join_url) window.open(row.join_url, "_blank", "noopener");
                      })
                    }
                  >
                    {busy === `start-${s.id}` ? "Starting…" : "Start class"}
                  </Button>
                ) : null}
                {s.status === "live" ? (
                  <>
                    {s.join_url ? (
                      <a href={s.join_url} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center rounded-full border border-border px-4 text-sm font-medium hover:bg-surface">
                        Open class
                      </a>
                    ) : null}
                    <Button className="h-9" disabled={busy !== null} onClick={() => run(`end-${s.id}`, async () => void (await rpc(supabase, "end_room_session", { p_session: s.id })))}>
                      End class
                    </Button>
                  </>
                ) : null}
                {s.status === "scheduled" ? (
                  <Button
                    variant="ghost"
                    className="h-9"
                    disabled={busy !== null}
                    onClick={() => {
                      const reason = prompt("Why is this class cancelled? Students will see it (optional).");
                      if (reason === null) return;
                      void run(`cancel-${s.id}`, async () => void (await rpc(supabase, "cancel_room_session", { p_session: s.id, p_reason: reason })));
                    }}
                  >
                    Cancel
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        {!published ? <p className="text-xs text-muted">Publish the room to start a class.</p> : null}
      </section>

      <section className="space-y-4 rounded-3xl border border-border p-5 sm:p-6">
        <div>
          <h2 className="text-lg font-semibold">Schedule one class</h2>
          <p className="text-sm text-muted">Students are told as soon as you add it.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title">
            <Input value={oneOff.title} onChange={(e) => setOneOff({ ...oneOff, title: e.target.value })} placeholder="Revision: Algebra" />
          </Field>
          <Field label="Date and time">
            <Input type="datetime-local" value={oneOff.at} onChange={(e) => setOneOff({ ...oneOff, at: e.target.value })} />
          </Field>
          <Field label="Length (minutes)">
            <Input type="number" min={10} max={360} value={oneOff.minutes} onChange={(e) => setOneOff({ ...oneOff, minutes: e.target.value })} />
          </Field>
          <Field label="Type">
            <select value={oneOff.mode} onChange={(e) => setOneOff({ ...oneOff, mode: e.target.value })} className={selectClass}>
              <option value="video">Video</option>
              <option value="voice">Voice only</option>
            </select>
          </Field>
        </div>
        <Button
          disabled={!oneOff.at || busy !== null}
          onClick={() =>
            run("one", async () => {
              await rpc(supabase, "schedule_room_session", {
                p_room: roomId,
                p_title: oneOff.title || "Class",
                p_at: new Date(oneOff.at).toISOString(),
                p_minutes: Number(oneOff.minutes || 60),
                p_mode: oneOff.mode,
              });
              setOneOff({ title: "", at: "", minutes: "60", mode: "video" });
            })
          }
        >
          {busy === "one" ? "Scheduling…" : "Schedule class"}
        </Button>
      </section>

      <section className="space-y-4 rounded-3xl border border-border p-5 sm:p-6">
        <div>
          <h2 className="text-lg font-semibold">Weekly timetable</h2>
          <p className="text-sm text-muted">Classes are created for you every week. Times are Nigerian time.</p>
        </div>
        {slots.map((s, i) => (
          <div key={i} className="grid gap-3 rounded-2xl bg-surface p-4 sm:grid-cols-5">
            <Field label="Day">
              <select value={s.weekday ?? 1} onChange={(e) => update(i, { weekday: Number(e.target.value), on_date: null })} className={selectClass}>
                {WEEKDAYS.map((d, k) => (
                  <option key={d} value={k}>
                    {d}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Start">
              <Input type="time" value={s.start_time} onChange={(e) => update(i, { start_time: e.target.value })} />
            </Field>
            <Field label="Minutes">
              <Input type="number" min={10} max={360} value={s.duration_min} onChange={(e) => update(i, { duration_min: Number(e.target.value) })} />
            </Field>
            <Field label="Title">
              <Input value={s.title} onChange={(e) => update(i, { title: e.target.value })} />
            </Field>
            <div className="flex items-end">
              <Button variant="ghost" onClick={() => setSlots((all) => all.filter((_, k) => k !== i))}>
                Remove
              </Button>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => setSlots((all) => [...all, { title: "Class", weekday: 1, on_date: null, start_time: "17:00", duration_min: 60, mode: "video" }])}>
            Add a weekly time
          </Button>
          <Button
            disabled={busy !== null}
            onClick={() =>
              run("slots", async () => {
                await rpc(supabase, "save_room_schedule", {
                  p_room: roomId,
                  p_slots: slots.map((s) => ({ title: s.title, weekday: s.weekday, start_time: s.start_time, duration_min: s.duration_min, mode: s.mode })),
                });
              })
            }
          >
            {busy === "slots" ? "Saving…" : "Save timetable"}
          </Button>
        </div>
      </section>

      {past.length ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Recent classes</h2>
          <ul className="divide-y divide-border rounded-2xl border border-border text-sm">
            {past.slice(0, 15).map((s) => (
              <li key={s.id} className="flex justify-between gap-3 px-4 py-3">
                <span>
                  {s.title} <span className="text-muted">· {when(s.scheduled_at)}</span>
                </span>
                <span className="text-muted">{s.status === "cancelled" ? "Cancelled" : "Held"}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
