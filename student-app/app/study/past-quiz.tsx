import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Panel, Pill } from "@/src/components/page";
import { AppText, Button, Screen } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { notify, toast } from "@/src/lib/feedback";
import { isNetworkError } from "@/src/lib/offline";
import {
  PQError,
  buildAnswerItems,
  clearSession,
  fetchQuestions,
  formatClock,
  insertAttempt,
  loadSession,
  pct,
  prettySubject,
  queueAttempt,
  saveSession,
  type PQAnswerItem,
  type PQMode,
  type PQQuestion,
  type PQSession,
  type PQYear,
} from "@/src/lib/past-questions";
import { supabase } from "@/src/lib/supabase";
import { celebrateWin } from "@/src/lib/win";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Phase = "loading" | "error" | "run" | "result";

type Result = {
  score: number;
  total: number;
  seconds: number;
  items: PQAnswerItem[];
  title: string;
  weak: { topic: string; right: number; total: number }[];
  config: { exam: string; subject: string; label: string; year: PQYear; count: number; mode: PQMode } | null;
};

const minutesFor = (count: number) => Math.ceil(count * 0.75);

function parseYear(v: string | undefined): PQYear {
  if (v === "random") return "random";
  const n = Number(v);
  return Number.isInteger(n) && n > 1900 ? n : "all";
}

function weakTopics(items: PQAnswerItem[]) {
  const by = new Map<string, { right: number; total: number }>();
  for (const it of items) {
    if (!it.t) continue;
    const row = by.get(it.t) ?? { right: 0, total: 0 };
    row.total += 1;
    if (it.p === it.a) row.right += 1;
    by.set(it.t, row);
  }
  return [...by.entries()]
    .map(([topic, v]) => ({ topic, ...v }))
    .filter((t) => t.total >= 2 && t.right / t.total < 0.6)
    .sort((a, b) => a.right / a.total - b.right / b.total)
    .slice(0, 3);
}

const topicLabel = (t: string) => t.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

export default function PastQuizScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const p = useLocalSearchParams<{ exam?: string; subject?: string; label?: string; year?: string; count?: string; mode?: string; resume?: string; attempt?: string }>();

  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<{ message: string; offline: boolean; code: string } | null>(null);
  const [session, setSession] = useState<PQSession | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [now, setNow] = useState(Date.now());
  const [showWhy, setShowWhy] = useState<Record<string, boolean>>({});
  const [passageOpen, setPassageOpen] = useState(false);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({});
  const finishing = useRef(false);
  const started = useRef(false);

  const config = useMemo(
    () => ({
      exam: String(p.exam ?? ""),
      subject: String(p.subject ?? ""),
      label: String(p.label ?? prettySubject(String(p.subject ?? ""))),
      year: parseYear(p.year),
      count: Math.min(Math.max(Number(p.count) || 20, 5), 40),
      mode: (p.mode === "timed" ? "timed" : "practice") as PQMode,
    }),
    [p.exam, p.subject, p.label, p.year, p.count, p.mode],
  );

  const persist = useCallback(
    (s: PQSession) => {
      if (user) void saveSession(user.id, s);
    },
    [user],
  );

  const begin = useCallback(
    async (cfg: typeof config, exclude: string[] = []) => {
      finishing.current = false;
      setPhase("loading");
      setError(null);
      setResult(null);
      setShowWhy({});
      try {
        const out = await fetchQuestions({ exam: cfg.exam, subject: cfg.subject, year: cfg.year, count: cfg.count, mode: cfg.mode, exclude });
        if (!out.questions.length) throw new PQError("No questions found for that choice. Try another year or subject.", "empty");
        const startedAt = Date.now();
        const s: PQSession = {
          v: 1,
          exam: cfg.exam,
          subject: cfg.subject,
          subjectLabel: cfg.label,
          year: cfg.year,
          count: out.questions.length,
          mode: cfg.mode,
          questions: out.questions,
          passages: out.passages,
          picks: {},
          flags: [],
          idx: 0,
          startedAt,
          deadline: cfg.mode === "timed" ? startedAt + minutesFor(out.questions.length) * 60_000 : null,
        };
        setSession(s);
        persist(s);
        setPhase("run");
        if (out.short) toast.info("Fewer questions", `Only ${out.questions.length} questions are available for this choice.`);
      } catch (e) {
        const err = e instanceof PQError ? e : new PQError("Past questions are unavailable right now. Try again shortly.");
        setError({ message: err.message, offline: err.offline, code: err.code });
        setPhase("error");
      }
    },
    [persist],
  );

  // Open: a review of an old attempt, a resumed paper, or a new paper.
  useEffect(() => {
    if (started.current || !user) return;
    started.current = true;
    void (async () => {
      if (p.attempt) {
        const { data, error: e } = await supabase
          .from("past_question_attempts")
          .select("exam, subject, year, mode, score, total, duration_s, answers")
          .eq("id", String(p.attempt))
          .maybeSingle();
        if (e || !data) {
          setError({ message: "Couldn't open this attempt.", offline: isNetworkError(e), code: "attempt" });
          setPhase("error");
          return;
        }
        const items = (Array.isArray(data.answers) ? data.answers : []) as PQAnswerItem[];
        setResult({
          score: data.score,
          total: data.total,
          seconds: data.duration_s,
          items,
          title: `${prettySubject(data.subject)} · ${data.year ?? "Mixed"}`,
          weak: weakTopics(items),
          config: { exam: data.exam, subject: data.subject, label: prettySubject(data.subject), year: data.year ?? "all", count: data.total, mode: data.mode },
        });
        setPhase("result");
        return;
      }
      if (p.resume) {
        const s = await loadSession(user.id);
        if (s) {
          setSession(s);
          setPhase("run");
          return;
        }
      }
      if (!config.exam || !config.subject) {
        router.back();
        return;
      }
      await begin(config);
    })();
  }, [user, p.attempt, p.resume, config, begin]);

  // Which questions are already saved.
  useEffect(() => {
    if (!user) return;
    void supabase
      .from("past_question_saved")
      .select("question_id")
      .then(({ data }) => {
        if (data) setSavedIds(new Set((data as { question_id: string }[]).map((r) => r.question_id)));
      });
  }, [user]);

  // Timed paper: tick every second, submit when the time is up.
  useEffect(() => {
    if (phase !== "run" || !session?.deadline) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [phase, session?.deadline]);

  const finish = useCallback(
    async (auto = false) => {
      if (!session || !user || finishing.current) return;
      finishing.current = true;
      const items = buildAnswerItems(session);
      const score = items.filter((i) => i.p === i.a).length;
      const seconds = Math.max(1, Math.round((Math.min(Date.now(), session.deadline ?? Date.now()) - session.startedAt) / 1000));
      const years = new Set(session.questions.map((q) => q.year));
      const row = {
        exam: session.exam,
        subject: session.subject,
        year: typeof session.year === "number" ? session.year : years.size === 1 ? [...years][0] : null,
        mode: session.mode,
        score,
        total: items.length,
        duration_s: Math.min(seconds, 86400),
        answers: items,
      };
      setResult({
        score,
        total: items.length,
        seconds,
        items,
        title: `${session.subjectLabel} · ${row.year ?? "Mixed"}`,
        weak: weakTopics(items),
        config: { exam: session.exam, subject: session.subject, label: session.subjectLabel, year: session.year, count: session.count, mode: session.mode },
      });
      setPhase("result");
      await clearSession(user.id);
      if (auto) toast.info("Time's up", "Your paper was submitted.");
      const err = await insertAttempt(row);
      if (err) {
        if (isNetworkError(err)) {
          await queueAttempt(user.id, row);
          toast.info("Saved on this phone", "Your score will sync when you're back online.");
        } else {
          toast.error("Couldn't save your score", err.message);
        }
      } else if (score / Math.max(1, items.length) >= 0.5) {
        celebrateWin("quiz", { title: `Past questions: ${score}/${items.length}` });
      }
    },
    [session, user],
  );

  useEffect(() => {
    if (phase === "run" && session?.deadline && now >= session.deadline) void finish(true);
  }, [now, phase, session?.deadline, finish]);

  function update(patch: Partial<PQSession>) {
    setSession((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      persist(next);
      return next;
    });
  }

  function pick(q: PQQuestion, letter: string) {
    if (!session) return;
    if (session.mode === "practice" && session.picks[q.id]) return; // answers lock in practice mode
    update({ picks: { ...session.picks, [q.id]: letter } });
  }

  function toggleFlag(id: string) {
    if (!session) return;
    update({ flags: session.flags.includes(id) ? session.flags.filter((x) => x !== id) : [...session.flags, id] });
  }

  async function toggleSave(q: PQQuestion, passage?: string) {
    const was = savedIds.has(q.id);
    setSavedIds((prev) => {
      const next = new Set(prev);
      if (was) next.delete(q.id);
      else next.add(q.id);
      return next;
    });
    const { error: e } = was
      ? await supabase.from("past_question_saved").delete().eq("question_id", q.id)
      : await supabase.from("past_question_saved").upsert({ question_id: q.id, payload: { ...q, ...(passage ? { passage: passage.slice(0, 3000) } : {}) } });
    if (e) {
      toast.error("Couldn't update saved", e.message);
      setSavedIds((prev) => {
        const next = new Set(prev);
        if (was) next.add(q.id);
        else next.delete(q.id);
        return next;
      });
    } else if (!was) {
      toast.success("Saved");
    }
  }

  function askAi(q: { question: string; options: Record<string, string>; answer: string; picked: string | null; subject: string }) {
    const opts = Object.entries(q.options)
      .map(([k, v]) => `${k.toUpperCase()}. ${v}`)
      .join(" | ");
    router.push({
      pathname: "/study/ai",
      params: {
        ask: `${q.subject} past question: ${q.question}\nOptions: ${opts}\nThe correct answer is ${q.answer.toUpperCase()}${q.picked && q.picked !== q.answer ? ` (I picked ${q.picked.toUpperCase()})` : ""}. Explain why, step by step.`,
      },
    } as unknown as Href);
  }

  function leave() {
    router.back();
  }

  /* ----------------------------------------------------------- loading / error */
  if (phase === "loading") {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.fg} size="large" />
          <AppText muted size={13}>
            Getting your questions…
          </AppText>
        </View>
      </Screen>
    );
  }

  if (phase === "error" || (!session && !result)) {
    return (
      <Screen>
        <View style={styles.center}>
          <Ionicons name={error?.offline ? "cloud-offline-outline" : "alert-circle-outline"} size={38} color={colors.muted} />
          <AppText weight="700" size={16} style={{ textAlign: "center" }}>
            {error?.message ?? "Something went wrong."}
          </AppText>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 8 }}>
            <Button title="Back" variant="secondary" compact onPress={leave} />
            {error?.code !== "empty" && error?.code !== "premium" && error?.code !== "attempt" ? (
              <Button title="Try again" compact onPress={() => void begin(config)} />
            ) : null}
          </View>
        </View>
      </Screen>
    );
  }

  /* ----------------------------------------------------------- result / review */
  if (phase === "result" && result) {
    const score = pct(result.score, result.total);
    const passageFor = (it: PQAnswerItem) => (it.g ? result.items.find((x) => x.g === it.g && x.ps)?.ps : undefined);
    return (
      <Screen padded={false}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 12, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
          <View style={styles.topRow}>
            <Pressable onPress={leave} hitSlop={10} accessibilityLabel="Close" style={[styles.iconBtn, { backgroundColor: colors.surface }]}>
              <Ionicons name="close" size={20} color={colors.fg} />
            </Pressable>
            <AppText weight="700" size={16} style={{ flex: 1, textAlign: "center" }} numberOfLines={1}>
              {result.title}
            </AppText>
            <View style={{ width: 40 }} />
          </View>

          <View style={[styles.hero, { backgroundColor: colors.heroBg }]}>
            <AppText size={44} weight="700" style={{ color: colors.heroFg }}>
              {score}%
            </AppText>
            <AppText size={14} style={{ color: colors.heroMuted }}>
              {result.score} of {result.total} correct · {formatClock(result.seconds)}
            </AppText>
          </View>

          {result.weak.length ? (
            <View style={{ gap: 6 }}>
              <AppText muted size={11} weight="700" style={{ marginLeft: 4, letterSpacing: 0.6 }}>
                WORK ON
              </AppText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {result.weak.map((w) => (
                  <Pill key={w.topic} label={`${topicLabel(w.topic)} ${w.right}/${w.total}`} tone="danger" />
                ))}
              </View>
            </View>
          ) : null}

          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="Done" variant="secondary" onPress={leave} style={{ flex: 1 }} />
            {result.config ? (
              <Button
                title="New questions"
                onPress={() => {
                  const cfg = result.config!;
                  void begin({ ...cfg, count: cfg.count }, result.items.map((i) => i.id));
                }}
                style={{ flex: 1 }}
              />
            ) : null}
          </View>

          {result.items.map((it, i) => {
            const right = it.p === it.a;
            const passage = passageFor(it);
            const asQuestion: PQQuestion = {
              id: it.id,
              exam: result.config?.exam ?? "",
              subject: result.config?.subject ?? "",
              year: it.y,
              question: it.q,
              options: it.o,
              answer: it.a,
              ...(it.n ? { number: it.n } : {}),
              ...(it.t ? { topic: it.t } : {}),
              ...(it.s ? { section: it.s } : {}),
              ...(it.img ? { image: it.img } : {}),
            };
            return (
              <Panel key={it.id} style={{ gap: 8 }}>
                <View style={styles.between}>
                  <AppText muted size={12} weight="700">
                    Q{i + 1} · {it.y}
                    {it.f ? " · flagged" : ""}
                  </AppText>
                  <Pill label={right ? "Correct" : it.p == null ? "Skipped" : "Wrong"} tone={right ? "success" : "danger"} />
                </View>
                {passage ? (
                  <AppText size={12} muted numberOfLines={3}>
                    {passage}
                  </AppText>
                ) : null}
                {it.img ? <QuestionImage uri={it.img} failed={!!imageFailed[it.id]} onFail={() => setImageFailed((m) => ({ ...m, [it.id]: true }))} /> : null}
                <AppText weight="600" size={15} style={{ lineHeight: 21 }}>
                  {it.q}
                </AppText>
                {Object.entries(it.o).map(([k, v]) => (
                  <AppText
                    key={k}
                    size={13}
                    weight={k === it.a || k === it.p ? "700" : "400"}
                    style={{ color: k === it.a ? colors.success : k === it.p ? colors.danger : colors.fg }}
                  >
                    {k.toUpperCase()}. {v}
                    {k === it.a ? "  ✓" : k === it.p ? "  ✗ your answer" : ""}
                  </AppText>
                ))}
                {it.sol ? (
                  <AppText muted size={13}>
                    {it.sol}
                  </AppText>
                ) : null}
                <View style={{ flexDirection: "row", gap: 16, marginTop: 2 }}>
                  <Pressable onPress={() => askAi({ question: it.q, options: it.o, answer: it.a, picked: it.p, subject: result.config?.label ?? "" })} hitSlop={8}>
                    <AppText size={13} weight="700" style={{ color: colors.accent }}>
                      Explain
                    </AppText>
                  </Pressable>
                  <Pressable onPress={() => void toggleSave(asQuestion, passage)} hitSlop={8}>
                    <AppText size={13} weight="700" style={{ color: colors.accent }}>
                      {savedIds.has(it.id) ? "Saved ✓" : "Save"}
                    </AppText>
                  </Pressable>
                </View>
              </Panel>
            );
          })}
          <AppText muted size={11} style={{ textAlign: "center" }}>
            Questions: ALOC · for practice only
          </AppText>
        </ScrollView>
      </Screen>
    );
  }

  /* ----------------------------------------------------------- running */
  if (!session) return null;
  const q = session.questions[Math.min(session.idx, session.questions.length - 1)];
  const picked = session.picks[q.id];
  const answered = Object.keys(session.picks).length;
  const practice = session.mode === "practice";
  const passage = q.group ? session.passages[q.group] : undefined;
  const left = session.deadline ? Math.max(0, Math.round((session.deadline - now) / 1000)) : null;
  const last = session.idx >= session.questions.length - 1;
  const flagged = session.flags.includes(q.id);
  const reveal = practice && !!picked;

  function confirmFinish() {
    const open = session!.questions.length - answered;
    if (open > 0) {
      notify("Submit paper?", `${open} question${open === 1 ? " is" : "s are"} unanswered.`, [
        { text: "Keep going", style: "cancel" },
        { text: "Submit", onPress: () => void finish(false) },
      ]);
    } else {
      void finish(false);
    }
  }

  return (
    <Screen padded={false}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 12, paddingBottom: 32 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={styles.topRow}>
          <Pressable
            onPress={() => {
              toast.info("Paper saved", "Resume it from Past questions.");
              leave();
            }}
            hitSlop={10}
            accessibilityLabel="Leave"
            style={[styles.iconBtn, { backgroundColor: colors.surface }]}
          >
            <Ionicons name="close" size={20} color={colors.fg} />
          </Pressable>
          <View style={{ flex: 1, alignItems: "center" }}>
            <AppText weight="700" size={14}>
              {session.idx + 1} / {session.questions.length}
            </AppText>
            {left != null ? (
              <AppText size={12} weight="700" style={{ color: left < 60 ? colors.danger : colors.muted }}>
                {formatClock(left)}
              </AppText>
            ) : null}
          </View>
          <Pressable onPress={() => toggleFlag(q.id)} hitSlop={10} accessibilityLabel="Flag question" style={[styles.iconBtn, { backgroundColor: flagged ? colors.accent : colors.surface }]}>
            <Ionicons name={flagged ? "flag" : "flag-outline"} size={18} color={flagged ? colors.onAccent : colors.fg} />
          </Pressable>
        </View>

        <View style={[styles.bar, { backgroundColor: colors.surface }]}>
          <View style={[styles.barFill, { backgroundColor: colors.accent, width: `${(answered / session.questions.length) * 100}%` }]} />
        </View>

        <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <Pill label={session.subjectLabel} />
          <Pill label={String(q.year)} />
          {q.topic ? <Pill label={topicLabel(q.topic)} /> : null}
        </View>

        {passage ? (
          <Panel style={{ gap: 6 }}>
            <AppText size={13} style={{ lineHeight: 20 }} numberOfLines={passageOpen ? undefined : 5}>
              {passage}
            </AppText>
            <Pressable onPress={() => setPassageOpen((v) => !v)} hitSlop={8}>
              <AppText size={12} weight="700" style={{ color: colors.accent }}>
                {passageOpen ? "Hide passage" : "Read full passage"}
              </AppText>
            </Pressable>
          </Panel>
        ) : null}

        {q.section ? (
          <AppText muted size={13} style={{ fontStyle: "italic" }}>
            {q.section}
          </AppText>
        ) : null}

        {q.image ? <QuestionImage uri={q.image} failed={!!imageFailed[q.id]} onFail={() => setImageFailed((m) => ({ ...m, [q.id]: true }))} /> : null}

        <AppText size={17} weight="700" style={{ lineHeight: 24 }}>
          {q.question}
        </AppText>

        <View style={{ gap: 8 }}>
          {Object.entries(q.options).map(([k, v]) => {
            const on = picked === k;
            const good = reveal && k === q.answer;
            const bad = reveal && on && k !== q.answer;
            return (
              <Pressable
                key={k}
                onPress={() => pick(q, k)}
                style={[
                  styles.option,
                  {
                    backgroundColor: good ? colors.accentSoft : bad ? colors.soft : on ? colors.accentSoft : colors.surface,
                    borderColor: good ? colors.success : bad ? colors.danger : on ? colors.accent : "transparent",
                  },
                ]}
              >
                <View style={[styles.letter, { backgroundColor: on || good ? colors.accent : colors.soft }]}>
                  <AppText size={13} weight="700" style={{ color: on || good ? colors.onAccent : colors.fg }}>
                    {k.toUpperCase()}
                  </AppText>
                </View>
                <AppText size={15} weight={on ? "700" : "500"} style={{ flex: 1 }}>
                  {v}
                </AppText>
                {good ? <Ionicons name="checkmark-circle" size={20} color={colors.success} /> : bad ? <Ionicons name="close-circle" size={20} color={colors.danger} /> : null}
              </Pressable>
            );
          })}
        </View>

        {reveal ? (
          <View style={{ gap: 8 }}>
            <Pressable onPress={() => setShowWhy((m) => ({ ...m, [q.id]: !m[q.id] }))} hitSlop={8}>
              <AppText size={13} weight="700" style={{ color: colors.accent }}>
                {showWhy[q.id] ? "Hide explanation" : "Show explanation"}
              </AppText>
            </Pressable>
            {showWhy[q.id] ? (
              <Panel style={{ gap: 8 }}>
                <AppText size={14} weight="700">
                  Answer: {q.answer.toUpperCase()}. {q.options[q.answer]}
                </AppText>
                {q.solution ? (
                  <AppText size={13} style={{ lineHeight: 19 }}>
                    {q.solution}
                  </AppText>
                ) : null}
                <Pressable onPress={() => askAi({ question: q.question, options: q.options, answer: q.answer, picked: picked ?? null, subject: session.subjectLabel })} hitSlop={8}>
                  <AppText size={13} weight="700" style={{ color: colors.accent }}>
                    Explain with AI tutor
                  </AppText>
                </Pressable>
              </Panel>
            ) : null}
          </View>
        ) : null}

        <Pressable onPress={() => void toggleSave(q, passage)} hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" }}>
          <Ionicons name={savedIds.has(q.id) ? "bookmark" : "bookmark-outline"} size={16} color={colors.muted} />
          <AppText muted size={12} weight="600">
            {savedIds.has(q.id) ? "Saved" : "Save question"}
          </AppText>
        </Pressable>

        <View style={styles.dots}>
          {session.questions.map((item, i) => {
            const done = !!session.picks[item.id];
            const fl = session.flags.includes(item.id);
            return (
              <Pressable
                key={item.id}
                onPress={() => update({ idx: i })}
                style={[
                  styles.dot,
                  {
                    backgroundColor: i === session.idx ? colors.accent : done ? colors.soft : colors.surface,
                    borderColor: fl ? colors.warn : "transparent",
                  },
                ]}
              >
                <AppText size={11} weight="700" style={i === session.idx ? { color: colors.onAccent } : undefined}>
                  {i + 1}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button title="Back" variant="secondary" disabled={session.idx === 0} onPress={() => update({ idx: Math.max(0, session.idx - 1) })} style={{ flex: 1 }} />
          {last ? (
            <Button title={`Finish (${answered}/${session.questions.length})`} onPress={confirmFinish} style={{ flex: 1.4 }} />
          ) : (
            <Button title={picked ? "Next" : "Skip"} onPress={() => update({ idx: session.idx + 1 })} style={{ flex: 1.4 }} />
          )}
        </View>
        {!last && answered > 0 ? (
          <Pressable onPress={confirmFinish} hitSlop={8} style={{ alignSelf: "center" }}>
            <AppText muted size={12} weight="600">
              Finish now
            </AppText>
          </Pressable>
        ) : null}
        <AppText muted size={11} style={{ textAlign: "center" }}>
          Questions: ALOC · for practice only
        </AppText>
      </ScrollView>
    </Screen>
  );
}

function QuestionImage({ uri, failed, onFail }: { uri: string; failed: boolean; onFail: () => void }) {
  const colors = useTheme();
  if (failed) {
    return (
      <View style={[styles.imageBox, { backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }]}>
        <Ionicons name="image-outline" size={22} color={colors.muted} />
        <AppText muted size={12}>
          Figure unavailable offline
        </AppText>
      </View>
    );
  }
  return (
    <View style={[styles.imageBox, { backgroundColor: "#FFFFFF" }]}>
      <Image source={{ uri }} style={{ width: "100%", height: "100%" }} resizeMode="contain" onError={onFail} accessibilityLabel="Question figure" />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 24 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  bar: { height: 6, borderRadius: 3, overflow: "hidden" },
  barFill: { height: 6, borderRadius: 3 },
  option: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: radii.md, borderWidth: 1.5 },
  letter: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  dots: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  dot: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", borderWidth: 1.5 },
  hero: { borderRadius: radii.xl, padding: 22, gap: 2, alignItems: "center" },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  imageBox: { height: 190, borderRadius: radii.md, overflow: "hidden" },
});
