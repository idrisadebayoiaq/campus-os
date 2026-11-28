"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { draftQuizFromText, messageOf, rpc, type DraftQuestion } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type Settings = {
  title: string;
  instructions: string;
  duration_min: number;
  attempts_allowed: number;
  show_answers: "immediately" | "after_close" | "never";
  pass_mark: number;
  shuffle: boolean;
  block_screenshots: boolean;
  open_at: string;
  close_at: string;
};

const selectClass = "h-11 w-full rounded-2xl border border-border bg-bg px-3 text-sm";
const areaClass = "w-full rounded-2xl border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent";
const LETTERS = ["a", "b", "c", "d", "e", "f"];

function blank(): DraftQuestion {
  return {
    kind: "mcq",
    body: "",
    options: [
      { id: "a", text: "" },
      { id: "b", text: "" },
      { id: "c", text: "" },
      { id: "d", text: "" },
    ],
    answer: ["a"],
    points: 1,
    explanation: "",
  };
}

function toLocalInput(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function QuizBuilder({
  roomId,
  quizId,
  initial,
  initialQuestions,
}: {
  roomId: string;
  quizId?: string;
  initial?: Partial<Settings> & { open_at?: string | null; close_at?: string | null };
  initialQuestions?: DraftQuestion[];
}) {
  const router = useRouter();
  const [s, setS] = useState<Settings>({
    title: initial?.title ?? "",
    instructions: initial?.instructions ?? "",
    duration_min: initial?.duration_min ?? 20,
    attempts_allowed: initial?.attempts_allowed ?? 1,
    show_answers: initial?.show_answers ?? "after_close",
    pass_mark: initial?.pass_mark ?? 50,
    shuffle: initial?.shuffle ?? true,
    block_screenshots: initial?.block_screenshots ?? true,
    open_at: toLocalInput(initial?.open_at),
    close_at: toLocalInput(initial?.close_at),
  });
  const [questions, setQuestions] = useState<DraftQuestion[]>(initialQuestions?.length ? initialQuestions : [blank()]);
  const [notes, setNotes] = useState("");
  const [count, setCount] = useState(8);
  const [busy, setBusy] = useState<"save" | "ai" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

  const setQ = (i: number, patch: Partial<DraftQuestion>) => setQuestions((all) => all.map((q, k) => (k === i ? { ...q, ...patch } : q)));

  function changeKind(i: number, kind: DraftQuestion["kind"]) {
    if (kind === "truefalse") setQ(i, { kind, options: [{ id: "true", text: "True" }, { id: "false", text: "False" }], answer: ["true"] });
    else if (kind === "short") setQ(i, { kind, options: [], answer: [""] });
    else {
      const q = questions[i];
      const options = q.options.length >= 2 && q.kind !== "truefalse" ? q.options : blank().options;
      setQ(i, { kind, options, answer: [options[0].id] });
    }
  }

  async function draft() {
    setBusy("ai");
    setError(null);
    try {
      const r = await draftQuizFromText(createClient(), notes, count);
      const drafted: DraftQuestion[] = (r.questions ?? []).map((q) => ({
        kind: q.kind === "truefalse" ? "truefalse" : "mcq",
        body: q.body,
        options: q.kind === "truefalse" ? [{ id: "true", text: "True" }, { id: "false", text: "False" }] : q.options,
        answer: q.kind === "truefalse" ? [q.answer?.[0] === "f" || q.answer?.[0] === "false" ? "false" : "true"] : q.answer,
        points: q.points || 1,
        explanation: q.explanation || "",
      }));
      setQuestions((all) => [...all.filter((q) => q.body.trim()), ...drafted]);
      setAiOpen(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    setError(null);
    try {
      const supabase = createClient();
      const saved = await rpc<{ id: string }>(supabase, "save_quiz", {
        p_room: roomId,
        p_quiz: quizId ?? null,
        p: {
          ...s,
          open_at: s.open_at ? new Date(s.open_at).toISOString() : null,
          close_at: s.close_at ? new Date(s.close_at).toISOString() : null,
          questions: questions.map((q) => ({
            kind: q.kind,
            body: q.body,
            options: q.options,
            answer: q.answer,
            points: q.points,
            explanation: q.explanation,
          })),
        },
      });
      void saved;
      router.push(`/rooms/${roomId}?tab=quizzes`);
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-8">
      <section className="space-y-4 rounded-3xl border border-border p-5 sm:p-6">
        <h2 className="text-lg font-semibold">Quiz settings</h2>
        <Field label="Title">
          <Input value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} placeholder="Week 3 check-in" />
        </Field>
        <Field label="Instructions (optional)">
          <textarea value={s.instructions} onChange={(e) => setS({ ...s, instructions: e.target.value })} rows={2} className={areaClass} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Time allowed (minutes)">
            <Input type="number" min={1} max={240} value={s.duration_min} onChange={(e) => setS({ ...s, duration_min: Number(e.target.value) })} />
          </Field>
          <Field label="Attempts allowed">
            <Input type="number" min={1} max={5} value={s.attempts_allowed} onChange={(e) => setS({ ...s, attempts_allowed: Number(e.target.value) })} />
          </Field>
          <Field label="Pass mark (%)">
            <Input type="number" min={0} max={100} value={s.pass_mark} onChange={(e) => setS({ ...s, pass_mark: Number(e.target.value) })} />
          </Field>
          <Field label="Show correct answers">
            <select value={s.show_answers} onChange={(e) => setS({ ...s, show_answers: e.target.value as Settings["show_answers"] })} className={selectClass}>
              <option value="after_close">After the quiz closes</option>
              <option value="immediately">Right after each attempt</option>
              <option value="never">Never</option>
            </select>
          </Field>
          <Field label="Opens (optional)">
            <Input type="datetime-local" value={s.open_at} onChange={(e) => setS({ ...s, open_at: e.target.value })} />
          </Field>
          <Field label="Closes (optional)">
            <Input type="datetime-local" value={s.close_at} onChange={(e) => setS({ ...s, close_at: e.target.value })} />
          </Field>
        </div>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={s.shuffle} onChange={(e) => setS({ ...s, shuffle: e.target.checked })} /> Shuffle questions for each student
        </label>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={s.block_screenshots} onChange={(e) => setS({ ...s, block_screenshots: e.target.checked })} /> Block screenshots and flag students who leave the app
        </label>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Questions ({questions.length})</h2>
          <Button variant="secondary" onClick={() => setAiOpen((v) => !v)}>
            Draft with AI
          </Button>
        </div>

        {aiOpen ? (
          <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
            <p className="text-sm text-muted">Paste your notes and the AI drafts questions. Always read them before you save.</p>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={6} className={areaClass} placeholder="Paste at least a paragraph of notes" />
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm">
                Questions
                <Input type="number" min={3} max={25} value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-20" />
              </label>
              <Button onClick={draft} disabled={busy !== null || notes.trim().length < 80}>
                {busy === "ai" ? "Drafting…" : "Draft questions"}
              </Button>
            </div>
          </div>
        ) : null}

        {questions.map((q, i) => (
          <div key={i} className="space-y-3 rounded-2xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">Question {i + 1}</p>
              <div className="flex items-center gap-2">
                <select value={q.kind} onChange={(e) => changeKind(i, e.target.value as DraftQuestion["kind"])} className="h-9 rounded-xl border border-border bg-bg px-2 text-sm">
                  <option value="mcq">One right answer</option>
                  <option value="multi">Several right answers</option>
                  <option value="truefalse">True or false</option>
                  <option value="short">Short answer</option>
                </select>
                <label className="flex items-center gap-1 text-xs text-muted">
                  Points
                  <input type="number" min={1} value={q.points} onChange={(e) => setQ(i, { points: Number(e.target.value) || 1 })} className="h-9 w-16 rounded-xl border border-border bg-bg px-2 text-sm text-fg" />
                </label>
                <button type="button" onClick={() => setQuestions((all) => all.filter((_, k) => k !== i))} className="text-xs text-muted underline" disabled={questions.length === 1}>
                  Remove
                </button>
              </div>
            </div>
            <textarea value={q.body} onChange={(e) => setQ(i, { body: e.target.value })} rows={2} className={areaClass} placeholder="Write the question" />

            {q.kind === "mcq" || q.kind === "multi" ? (
              <div className="space-y-2">
                {q.options.map((o, k) => {
                  const right = q.answer.includes(o.id);
                  return (
                    <div key={o.id} className="flex items-center gap-2">
                      <input
                        type={q.kind === "mcq" ? "radio" : "checkbox"}
                        name={`q-${i}`}
                        checked={right}
                        onChange={() =>
                          setQ(i, {
                            answer: q.kind === "mcq" ? [o.id] : right ? q.answer.filter((a) => a !== o.id) : [...q.answer, o.id],
                          })
                        }
                      />
                      <span className="w-5 text-xs uppercase text-muted">{o.id}</span>
                      <Input value={o.text} onChange={(e) => setQ(i, { options: q.options.map((x, j) => (j === k ? { ...x, text: e.target.value } : x)) })} placeholder={`Option ${o.id.toUpperCase()}`} />
                    </div>
                  );
                })}
                {q.options.length < 6 ? (
                  <button type="button" className="text-xs text-muted underline" onClick={() => setQ(i, { options: [...q.options, { id: LETTERS[q.options.length], text: "" }] })}>
                    Add an option
                  </button>
                ) : null}
                <p className="text-xs text-muted">Tick the correct {q.kind === "mcq" ? "answer" : "answers"}.</p>
              </div>
            ) : null}
            {q.kind === "truefalse" ? (
              <div className="flex gap-4 text-sm">
                {["true", "false"].map((v) => (
                  <label key={v} className="flex items-center gap-2">
                    <input type="radio" name={`q-${i}`} checked={q.answer[0] === v} onChange={() => setQ(i, { answer: [v] })} /> {v === "true" ? "True" : "False"}
                  </label>
                ))}
              </div>
            ) : null}
            {q.kind === "short" ? (
              <Field label="Accepted answer (matched ignoring capital letters)">
                <Input value={q.answer[0] ?? ""} onChange={(e) => setQ(i, { answer: [e.target.value] })} />
              </Field>
            ) : null}
            <Input value={q.explanation} onChange={(e) => setQ(i, { explanation: e.target.value })} placeholder="Explanation shown with the answer (optional)" />
          </div>
        ))}
        <Button variant="secondary" onClick={() => setQuestions((all) => [...all, blank()])}>
          Add a question
        </Button>
      </section>

      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <div className="flex gap-3">
        <Button onClick={save} disabled={busy !== null}>
          {busy === "save" ? "Saving…" : "Save quiz"}
        </Button>
        <Button variant="ghost" onClick={() => router.push(`/rooms/${roomId}?tab=quizzes`)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
