"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { messageOf, rpc } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type Debate = {
  id: string;
  title: string;
  motion: string;
  status: "draft" | "live" | "voting" | "closed";
  turn_seconds: number;
  rounds: number;
  votes_for: number;
  votes_against: number;
  winner: "for" | "against" | "tie" | null;
  summary: string | null;
};
type Speaker = { debate_id: string; user_id: string; side: "for" | "against" };
type Member = { user_id: string; name: string };

const areaClass = "w-full rounded-2xl border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent";

export function RoomDebatesPanel({ roomId, debates, speakers, members }: { roomId: string; debates: Debate[]; speakers: Speaker[]; members: Member[] }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [motion, setMotion] = useState("");
  const [title, setTitle] = useState("");
  const [turn, setTurn] = useState(120);
  const [rounds, setRounds] = useState(2);
  const [sides, setSides] = useState<Record<string, "for" | "against" | undefined>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supabase = createClient();
  const nameOf = (id: string) => members.find((m) => m.user_id === id)?.name ?? "Student";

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

  async function create() {
    const list = Object.entries(sides)
      .filter(([, side]) => side)
      .map(([user_id, side]) => ({ user_id, side }));
    await run("create", async () => {
      await rpc(supabase, "save_debate", { p_room: roomId, p_debate: null, p: { title, motion, turn_seconds: turn, rounds, speakers: list } });
      setCreating(false);
      setMotion("");
      setTitle("");
      setSides({});
    });
  }

  async function aiSummary(d: Debate) {
    await run(`sum-${d.id}`, async () => {
      const { data, error: fnErr } = await supabase.functions.invoke("campus-ai", { body: { action: "debate_summary", debate_id: d.id } });
      if (fnErr) {
        let message = "The AI is not available right now.";
        try {
          const ctx = (fnErr as { context?: Response }).context;
          const j = ctx ? await ctx.json() : null;
          if (j?.error) message = String(j.error);
        } catch {
          /* keep default */
        }
        throw new Error(message);
      }
      if (data?.error) throw new Error(String(data.error));
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Pick a motion and two sides. Speakers get timed turns, and everyone else votes at the end.</p>
        <Button onClick={() => setCreating((v) => !v)}>{creating ? "Close" : "New debate"}</Button>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}

      {creating ? (
        <section className="space-y-4 rounded-3xl border border-border p-5 sm:p-6">
          <Field label="Motion">
            <textarea value={motion} onChange={(e) => setMotion(e.target.value)} rows={2} className={areaClass} placeholder="This house believes that exams should be open book" />
          </Field>
          <Field label="Short title (optional)">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Seconds per turn">
              <Input type="number" min={30} max={600} value={turn} onChange={(e) => setTurn(Number(e.target.value))} />
            </Field>
            <Field label="Rounds">
              <Input type="number" min={1} max={5} value={rounds} onChange={(e) => setRounds(Number(e.target.value))} />
            </Field>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Speakers</p>
            {!members.length ? <p className="text-sm text-muted">Students appear here once they join the room.</p> : null}
            {members.map((m) => (
              <div key={m.user_id} className="flex items-center justify-between gap-3 rounded-xl bg-surface px-3 py-2 text-sm">
                <span>{m.name}</span>
                <div className="flex gap-1">
                  {(["for", "against"] as const).map((side) => (
                    <button
                      key={side}
                      type="button"
                      onClick={() => setSides((s) => ({ ...s, [m.user_id]: s[m.user_id] === side ? undefined : side }))}
                      className={`rounded-full px-3 py-1 text-xs font-medium ${sides[m.user_id] === side ? "bg-accent text-on-accent" : "border border-border"}`}
                    >
                      {side === "for" ? "For" : "Against"}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <Button onClick={create} disabled={busy !== null || motion.trim().length < 8}>
            {busy === "create" ? "Saving…" : "Save debate"}
          </Button>
        </section>
      ) : null}

      {!debates.length ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">No debates yet.</p>
      ) : (
        <ul className="space-y-3">
          {debates.map((d) => {
            const mine = speakers.filter((s) => s.debate_id === d.id);
            return (
              <li key={d.id} className="space-y-3 rounded-2xl border border-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{d.title}</p>
                    <p className="text-sm text-muted">{d.motion}</p>
                    <p className="mt-1 text-xs text-muted">
                      {d.rounds} round{d.rounds === 1 ? "" : "s"} · {d.turn_seconds}s turns · For: {mine.filter((s) => s.side === "for").map((s) => nameOf(s.user_id)).join(", ") || "-"} · Against:{" "}
                      {mine.filter((s) => s.side === "against").map((s) => nameOf(s.user_id)).join(", ") || "-"}
                    </p>
                  </div>
                  <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold capitalize">{d.status}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {d.status === "draft" ? (
                    <Button className="h-9" disabled={busy !== null} onClick={() => run(`start-${d.id}`, async () => void (await rpc(supabase, "debate_start", { p_debate: d.id })))}>
                      Start debate
                    </Button>
                  ) : null}
                  {d.status === "live" ? (
                    <>
                      <Button className="h-9" disabled={busy !== null} onClick={() => run(`next-${d.id}`, async () => void (await rpc(supabase, "debate_next", { p_debate: d.id })))}>
                        Next speaker
                      </Button>
                      <Button variant="ghost" className="h-9" disabled={busy !== null} onClick={() => confirm("End the debate now?") && run(`close-${d.id}`, async () => void (await rpc(supabase, "debate_close", { p_debate: d.id })))}>
                        End debate
                      </Button>
                    </>
                  ) : null}
                  {d.status === "voting" ? (
                    <Button className="h-9" disabled={busy !== null} onClick={() => run(`close-${d.id}`, async () => void (await rpc(supabase, "debate_close", { p_debate: d.id })))}>
                      Close voting
                    </Button>
                  ) : null}
                  {d.status === "closed" ? (
                    <Button variant="secondary" className="h-9" disabled={busy !== null} onClick={() => aiSummary(d)}>
                      {busy === `sum-${d.id}` ? "Writing…" : d.summary ? "Rewrite summary with AI" : "Summarise with AI"}
                    </Button>
                  ) : null}
                </div>
                {d.status === "voting" || d.status === "closed" ? (
                  <p className="text-sm">
                    Votes: For {d.votes_for} · Against {d.votes_against}
                    {d.winner ? ` · ${d.winner === "tie" ? "Tie" : d.winner === "for" ? "For wins" : "Against wins"}` : ""}
                  </p>
                ) : null}
                {d.summary ? <p className="whitespace-pre-wrap rounded-xl bg-surface p-3 text-sm">{d.summary}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
