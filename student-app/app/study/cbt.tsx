import { Ionicons } from "@expo/vector-icons";
import { router, type Href } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Empty, Notice, Panel, Pill } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import {
  AddForm,
  FormSheet,
  Row,
  StudyShell,
  SyncBanner,
  confirmDelete,
  type FieldConfig,
} from "@/src/components/study";
import { AppText, Button, Field, Input } from "@/src/components/ui";
import { EXAMS, EXAM_SUBJECTS, examLabel } from "@/src/lib/exams";
import { notify, toast } from "@/src/lib/feedback";
import { CACHE_KEYS } from "@/src/lib/offline";
import { useStudentKind } from "@/src/lib/student-kind";
import { formatDateTime, type LocalMeta } from "@/src/lib/study";
import { supabase } from "@/src/lib/supabase";
import { useStudyTable } from "@/src/lib/use-study-table";
import { celebrateWin } from "@/src/lib/win";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type AnswerReview = {
  prompt: string;
  options: string[];
  correct_index: number;
  picked_index: number | null;
  explanation?: string | null;
  subject?: string | null;
};

type CbtAttempt = LocalMeta & {
  id: string;
  course_code?: string | null;
  total?: number | null;
  correct?: number | null;
  duration_seconds?: number | null;
  answers?: AnswerReview[] | null;
  created_at?: string;
};

type UserQuestion = LocalMeta & {
  id: string;
  course_code?: string | null;
  topic?: string | null;
  prompt: string;
  options: string[];
  correct_index: number;
  explanation?: string | null;
  created_at?: string;
};

type PracticeQuestion = {
  id: string;
  subject: string;
  exam_type?: string | null;
  year?: number | null;
  topic?: string | null;
  prompt: string;
  options: string[];
  correct_index: number;
  explanation?: string | null;
};

type ScreenMode = "home" | "running" | "review" | "bank";

const LETTERS = ["A", "B", "C", "D"] as const;

export default function CbtScreen() {
  const colors = useTheme();
  const { isExamPrep, goals } = useStudentKind();

  const attempts = useStudyTable<CbtAttempt>({
    table: "cbt_attempts",
    cacheKey: CACHE_KEYS.cbt,
  });
  const myQuestions = useStudyTable<UserQuestion>({
    table: "quiz_questions",
    cacheKey: "study:quiz-questions",
  });

  const [mode, setMode] = useState<ScreenMode>("home");
  const [setupOpen, setSetupOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [addQOpen, setAddQOpen] = useState(false);

  // Setup state
  const [examFilter, setExamFilter] = useState<string>("all");
  const [subjectFilter, setSubjectFilter] = useState<string>("all");
  const [questionCount, setQuestionCount] = useState<string>("10");
  const [minutesLimit, setMinutesLimit] = useState<string>("10");
  const [starting, setStarting] = useState(false);

  // Running quiz state
  const [quizTitle, setQuizTitle] = useState("CBT Practice");
  const [quizQuestions, setQuizQuestions] = useState<PracticeQuestion[]>([]);
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [qIdx, setQIdx] = useState(0);
  const [secsLeft, setSecsLeft] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  const finishingRef = useRef(false);

  // Review state
  const [reviewTitle, setReviewTitle] = useState("");
  const [reviewScore, setReviewScore] = useState<{ correct: number; total: number; seconds: number | null }>({
    correct: 0,
    total: 0,
    seconds: null,
  });
  const [reviewItems, setReviewItems] = useState<AnswerReview[]>([]);

  // Custom question draft
  const [qSubject, setQSubject] = useState("");
  const [qTopic, setQTopic] = useState("");
  const [qPrompt, setQPrompt] = useState("");
  const [qOpts, setQOpts] = useState(["", "", "", ""]);
  const [qCorrect, setQCorrect] = useState("0");
  const [qExplain, setQExplain] = useState("");
  const [savingQ, setSavingQ] = useState(false);

  // Subject options with student's chosen exam subjects first
  const orderedSubjects = useMemo(() => {
    const mine = goals.subjects ?? [];
    const rest = EXAM_SUBJECTS.filter((s) => !mine.includes(s));
    return [...mine, ...rest];
  }, [goals.subjects]);

  const [bankCounts, setBankCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!isExamPrep) return;
    supabase
      .rpc("cbt_bank_counts", { p_exam: examFilter === "all" ? null : examFilter })
      .then(({ data }) => {
        const next: Record<string, number> = {};
        for (const r of (data as { subject: string; total: number }[] | null) ?? []) next[r.subject] = Number(r.total);
        setBankCounts(next);
      });
  }, [isExamPrep, examFilter]);

  const subjectOptions = useMemo(() => {
    if (isExamPrep) {
      return [
        { value: "all", label: goals.subjects.length ? "My subjects (mixed)" : "All subjects (mixed)" },
        ...orderedSubjects.map((s) => ({
          value: s,
          label: `${s}${goals.subjects.includes(s) ? " ★" : ""}${bankCounts[s] ? ` · ${bankCounts[s]}` : ""}`,
        })),
      ];
    }
    const mine = Array.from(
      new Set(myQuestions.items.map((q) => (q.course_code ?? "").trim()).filter(Boolean)),
    );
    return [
      { value: "all", label: "All my questions" },
      ...mine.map((c) => ({ value: c, label: c })),
    ];
  }, [isExamPrep, orderedSubjects, goals.subjects, myQuestions.items, bankCounts]);

  // Stats
  const scored = useMemo(
    () => attempts.items.filter((a) => a.total && a.correct != null),
    [attempts.items],
  );
  const avgPct = scored.length
    ? Math.round((scored.reduce((s, a) => s + Number(a.correct) / Number(a.total), 0) / scored.length) * 100)
    : null;
  const bestPct = scored.length
    ? Math.max(...scored.map((a) => Math.round((Number(a.correct) / Number(a.total)) * 100)))
    : null;

  // Timer tick while running
  useEffect(() => {
    if (mode !== "running") return;
    const t = setInterval(() => {
      setSecsLeft((prev) => {
        if (prev <= 1) {
          if (!finishingRef.current) void submitQuiz(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  async function startQuiz() {
    setStarting(true);
    try {
      const limit = Number(questionCount) || 10;
      const mins = Number(minutesLimit) || 10;

      const shuffle = <T,>(arr: T[]) => {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      };

      const mineMatching: PracticeQuestion[] = shuffle(
        myQuestions.items
          .filter((q) => {
            if (subjectFilter === "all") return true;
            return (q.course_code ?? "").trim().toLowerCase() === subjectFilter.toLowerCase();
          })
          .map((q) => ({
            id: q.id,
            subject: q.course_code || "Custom",
            topic: q.topic ?? undefined,
            prompt: q.prompt,
            options: Array.isArray(q.options) ? q.options.map(String) : [],
            correct_index: Number(q.correct_index) || 0,
            explanation: q.explanation ?? undefined,
          })),
      );

      // The bank never repeats a question until that subject's pool runs out, and every question it
      // returns is marked seen, so ask only for what the test will use. Own questions fill up to half.
      const mineQuota = isExamPrep ? Math.min(mineMatching.length, Math.ceil(limit / 2)) : limit;
      let bank: PracticeQuestion[] = [];
      if (isExamPrep) {
        const subject = subjectFilter === "all" ? null : subjectFilter;
        const exam = examFilter === "all" ? null : examFilter;
        const { data, error } = await supabase.rpc("cbt_next_questions", {
          p_subject: subject,
          p_exam: exam,
          p_count: Math.max(1, limit - mineQuota),
        });
        if (!error && Array.isArray(data)) {
          const rows = data as (PracticeQuestion & { unseen_left?: number | null })[];
          bank = rows.map((q) => ({
            ...q,
            options: Array.isArray(q.options) ? q.options.map(String) : [],
          }));
          // Running low on new questions for this subject: ask for more in the background.
          if (subject && Number(rows[0]?.unseen_left ?? 0) < limit) {
            void supabase.functions.invoke("study-feed", { body: { action: "cbt_topup", subject, exam } });
          }
        }
      }

      const seen = new Set<string>();
      const combined: PracticeQuestion[] = [];
      for (const q of [...mineMatching.slice(0, mineQuota), ...bank, ...mineMatching.slice(mineQuota)]) {
        const key = q.prompt.trim().toLowerCase();
        if (seen.has(key) || q.options.length < 2) continue;
        seen.add(key);
        combined.push(q);
      }
      const picked = shuffle(combined.slice(0, limit));

      if (picked.length === 0) {
        if (isExamPrep && subjectFilter !== "all") {
          notify(
            "No questions for this subject yet",
            `We're adding ${subjectFilter} questions now. Try again in a minute, practise all subjects, or add your own.`,
            [
              { text: "Cancel", style: "cancel" },
              {
                text: "All subjects",
                onPress: () => {
                  setSubjectFilter("all");
                },
              },
              {
                text: "Add questions",
                onPress: () => {
                  setSetupOpen(false);
                  setMode("bank");
                },
              },
            ],
          );
        } else {
          notify("No questions yet", "Add custom questions in My questions to start a CBT test.", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Add questions",
              onPress: () => {
                setSetupOpen(false);
                setMode("bank");
              },
            },
          ]);
        }
        return;
      }

      const title = [
        examFilter !== "all" ? examLabel(examFilter).split(" ")[0] : null,
        subjectFilter !== "all" ? subjectFilter : isExamPrep ? "Mixed Practice" : "Practice CBT",
      ]
        .filter(Boolean)
        .join(" · ");

      setQuizTitle(title);
      setQuizQuestions(picked);
      setPicks({});
      setQIdx(0);
      setSecsLeft(mins * 60);
      setStartedAt(Date.now());
      finishingRef.current = false;
      setSetupOpen(false);
      setMode("running");
    } finally {
      setStarting(false);
    }
  }

  async function submitQuiz(auto = false) {
    if (finishingRef.current || quizQuestions.length === 0) return;
    finishingRef.current = true;
    const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    let correct = 0;
    const answers: AnswerReview[] = quizQuestions.map((q) => {
      const picked = picks[q.id] ?? null;
      if (picked === q.correct_index) correct += 1;
      return {
        prompt: q.prompt,
        options: q.options,
        correct_index: q.correct_index,
        picked_index: picked,
        explanation: q.explanation ?? null,
        subject: q.subject,
      };
    });

    const res = await attempts.add({
      course_code: quizTitle,
      total: quizQuestions.length,
      correct,
      duration_seconds: elapsed,
      answers,
    });

    if (res.error) toast.error("Couldn't save attempt", res.error);
    else if (auto) toast.info("Time's up", "Your CBT was submitted automatically.");
    else if (res.queued) toast.info("Saved offline", "Score will sync when online.");
    else toast.success(`Score: ${correct}/${quizQuestions.length}`);
    if (!res.error && correct / quizQuestions.length >= 0.5) {
      celebrateWin("quiz", { title: `CBT done: ${correct}/${quizQuestions.length}` });
    }

    setReviewTitle(quizTitle);
    setReviewScore({ correct, total: quizQuestions.length, seconds: elapsed });
    setReviewItems(answers);
    setMode("review");
  }

  function openAttempt(a: CbtAttempt) {
    const items = Array.isArray(a.answers) ? a.answers : [];
    setReviewTitle(a.course_code ?? "CBT Attempt");
    setReviewScore({
      correct: Number(a.correct ?? 0),
      total: Number(a.total ?? 0),
      seconds: a.duration_seconds ?? null,
    });
    setReviewItems(items);
    setMode("review");
  }

  async function saveCustomQuestion() {
    const opts = qOpts.map((s) => s.trim());
    if (!qPrompt.trim()) {
      toast.error("Enter a question");
      return;
    }
    if (opts.some((o) => !o)) {
      toast.error("Fill in all 4 options");
      return;
    }
    setSavingQ(true);
    const subj = (qSubject.trim() || (isExamPrep ? orderedSubjects[0] : "GENERAL")).trim();
    const res = await myQuestions.add({
      course_code: isExamPrep ? subj : subj.toUpperCase(),
      topic: qTopic.trim() || null,
      prompt: qPrompt.trim(),
      options: opts,
      correct_index: Number(qCorrect) || 0,
      explanation: qExplain.trim() || null,
    });
    setSavingQ(false);
    if (res.error) {
      toast.error("Couldn't save question", res.error);
      return;
    }
    setAddQOpen(false);
    setQPrompt("");
    setQTopic("");
    setQOpts(["", "", "", ""]);
    setQCorrect("0");
    setQExplain("");
    toast.success("Question saved");
  }

  const logFields: FieldConfig[] = [
    isExamPrep
      ? {
          key: "course_code",
          label: "Subject",
          type: "select",
          required: true,
          options: [...orderedSubjects, "Mixed / General"].map((s) => ({ label: s, value: s })),
        }
      : { key: "course_code", label: "Course code", placeholder: "CSC 201", required: true },
    ...(isExamPrep
      ? [
          {
            key: "exam_label",
            label: "Exam",
            type: "select" as const,
            defaultValue: goals.exams[0] ? examLabel(goals.exams[0]).split(" ")[0] : "JAMB",
            options: EXAMS.map((e) => ({ label: e.label, value: e.label.split(" ")[0] })),
          },
        ]
      : []),
    { key: "total", label: "Total questions", type: "number", required: true, placeholder: "60" },
    { key: "correct", label: "Correct answers", type: "number", required: true, placeholder: "45" },
    { key: "duration_minutes", label: "Time taken (minutes)", type: "number", placeholder: "45" },
  ];

  /* ----------------- Running timed CBT view ----------------- */
  if (mode === "running") {
    const q = quizQuestions[qIdx];
    const picked = picks[q.id];
    const mm = String(Math.floor(secsLeft / 60)).padStart(2, "0");
    const ss = String(secsLeft % 60).padStart(2, "0");
    const answered = Object.keys(picks).length;

    return (
      <StudyShell
        title={quizTitle}
        subtitle={`Question ${qIdx + 1} of ${quizQuestions.length}`}
        onRefresh={undefined}
        right={<Pill label={`${mm}:${ss}`} tone={secsLeft < 60 ? "danger" : "neutral"} />}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Pill label={q.topic ? `${q.subject} · ${q.topic}` : q.subject} />
          <Pressable
            onPress={() =>
              notify("Exit CBT?", "Your answers won't be saved if you leave now.", [
                { text: "Keep going", style: "cancel" },
                { text: "Exit", style: "destructive", onPress: () => setMode("home") },
              ])
            }
            hitSlop={8}
          >
            <AppText size={13} weight="600" style={{ color: colors.danger }}>
              End test
            </AppText>
          </Pressable>
        </View>

        <Panel>
          <AppText size={17} weight="700" style={{ lineHeight: 24 }}>
            {q.prompt}
          </AppText>
        </Panel>

        <View style={{ gap: 10 }}>
          {q.options.map((opt, i) => {
            const on = picked === i;
            return (
              <Pressable
                key={i}
                onPress={() => setPicks((p) => ({ ...p, [q.id]: i }))}
                style={[
                  styles.option,
                  {
                    backgroundColor: on ? colors.accentSoft : colors.surface,
                    borderColor: on ? colors.accent : "transparent",
                  },
                ]}
              >
                <View style={[styles.letterBadge, { backgroundColor: on ? colors.accent : colors.soft }]}>
                  <AppText size={13} weight="700" style={{ color: on ? colors.onAccent : colors.fg }}>
                    {LETTERS[i] ?? i + 1}
                  </AppText>
                </View>
                <AppText size={15} weight={on ? "700" : "500"} style={{ flex: 1 }}>
                  {opt}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {quizQuestions.map((item, i) => {
            const done = picks[item.id] !== undefined;
            return (
              <Pressable
                key={item.id}
                onPress={() => setQIdx(i)}
                style={[
                  styles.qDot,
                  { backgroundColor: i === qIdx ? colors.accent : done ? colors.soft : colors.surface },
                ]}
              >
                <AppText size={12} weight="700" style={i === qIdx ? { color: colors.onAccent } : undefined}>
                  {i + 1}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button
            title="Previous"
            variant="secondary"
            disabled={qIdx === 0}
            onPress={() => setQIdx((i) => Math.max(0, i - 1))}
            style={{ flex: 1 }}
          />
          {qIdx < quizQuestions.length - 1 ? (
            <Button
              title="Next"
              onPress={() => setQIdx((i) => Math.min(quizQuestions.length - 1, i + 1))}
              style={{ flex: 1 }}
            />
          ) : (
            <Button
              title={`Submit (${answered}/${quizQuestions.length})`}
              onPress={() => {
                if (answered < quizQuestions.length) {
                  notify(
                    "Submit CBT?",
                    `You left ${quizQuestions.length - answered} question${quizQuestions.length - answered === 1 ? "" : "s"} unanswered.`,
                    [
                      { text: "Keep going", style: "cancel" },
                      { text: "Submit", onPress: () => void submitQuiz(false) },
                    ],
                  );
                } else {
                  void submitQuiz(false);
                }
              }}
              style={{ flex: 1 }}
            />
          )}
        </View>
      </StudyShell>
    );
  }

  /* ----------------- Review view ----------------- */
  if (mode === "review") {
    const pct = reviewScore.total ? Math.round((reviewScore.correct / reviewScore.total) * 100) : 0;
    const mins = reviewScore.seconds ? Math.max(1, Math.round(reviewScore.seconds / 60)) : null;
    return (
      <StudyShell title="CBT result" subtitle={reviewTitle}>
        <View style={[styles.hero, { backgroundColor: colors.heroBg }]}>
          <AppText size={13} style={{ color: colors.heroMuted }}>
            SCORE
          </AppText>
          <AppText size={42} weight="700" style={{ color: colors.heroFg }}>
            {pct}%
          </AppText>
          <AppText size={14} style={{ color: colors.heroMuted }}>
            {reviewScore.correct} of {reviewScore.total} correct{mins ? ` · ${mins} min` : ""}
          </AppText>
        </View>

        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button title="Back to CBT" variant="secondary" onPress={() => setMode("home")} style={{ flex: 1 }} />
          <Button
            title={isExamPrep ? "New questions" : "Practice again"}
            loading={starting}
            onPress={() => void startQuiz()}
            style={{ flex: 1 }}
          />
        </View>

        {reviewItems.length === 0 ? (
          <Notice icon="information-circle-outline">
            This score was logged manually, so individual question answers aren&apos;t attached.
          </Notice>
        ) : (
          reviewItems.map((it, idx) => {
            const good = it.picked_index === it.correct_index;
            return (
              <Panel key={idx}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <AppText size={12} muted weight="700">
                    Q{idx + 1}{it.subject ? ` · ${it.subject}` : ""}
                  </AppText>
                  <Pill label={good ? "Correct" : it.picked_index == null ? "Skipped" : "Wrong"} tone={good ? "success" : "danger"} />
                </View>
                <AppText weight="700" size={15}>
                  {it.prompt}
                </AppText>
                <AppText size={13} style={{ color: good ? colors.success : colors.danger }}>
                  Your answer: {it.picked_index != null ? it.options[it.picked_index] ?? "—" : "None"}
                </AppText>
                {!good ? (
                  <AppText size={13} weight="600" style={{ color: colors.success }}>
                    Right answer: {it.options[it.correct_index] ?? "—"}
                  </AppText>
                ) : null}
                {it.explanation ? (
                  <AppText muted size={13}>
                    {it.explanation}
                  </AppText>
                ) : null}
                {!good ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() =>
                      router.push({
                        pathname: "/study/ai",
                        params: {
                          ask: `${it.subject ? `${it.subject} question: ` : ""}${it.prompt}\nOptions: ${it.options.join(" | ")}\nI picked "${it.picked_index != null ? it.options[it.picked_index] ?? "nothing" : "nothing"}" but the answer is "${it.options[it.correct_index] ?? ""}". Explain why, step by step.`,
                        },
                      } as unknown as Href)
                    }
                  >
                    <AppText size={13} weight="700" style={{ color: colors.accent }}>
                      Ask the AI tutor why
                    </AppText>
                  </Pressable>
                ) : null}
              </Panel>
            );
          })
        )}
      </StudyShell>
    );
  }

  /* ----------------- Custom questions bank ----------------- */
  if (mode === "bank") {
    return (
      <StudyShell
        title="My questions"
        subtitle="Included when you start a CBT"
        refreshing={myQuestions.refreshing}
        onRefresh={myQuestions.refresh}
        banner={<SyncBanner offline={myQuestions.offline} pending={myQuestions.pendingCount} error={myQuestions.error} />}
        right={
          <Pressable
            onPress={() => setAddQOpen(true)}
            style={[styles.circleBtn, { backgroundColor: colors.inverseBg }]}
            accessibilityLabel="Add question"
          >
            <Ionicons name="add" size={22} color={colors.inverseFg} />
          </Pressable>
        }
      >
        <Button title="Back to CBT" variant="secondary" onPress={() => setMode("home")} />

        {myQuestions.items.length === 0 ? (
          <Empty
            icon="help-circle-outline"
            title="No custom questions"
            body="Add tricky questions from past papers to drill them in CBT."
            action={<Button compact title="Add question" onPress={() => setAddQOpen(true)} style={{ marginTop: 8 }} />}
          />
        ) : (
          myQuestions.items.map((q) => (
            <Row
              key={q.id}
              pending={q._pending}
              info={{
                title: q.prompt,
                subtitle: `Ans: ${q.options?.[q.correct_index] ?? "—"}`,
                meta: [q.course_code, q.topic].filter(Boolean).join(" · "),
              }}
              onDelete={() =>
                confirmDelete("this question", async () => {
                  const res = await myQuestions.remove(q.id);
                  if (res.error) toast.error("Could not delete", res.error);
                })
              }
            />
          ))
        )}

        <FormSheet visible={addQOpen} title="Add CBT question" onClose={() => setAddQOpen(false)}>
          <View style={{ gap: 12 }}>
            {isExamPrep ? (
              <Select
                label="Subject"
                value={qSubject || orderedSubjects[0] || "English Language"}
                options={orderedSubjects.map((s) => ({ value: s, label: s }))}
                onChange={setQSubject}
                searchable
              />
            ) : (
              <Field label="Course code">
                <Input value={qSubject} onChangeText={setQSubject} placeholder="e.g. CSC 201" autoCapitalize="characters" />
              </Field>
            )}
            <Field label="Topic (optional)">
              <Input value={qTopic} onChangeText={setQTopic} placeholder="e.g. Kinematics" />
            </Field>
            <Field label="Question *">
              <Input
                value={qPrompt}
                onChangeText={setQPrompt}
                placeholder="Type the question…"
                multiline
                style={{ minHeight: 88, textAlignVertical: "top", paddingTop: 12 }}
              />
            </Field>
            {LETTERS.map((letter, idx) => (
              <Field key={letter} label={`Option ${letter} *`}>
                <Input
                  value={qOpts[idx]}
                  onChangeText={(t) =>
                    setQOpts((prev) => prev.map((v, j) => (j === idx ? t : v)))
                  }
                  placeholder={`Option ${letter}`}
                />
              </Field>
            ))}
            <Select
              label="Correct option"
              value={qCorrect}
              options={LETTERS.map((l, idx) => ({ value: String(idx), label: `Option ${l}` }))}
              onChange={setQCorrect}
            />
            <Field label="Explanation (optional)">
              <Input value={qExplain} onChangeText={setQExplain} placeholder="Why this answer is right" />
            </Field>
            <Button title="Save question" loading={savingQ} onPress={() => void saveCustomQuestion()} />
          </View>
        </FormSheet>
      </StudyShell>
    );
  }

  /* ----------------- Default CBT hub ----------------- */
  return (
    <StudyShell
      title="CBT practice"
      subtitle={isExamPrep ? "Timed mocks & score tracker" : "Practice tests & score tracker"}
      refreshing={attempts.refreshing}
      onRefresh={attempts.refresh}
      banner={<SyncBanner offline={attempts.offline} pending={attempts.pendingCount} error={attempts.error} />}
    >
      <View style={[styles.hero, { backgroundColor: colors.heroBg }]}>
        <AppText size={13} style={{ color: colors.heroMuted }}>
          {avgPct != null ? "AVERAGE CBT SCORE" : "READY TO PRACTISE"}
        </AppText>
        <AppText size={38} weight="700" style={{ color: colors.heroFg }}>
          {avgPct != null ? `${avgPct}%` : "Start CBT"}
        </AppText>
        <AppText size={13} style={{ color: colors.heroMuted }}>
          {scored.length
            ? `${scored.length} attempt${scored.length === 1 ? "" : "s"}${bestPct != null ? ` · Best ${bestPct}%` : ""}`
            : isExamPrep
              ? "Drill timed JAMB, WAEC & NECO questions"
              : "Build and take timed practice quizzes"}
        </AppText>
      </View>

      <Button title="Start practice CBT" onPress={() => setSetupOpen(true)} />
      <Button title="Real past questions" variant="secondary" onPress={() => router.push("/study/past-questions" as Href)} />

      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button title="Log score" variant="secondary" onPress={() => setLogOpen(true)} style={{ flex: 1 }} />
        <Button
          title={`My questions (${myQuestions.items.length})`}
          variant="secondary"
          onPress={() => setMode("bank")}
          style={{ flex: 1 }}
        />
      </View>

      {attempts.items.length === 0 ? (
        <Empty
          icon="clipboard-outline"
          title="No CBT attempts yet"
          body="Start a timed practice test above or log a mock exam score."
        />
      ) : (
        <View style={{ gap: 8 }}>
          <AppText muted size={12} weight="700" style={{ marginLeft: 4 }}>
            RECENT ATTEMPTS
          </AppText>
          {attempts.items.map((a) => {
            const pct = a.total && a.correct != null ? Math.round((a.correct / a.total) * 100) : null;
            return (
              <Row
                key={a.id}
                pending={a._pending}
                icon="clipboard-outline"
                info={{
                  title: `${a.course_code ?? "Practice"}${pct != null ? ` · ${pct}%` : ""}`,
                  subtitle: `${a.correct ?? 0}/${a.total ?? 0} correct`,
                  meta: [
                    a.duration_seconds ? `${Math.max(1, Math.round(a.duration_seconds / 60))} min` : null,
                    formatDateTime(a.created_at),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  badge: Array.isArray(a.answers) && a.answers.length ? "Review" : undefined,
                  onPress: () => openAttempt(a),
                }}
                onDelete={() =>
                  confirmDelete(a.course_code ?? "Attempt", async () => {
                    const res = await attempts.remove(a.id);
                    if (res.error) toast.error("Could not delete", res.error);
                  })
                }
              />
            );
          })}
        </View>
      )}

      <FormSheet visible={setupOpen} title="Practice CBT setup" onClose={() => setSetupOpen(false)}>
        <View style={{ gap: 14 }}>
          {isExamPrep ? (
            <Select
              label="Exam"
              value={examFilter}
              options={[
                { value: "all", label: "All exams" },
                ...EXAMS.map((e) => ({ value: e.key, label: e.label })),
              ]}
              onChange={setExamFilter}
            />
          ) : null}
          <Select
            label={isExamPrep ? "Subject" : "Course"}
            value={subjectFilter}
            options={subjectOptions}
            onChange={setSubjectFilter}
            searchable={subjectOptions.length > 8}
          />
          <Select
            label="Questions"
            value={questionCount}
            options={[
              { value: "5", label: "5 questions" },
              { value: "10", label: "10 questions" },
              { value: "15", label: "15 questions" },
              { value: "20", label: "20 questions" },
            ]}
            onChange={setQuestionCount}
          />
          <Select
            label="Time limit"
            value={minutesLimit}
            options={[
              { value: "5", label: "5 minutes" },
              { value: "10", label: "10 minutes" },
              { value: "15", label: "15 minutes" },
              { value: "30", label: "30 minutes" },
            ]}
            onChange={setMinutesLimit}
          />
          <Button title="Start test" loading={starting} onPress={() => void startQuiz()} />
        </View>
      </FormSheet>

      <FormSheet visible={logOpen} title="Log score" onClose={() => setLogOpen(false)}>
        <AddForm
          bare
          fields={logFields}
          submitLabel="Save score"
          onSubmit={async (d) => {
            const { duration_minutes, exam_label, ...rest } = d;
            const total = Number(rest.total);
            const correct = Number(rest.correct);
            if (total <= 0 || correct < 0 || correct > total) {
              return "Correct answers must be between 0 and total questions.";
            }
            const label = isExamPrep
              ? [exam_label ? String(exam_label) : null, String(d.course_code)].filter(Boolean).join(" · ")
              : String(d.course_code).toUpperCase();
            const res = await attempts.add({
              ...rest,
              course_code: label,
              duration_seconds: duration_minutes != null ? Math.round(Number(duration_minutes) * 60) : null,
            });
            if (res.error) return res.error;
            setLogOpen(false);
            toast.success("Score saved");
            return null;
          }}
        />
      </FormSheet>
    </StudyShell>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radii.xl, padding: 20, gap: 4 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: radii.md,
    borderWidth: 1.5,
  },
  letterBadge: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  qDot: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  circleBtn: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
});
