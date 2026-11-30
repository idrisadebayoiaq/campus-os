import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, View } from "react-native";
import { Group, ListRow, Notice, PageShell, Panel, Pill } from "@/src/components/page";
import { Button, Input, AppText } from "@/src/components/ui";
import { errorText, formatWhen, rpc } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { celebrateWin } from "@/src/lib/win";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Quiz = {
  id: string;
  room_id: string;
  title: string;
  instructions: string;
  status: "draft" | "scheduled" | "live" | "closed";
  open_at: string | null;
  close_at: string | null;
  duration_min: number;
  attempts_allowed: number;
  show_answers: string;
  pass_mark: number;
};
type Question = { id: string; kind: "mcq" | "multi" | "truefalse" | "short"; body: string; options: { id: string; text: string }[]; points: number };
type Started = {
  attempt_id: string;
  deadline_at: string;
  server_now: string;
  title: string;
  instructions: string;
  block_screenshots: boolean;
  saved: Record<string, string[] | string>;
  questions: Question[];
};
type Row = { rank: number; user_id: string; name: string; score: number; max_score: number; seconds: number; attempts: number };
type ReviewItem = { id: string; body: string; kind: string; options: { id: string; text: string }[]; points: number; mine: string[] | string | null; answer?: string[]; explanation?: string };

// Screenshot blocking needs a native module that ships with the 1.2 app. Older builds skip it.
function screenGuard() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("expo-screen-capture") as { preventScreenCaptureAsync: (k?: string) => Promise<void>; allowScreenCaptureAsync: (k?: string) => Promise<void> };
    return mod;
  } catch {
    return null;
  }
}

export default function QuizScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Started | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[] | string>>({});
  const [idx, setIdx] = useState(0);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ score: number; max: number; passed?: boolean } | null>(null);
  const [board, setBoard] = useState<Row[] | null>(null);
  const [review, setReview] = useState<{ items: ReviewItem[]; show_answers: boolean; score: number; max: number } | null>(null);
  const [myAttempt, setMyAttempt] = useState<string | null>(null);
  const [used, setUsed] = useState(0);
  const offset = useRef(0);
  const deadline = useRef(0);
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const submitting = useRef(false);

  const load = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }
    const { data } = await supabase
      .from("room_quizzes")
      .select("id, room_id, title, instructions, status, open_at, close_at, duration_min, attempts_allowed, show_answers, pass_mark")
      .eq("id", id)
      .maybeSingle();
    setQuiz((data as Quiz | null) ?? null);
    const { data: att } = await supabase
      .from("room_quiz_attempts")
      .select("id, status, submitted_at")
      .eq("quiz_id", id)
      .order("started_at", { ascending: false });
    const rows = att ?? [];
    setUsed(rows.filter((a) => a.status === "submitted").length);
    setMyAttempt((rows.find((a) => a.status === "submitted")?.id as string | undefined) ?? null);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Countdown, from the server's clock so a wrong phone clock cannot help.
  useEffect(() => {
    if (!session || result) return;
    const t = setInterval(() => {
      const secs = Math.max(0, Math.floor((deadline.current - (Date.now() + offset.current)) / 1000));
      setLeft(secs);
      if (secs <= 0 && !submitting.current) void finish(true);
    }, 500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, result]);

  // Block screenshots and note when the student leaves the app.
  useEffect(() => {
    if (!session || result) return;
    const guard = session.block_screenshots ? screenGuard() : null;
    void guard?.preventScreenCaptureAsync("quiz");
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") void supabase.rpc("quiz_flag", { p_attempt: session.attempt_id, p_reason: "left_app" }).then(() => undefined);
    });
    return () => {
      sub.remove();
      void guard?.allowScreenCaptureAsync("quiz");
    };
  }, [session, result]);

  // Save a little after every answer.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function setAnswer(q: Question, value: string[] | string) {
    const next = { ...answersRef.current, [q.id]: value };
    setAnswers(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      if (session) void supabase.rpc("quiz_save", { p_attempt: session.attempt_id, p_answers: next }).then(() => undefined);
    }, 600);
  }

  async function start() {
    setBusy(true);
    try {
      const s = await rpc<Started>("quiz_start", { p_quiz: id });
      offset.current = new Date(s.server_now).getTime() - Date.now();
      deadline.current = new Date(s.deadline_at).getTime();
      setAnswers(s.saved ?? {});
      setIdx(0);
      setSession(s);
      setLeft(Math.max(0, Math.floor((deadline.current - (Date.now() + offset.current)) / 1000)));
    } catch (e) {
      toast.error("Couldn't start", errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function finish(auto = false) {
    if (!session || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const r = await rpc<{ score: number; max: number; passed?: boolean }>("quiz_submit", { p_attempt: session.attempt_id, p_answers: answersRef.current });
      setResult(r);
      setMyAttempt(session.attempt_id);
      if (auto) toast.info("Time is up", "Your answers were submitted.");
      if (r.max > 0 && (r.passed ?? r.score / r.max >= 0.5)) celebrateWin("quiz", { title: `Quiz done: ${r.score}/${r.max}` });
      void loadBoard();
      await load();
    } catch (e) {
      submitting.current = false;
      toast.error("Couldn't submit", errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function loadBoard() {
    try {
      setBoard(await rpc<Row[]>("quiz_leaderboard", { p_quiz: id }));
    } catch {
      setBoard(null);
    }
  }

  async function openReview() {
    if (!myAttempt) return;
    try {
      const r = await rpc<{ items: ReviewItem[]; show_answers: boolean; score: number; max: number }>("quiz_review", { p_attempt: myAttempt });
      setReview(r);
    } catch (e) {
      toast.error("Couldn't load your answers", errorText(e));
    }
  }

  useEffect(() => {
    if (quiz && myAttempt && !session) void loadBoard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiz?.id, myAttempt]);

  if (loading) return <PageShell title="Quiz" loading>{null}</PageShell>;
  if (!quiz) return <PageShell title="Quiz"><Notice tone="danger">This quiz is not available.</Notice></PageShell>;

  /* ---------- taking the quiz ---------- */
  if (session && !result) {
    const q = session.questions[idx];
    const current = answers[q.id];
    const picked = Array.isArray(current) ? current : current ? [String(current)] : [];
    const mm = String(Math.floor(left / 60)).padStart(2, "0");
    const ss = String(left % 60).padStart(2, "0");
    const answered = session.questions.filter((x) => {
      const a = answers[x.id];
      return Array.isArray(a) ? a.length > 0 : !!a;
    }).length;
    return (
      <PageShell
        title={session.title}
        subtitle={`Question ${idx + 1} of ${session.questions.length}`}
        onBack={() =>
          notify("Leave the quiz?", "The timer keeps running. You can come back until time runs out.", [
            { text: "Stay", style: "cancel" },
            { text: "Leave", onPress: () => void load().then(() => setSession(null)) },
          ])
        }
        right={<Pill label={`${mm}:${ss}`} tone={left < 60 ? "danger" : "neutral"} />}
        footer={
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="Back" variant="secondary" disabled={idx === 0} onPress={() => setIdx(idx - 1)} style={{ flex: 1 }} />
            {idx < session.questions.length - 1 ? (
              <Button title="Next" onPress={() => setIdx(idx + 1)} style={{ flex: 1 }} />
            ) : (
              <Button
                title={`Submit (${answered}/${session.questions.length})`}
                loading={busy}
                onPress={() =>
                  notify("Submit your answers?", answered < session.questions.length ? `You left ${session.questions.length - answered} unanswered.` : "You cannot change them after this.", [
                    { text: "Keep going", style: "cancel" },
                    { text: "Submit", onPress: () => void finish() },
                  ])
                }
                style={{ flex: 1 }}
              />
            )}
          </View>
        }
      >
        <AppText size={18} weight="700">
          {q.body}
        </AppText>
        {q.kind === "multi" ? <AppText muted size={12}>Choose all that apply</AppText> : null}
        {q.kind === "short" ? (
          <Input
            value={typeof current === "string" ? current : (picked[0] ?? "")}
            onChangeText={(t) => setAnswer(q, t)}
            placeholder="Type your answer"
            autoCapitalize="none"
          />
        ) : (
          <View style={{ gap: 10 }}>
            {q.options.map((o) => {
              const on = picked.includes(o.id);
              return (
                <Pressable
                  key={o.id}
                  onPress={() => {
                    if (q.kind === "multi") setAnswer(q, on ? picked.filter((x) => x !== o.id) : [...picked, o.id]);
                    else setAnswer(q, [o.id]);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    padding: 14,
                    borderRadius: radii.md,
                    backgroundColor: on ? colors.accentSoft : colors.surface,
                    borderWidth: 1.5,
                    borderColor: on ? colors.accent : "transparent",
                  }}
                >
                  <Ionicons
                    name={q.kind === "multi" ? (on ? "checkbox" : "square-outline") : on ? "radio-button-on" : "radio-button-off"}
                    size={22}
                    color={on ? colors.accent : colors.muted}
                  />
                  <AppText style={{ flex: 1 }}>{o.text}</AppText>
                </Pressable>
              );
            })}
          </View>
        )}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
          {session.questions.map((x, i) => {
            const a = answers[x.id];
            const done = Array.isArray(a) ? a.length > 0 : !!a;
            return (
              <Pressable
                key={x.id}
                onPress={() => setIdx(i)}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 17,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: i === idx ? colors.accent : done ? colors.soft : colors.surface,
                }}
              >
                <AppText size={12} weight="700" style={i === idx ? { color: colors.onAccent } : undefined}>
                  {i + 1}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </PageShell>
    );
  }

  /* ---------- review ---------- */
  if (review) {
    return (
      <PageShell title="Your answers" subtitle={`${review.score}/${review.max}`} onBack={() => setReview(null)}>
        {!review.show_answers ? <Notice icon="eye-off-outline">The tutor will show the right answers later.</Notice> : null}
        {review.items.map((it, i) => {
          const mine = Array.isArray(it.mine) ? it.mine : it.mine ? [String(it.mine)] : [];
          const right = it.answer ? it.answer.map(String) : null;
          const good = right ? mine.length === right.length && mine.every((m) => right.includes(m)) : null;
          const label = (ids: string[]) => ids.map((x) => it.options?.find((o) => o.id === x)?.text ?? x).join(", ") || "No answer";
          return (
            <Panel key={it.id}>
              <AppText weight="700">
                {i + 1}. {it.body}
              </AppText>
              <AppText size={14} style={{ color: good === null ? colors.fg : good ? colors.success : colors.danger }}>
                You: {label(mine)}
              </AppText>
              {right && !good ? <AppText size={14} style={{ color: colors.success }}>Answer: {label(right)}</AppText> : null}
              {it.explanation ? <AppText muted size={13}>{it.explanation}</AppText> : null}
            </Panel>
          );
        })}
      </PageShell>
    );
  }

  /* ---------- results or intro ---------- */
  const canStart = quiz.status === "live" && used < quiz.attempts_allowed && !(quiz.close_at && new Date(quiz.close_at) <= new Date());
  return (
    <PageShell title={quiz.title} subtitle={quiz.status === "closed" ? "Closed" : quiz.status === "live" ? "Open now" : `Opens ${formatWhen(quiz.open_at)}`}>
      {result ? (
        <Panel>
          <AppText size={13} muted>
            Your score
          </AppText>
          <AppText size={36} weight="700">
            {result.score}/{result.max}
          </AppText>
          {result.passed != null ? <Pill label={result.passed ? "Passed" : "Not passed"} tone={result.passed ? "success" : "warn"} /> : null}
        </Panel>
      ) : null}
      {!result ? (
        <Panel>
          {quiz.instructions ? <AppText>{quiz.instructions}</AppText> : null}
          <AppText muted size={13}>
            {quiz.duration_min} min · {quiz.attempts_allowed} attempt{quiz.attempts_allowed === 1 ? "" : "s"} · {used} used
          </AppText>
        </Panel>
      ) : null}
      {canStart && !result ? <Button title={used ? "Try again" : "Start quiz"} loading={busy} onPress={start} /> : null}
      {myAttempt ? <Button title="See my answers" variant="secondary" onPress={openReview} /> : null}

      {board && board.length ? (
        <>
          <AppText weight="700" size={17}>
            Leaderboard
          </AppText>
          <Group>
            {board.slice(0, 20).map((r) => (
              <ListRow key={r.user_id} title={`${r.rank}. ${r.name}`} subtitle={`${Math.floor(r.seconds / 60)}m ${r.seconds % 60}s`} value={`${r.score}/${r.max_score}`} />
            ))}
          </Group>
        </>
      ) : quiz.status === "live" && !myAttempt ? null : !myAttempt && quiz.status === "closed" ? (
        <Notice icon="information-circle-outline">You did not take this quiz, so the results are hidden.</Notice>
      ) : (
        loading && <ActivityIndicator color={colors.fg} />
      )}
    </PageShell>
  );
}
