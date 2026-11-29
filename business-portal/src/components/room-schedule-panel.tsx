"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { WEEKDAYS, messageOf, rpc, when } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type Slot = { id?: string; title: string; weekday: number | null; on_date: string | null; start_time: string; duration_min: number; mode: "voice" | "video" };
type Session = { id: string; title: string; mode: string; scheduled_at: string; ends_at: string; status: string; room_name?: string | null; join_url: string | null; notes: string | null };

const WEB = (process.env.NEXT_PUBLIC_STUDENT_WEB_URL || "https://campusos-stud.vercel.app").replace(/\/$/, "");
const selectClass = "h-11 w-full rounded-2xl border border-border bg-bg px-3 text-sm";

function liveHref(s: { room_name?: string | null; mode: string; join_url?: string | null }) {
  if (s.join_url && s.join_url.startsWith("/")) return `${WEB}${s.join_url}`;
  if (s.room_name) return `${WEB}/live/${encodeURIComponent(s.room_name)}?mode=${s.mode === "voice" ? "voice" : "video"}`;
  return s.join_url || null;
}

export function RoomSchedulePanel({ roomId, published, schedule, sessions }: { roomId: string; published: boolean; schedule: Slot[]; sessions: Session[] }) {
  const router = useRouter();
  const [slots, setSlots] = useState<Slot[]>(schedule.map((s) => ({ ...s, start_time: String(s.start_time).slice(0, 5) })));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oneOff, setOneOff] = useState({ title: "", at: "", minutes: "60", mode: "video" });
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");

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
        {!upcoming.length ? <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-8 text-center text-sm text-muted">No classes scheduled.</p> : null}
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {upcoming.map((s) => {
            const openUrl = liveHref(s);
            return (
              <li key={s.id} className="space-y-3 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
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
                            const row = await rpc<{ room_name?: string; mode?: string; join_url: string | null }>(supabase, "start_room_session", { p_session: s.id });
                            const url = liveHref({ room_name: row.room_name ?? s.room_name, mode: row.mode ?? s.mode, join_url: row.join_url });
                            if (url) window.open(url, "_blank", "noopener");
                          })
                        }
                      >
                        {busy === `start-${s.id}` ? "Starting…" : "Start class"}
                      </Button>
                    ) : null}
                    {s.status === "live" ? (
                      <>
                        {openUrl ? (
                          <a href={openUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center rounded-full border border-border px-4 text-sm font-medium hover:bg-surface">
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
                          setCancellingId(cancellingId === s.id ? null : s.id);
                          setCancelReason("");
                        }}
                      >
                        Cancel
                      </Button>
                    ) : null}
                  </div>
                </div>
                {cancellingId === s.id ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface p-3">
                    <Input
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Cancellation note (optional)"
                      className="min-w-[200px] flex-1"
                    />
                    <Button
                      className="h-9"
                      disabled={busy !== null}
                      onClick={() =>
                        void run(`cancel-${s.id}`, async () => {
                          await rpc(supabase, "cancel_room_session", { p_session: s.id, p_reason: cancelReason.trim() });
                          setCancellingId(null);
                          setCancelReason("");
                        })
                      }
                    >
                      Confirm cancel
                    </Button>
                    <Button variant="ghost" className="h-9" onClick={() => setCancellingId(null)}>
                      Back
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {!published ? <p className="text-xs text-muted">Publish the room to start a class.</p> : null}
      </section>

      <section className="space-y-4 rounded-3xl border border-border p-5 sm:p-6">
        <h2 className="text-lg font-semibold">Schedule one class</h2>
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
        <h2 className="text-lg font-semibold">Weekly timetable</h2>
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
            Add weekly time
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
