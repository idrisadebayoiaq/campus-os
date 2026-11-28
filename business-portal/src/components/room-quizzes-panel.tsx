"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui";
import { messageOf, rpc, when } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type Quiz = { id: string; title: string; status: "draft" | "scheduled" | "live" | "closed"; open_at: string | null; close_at: string | null; duration_min: number; attempts_allowed: number; pass_mark: number };
type Row = { rank: number; user_id: string; name: string; score: number; max_score: number; seconds: number; attempts: number; flags: number };

export function RoomQuizzesPanel({ roomId, quizzes }: { roomId: string; quizzes: Quiz[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<{ id: string; rows: Row[] } | null>(null);
  const supabase = createClient();

  async function setStatus(q: Quiz, status: string) {
    setBusy(q.id);
    setError(null);
    try {
      await rpc(supabase, "set_quiz_status", { p_quiz: q.id, p_status: status });
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  async function showResults(q: Quiz) {
    if (results?.id === q.id) {
      setResults(null);
      return;
    }
    setBusy(q.id);
    setError(null);
    try {
      const rows = await rpc<Row[]>(supabase, "quiz_leaderboard", { p_quiz: q.id });
      setResults({ id: q.id, rows: rows ?? [] });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Timed quizzes with automatic marking. You can draft questions from your notes with AI.</p>
        <ButtonLink href={`/rooms/${roomId}/quizzes/new`}>New quiz</ButtonLink>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!quizzes.length ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">No quizzes yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {quizzes.map((q) => (
            <li key={q.id} className="space-y-3 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-medium">
                    {q.title} <span className="ml-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold capitalize">{q.status}</span>
                  </p>
                  <p className="text-xs text-muted">
                    {q.duration_min} min · {q.attempts_allowed} attempt{q.attempts_allowed === 1 ? "" : "s"} · pass mark {q.pass_mark}%
                    {q.open_at ? ` · opens ${when(q.open_at)}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {q.status === "draft" || q.status === "scheduled" ? (
                    <>
                      <Link href={`/rooms/${roomId}/quizzes/${q.id}`} className="inline-flex h-9 items-center rounded-full border border-border px-4 text-sm font-medium hover:bg-surface">
                        Edit
                      </Link>
                      <Button className="h-9" disabled={busy !== null} onClick={() => setStatus(q, "live")}>
                        Open now
                      </Button>
                    </>
                  ) : null}
                  {q.status === "live" ? (
                    <Button variant="secondary" className="h-9" disabled={busy !== null} onClick={() => confirm("Close this quiz? Anyone still writing is submitted.") && setStatus(q, "closed")}>
                      Close quiz
                    </Button>
                  ) : null}
                  {q.status !== "draft" ? (
                    <Button variant="ghost" className="h-9" disabled={busy !== null} onClick={() => showResults(q)}>
                      {results?.id === q.id ? "Hide results" : "Results"}
                    </Button>
                  ) : null}
                </div>
              </div>
              {results?.id === q.id ? (
                results.rows.length ? (
                  <div className="overflow-x-auto rounded-xl bg-surface">
                    <table className="w-full text-left text-sm">
                      <thead className="text-xs text-muted">
                        <tr>
                          <th className="px-3 py-2">#</th>
                          <th className="px-3 py-2">Student</th>
                          <th className="px-3 py-2">Score</th>
                          <th className="px-3 py-2">Time</th>
                          <th className="px-3 py-2">Flags</th>
                        </tr>
                      </thead>
                      <tbody>
                        {results.rows.map((r) => (
                          <tr key={r.user_id} className="border-t border-border">
                            <td className="px-3 py-2">{r.rank}</td>
                            <td className="px-3 py-2">{r.name}</td>
                            <td className="px-3 py-2">
                              {Number(r.score)} / {Number(r.max_score)} ({Math.round((Number(r.score) / Math.max(1, Number(r.max_score))) * 100)}%)
                            </td>
                            <td className="px-3 py-2">{Math.floor(r.seconds / 60)}m {r.seconds % 60}s</td>
                            <td className="px-3 py-2">{r.flags ? `${r.flags} (left the app)` : "-"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-sm text-muted">Nobody has finished this quiz yet.</p>
                )
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
