import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Notice, Panel, Pill } from "@/src/components/page";
import { PremiumGate } from "@/src/components/premium-gate";
import { StudyShell } from "@/src/components/study";
import { AppText, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { toast } from "@/src/lib/feedback";
import {
  OFFLINE_MESSAGE,
  PQError,
  examShort,
  flushAttempts,
  formatClock,
  loadMeta,
  loadSession,
  loadYears,
  pct,
  prettySubject,
  subjectMatches,
  type PQAttempt,
  type PQExam,
  type PQMode,
  type PQQuestion,
  type PQSession,
  type PQYear,
} from "@/src/lib/past-questions";
import { usePremium } from "@/src/lib/premium-state";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type SavedRow = { question_id: string; payload: PQQuestion; created_at: string };

const COUNTS = [10, 20, 40] as const;

function Chip({ label, on, onPress, star }: { label: string; on: boolean; onPress: () => void; star?: boolean }) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[styles.chip, { backgroundColor: on ? colors.accent : colors.surface, borderColor: on ? colors.accent : "transparent" }]}
    >
      <AppText size={13} weight={on ? "700" : "600"} style={{ color: on ? colors.onAccent : colors.fg }}>
        {star ? "★ " : ""}
        {label}
      </AppText>
    </Pressable>
  );
}

function Label({ children }: { children: string }) {
  return (
    <AppText muted size={11} weight="700" style={{ marginLeft: 4, letterSpacing: 0.6 }}>
      {children}
    </AppText>
  );
}

export default function PastQuestionsScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const { isExamPrep, goals, loading: kindLoading } = useStudentKind();
  const premium = usePremium();

  const [exams, setExams] = useState<PQExam[]>([]);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const [exam, setExam] = useState<string | null>(null);
  const [subject, setSubject] = useState<string | null>(null);
  const [years, setYears] = useState<{ year: number; count: number }[]>([]);
  const [yearsLoading, setYearsLoading] = useState(false);
  const [year, setYear] = useState<PQYear>("all");
  const [count, setCount] = useState<number>(20);
  const [mode, setMode] = useState<PQMode>("practice");

  const [attempts, setAttempts] = useState<PQAttempt[]>([]);
  const [saved, setSaved] = useState<SavedRow[]>([]);
  const [openSaved, setOpenSaved] = useState<string | null>(null);
  const [session, setSession] = useState<PQSession | null>(null);

  const gated = isExamPrep && !premium.active;

  const loadMetaNow = useCallback(async () => {
    setMetaLoading(true);
    setMetaError(null);
    try {
      const out = await loadMeta();
      setExams(out.exams);
      setOffline(out.offline);
    } catch (e) {
      const err = e instanceof PQError ? e : null;
      setOffline(!!err?.offline);
      setMetaError(err?.message ?? "Past questions are unavailable right now. Try again shortly.");
    } finally {
      setMetaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!gated && !kindLoading) void loadMetaNow();
  }, [gated, kindLoading, loadMetaNow]);

  const loadMine = useCallback(async () => {
    if (!user) return;
    await flushAttempts(user.id);
    const [a, s, sess] = await Promise.all([
      supabase
        .from("past_question_attempts")
        .select("id, exam, subject, year, mode, score, total, duration_s, created_at")
        .order("created_at", { ascending: false })
        .limit(60),
      supabase.from("past_question_saved").select("question_id, payload, created_at").order("created_at", { ascending: false }).limit(30),
      loadSession(user.id),
    ]);
    if (a.data) setAttempts(a.data as PQAttempt[]);
    if (s.data) setSaved(s.data as SavedRow[]);
    setSession(sess);
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void loadMine();
    }, [loadMine]),
  );

  // Default exam: the first exam the student is preparing for, otherwise the first one available.
  useEffect(() => {
    if (!exams.length || exam) return;
    const mine = goals.exams.find((k) => exams.some((e) => e.key === k));
    setExam(mine ?? exams[0].key);
  }, [exams, exam, goals.exams]);

  const current = useMemo(() => exams.find((e) => e.key === exam) ?? null, [exams, exam]);

  const subjects = useMemo(() => {
    if (!current) return [];
    const mine = (s: PQExam["subjects"][number]) => goals.subjects.some((g) => subjectMatches(g, s));
    return [...current.subjects].sort((a, b) => Number(mine(b)) - Number(mine(a)) || a.label.localeCompare(b.label)).map((s) => ({ ...s, mine: mine(s) }));
  }, [current, goals.subjects]);

  // Keep the chosen subject valid for the chosen exam; start on the student's first subject.
  useEffect(() => {
    if (!subjects.length) return;
    if (subject && subjects.some((s) => s.key === subject)) return;
    setSubject((subjects.find((s) => s.mine) ?? subjects[0]).key);
  }, [subjects, subject]);

  useEffect(() => {
    if (!exam || !subject || offline || metaError) {
      setYears([]);
      return;
    }
    let cancelled = false;
    setYearsLoading(true);
    setYear("all");
    loadYears(exam, subject)
      .then((y) => {
        if (!cancelled) setYears(y);
      })
      .catch(() => {
        if (!cancelled) setYears([]);
      })
      .finally(() => {
        if (!cancelled) setYearsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [exam, subject, offline, metaError]);

  const subjectLabel = subjects.find((s) => s.key === subject)?.label ?? "";
  const totalQuestions = years.reduce((n, y) => n + y.count, 0);
  const yearCount = typeof year === "number" ? (years.find((y) => y.year === year)?.count ?? 0) : totalQuestions;

  const best = useMemo(() => {
    const rows = attempts.filter((a) => a.exam === exam && a.subject === subject && (typeof year === "number" ? a.year === year : true));
    if (!rows.length) return null;
    return Math.max(...rows.map((a) => pct(a.score, a.total)));
  }, [attempts, exam, subject, year]);

  function start() {
    if (!exam || !subject) return;
    if (offline || metaError) {
      toast.error("No connection", OFFLINE_MESSAGE);
      return;
    }
    router.push({
      pathname: "/study/past-quiz",
      params: { exam, subject, label: subjectLabel, year: String(year), count: String(Math.min(count, Math.max(5, yearCount || count))), mode },
    } as unknown as Href);
  }

  async function removeSaved(id: string) {
    setSaved((prev) => prev.filter((r) => r.question_id !== id));
    const { error } = await supabase.from("past_question_saved").delete().eq("question_id", id);
    if (error) {
      toast.error("Couldn't remove", error.message);
      void loadMine();
    }
  }

  if (isExamPrep && (premium.loading || kindLoading)) {
    return (
      <StudyShell title="Past questions">
        <View style={{ paddingVertical: 48, alignItems: "center" }}>
          <ActivityIndicator color={colors.fg} />
        </View>
      </StudyShell>
    );
  }

  if (gated) {
    return (
      <PremiumGate
        title="Past questions"
        subtitle="Real JAMB and WAEC questions"
        feature="Past questions"
        price={premium.price}
        points={[
          "Pick your exam, subject and year, then practise or sit a timed paper",
          "See the right answer for every question, with your score history",
          "Plus the AI tutor to explain every answer",
        ]}
      />
    );
  }

  const recent = attempts.slice(0, 4);

  return (
    <StudyShell
      title="Past questions"
      refreshing={metaLoading}
      onRefresh={() => {
        void loadMetaNow();
        void loadMine();
      }}
      right={
        isExamPrep ? (
          <Pressable
            onPress={() => router.push("/study/past-papers" as Href)}
            accessibilityLabel="Saved papers"
            style={[styles.iconBtn, { backgroundColor: colors.surface }]}
          >
            <Ionicons name="folder-open-outline" size={20} color={colors.fg} />
          </Pressable>
        ) : undefined
      }
    >
      {session ? (
        <Pressable
          onPress={() => router.push({ pathname: "/study/past-quiz", params: { resume: "1" } } as unknown as Href)}
          style={[styles.resume, { backgroundColor: colors.heroBg }]}
        >
          <Ionicons name="play-circle" size={26} color={colors.accent} />
          <View style={{ flex: 1, gap: 1 }}>
            <AppText weight="700" size={14} style={{ color: colors.heroFg }}>
              Resume {session.subjectLabel}
            </AppText>
            <AppText size={12} style={{ color: colors.heroMuted }}>
              {Object.keys(session.picks).length}/{session.questions.length} answered
              {session.deadline ? ` · ${formatClock((session.deadline - Date.now()) / 1000)} left` : ""}
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.heroMuted} />
        </Pressable>
      ) : null}

      {offline || metaError ? (
        <Notice tone={offline ? "neutral" : "warn"} icon={offline ? "cloud-offline-outline" : "alert-circle-outline"}>
          {offline ? `${OFFLINE_MESSAGE} Attempts in progress still work.` : (metaError ?? "")}
        </Notice>
      ) : null}

      {metaLoading && !exams.length ? (
        <View style={{ paddingVertical: 36, alignItems: "center" }}>
          <ActivityIndicator color={colors.fg} />
        </View>
      ) : null}

      {exams.length ? (
        <>
          <View style={{ gap: 8 }}>
            <Label>EXAM</Label>
            <View style={styles.wrap}>
              {exams.map((e) => (
                <Chip
                  key={e.key}
                  label={e.label}
                  on={exam === e.key}
                  onPress={() => {
                    setExam(e.key);
                  }}
                />
              ))}
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <Label>SUBJECT</Label>
            <View style={styles.wrap}>
              {subjects.map((s) => (
                <Chip key={s.key} label={s.label} star={s.mine} on={subject === s.key} onPress={() => setSubject(s.key)} />
              ))}
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <Label>YEAR</Label>
            {yearsLoading ? (
              <ActivityIndicator color={colors.muted} style={{ alignSelf: "flex-start", marginLeft: 8 }} />
            ) : (
              <View style={styles.wrap}>
                <Chip label="All years" on={year === "all"} onPress={() => setYear("all")} />
                <Chip label="Random" on={year === "random"} onPress={() => setYear("random")} />
                {years.map((y) => (
                  <Chip key={y.year} label={String(y.year)} on={year === y.year} onPress={() => setYear(y.year)} />
                ))}
              </View>
            )}
          </View>

          <View style={{ flexDirection: "row", gap: 16 }}>
            <View style={{ flex: 1, gap: 8 }}>
              <Label>QUESTIONS</Label>
              <View style={styles.wrap}>
                {COUNTS.map((n) => (
                  <Chip key={n} label={String(n)} on={count === n} onPress={() => setCount(n)} />
                ))}
              </View>
            </View>
            <View style={{ flex: 1.3, gap: 8 }}>
              <Label>MODE</Label>
              <View style={styles.wrap}>
                <Chip label="Practice" on={mode === "practice"} onPress={() => setMode("practice")} />
                <Chip label="Timed" on={mode === "timed"} onPress={() => setMode("timed")} />
              </View>
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Button title="Start" onPress={start} disabled={!subject || !exam || (!!years.length && yearCount < 5)} />
            <AppText muted size={12} style={{ textAlign: "center" }}>
              {mode === "timed" ? `${Math.ceil(count * 0.75)} min · ` : ""}
              {best != null ? `Best ${best}% · ` : ""}
              {yearCount ? `${yearCount} questions in this pool` : subjectLabel}
            </AppText>
          </View>
        </>
      ) : null}

      {recent.length ? (
        <View style={{ gap: 8 }}>
          <Label>RECENT</Label>
          {recent.map((a) => {
            const p = pct(a.score, a.total);
            return (
              <Pressable
                key={a.id}
                onPress={() => router.push({ pathname: "/study/past-quiz", params: { attempt: a.id } } as unknown as Href)}
                style={[styles.row, { backgroundColor: colors.surface }]}
              >
                <View style={[styles.score, { backgroundColor: p >= 50 ? colors.accentSoft : colors.soft }]}>
                  <AppText size={13} weight="700" style={{ color: p >= 50 ? colors.fg : colors.danger }}>
                    {p}%
                  </AppText>
                </View>
                <View style={{ flex: 1, gap: 1 }}>
                  <AppText size={14} weight="600" numberOfLines={1}>
                    {prettySubject(a.subject)} · {a.year ?? "Mixed"}
                  </AppText>
                  <AppText muted size={12} numberOfLines={1}>
                    {examShort(exams.find((e) => e.key === a.exam)?.label ?? a.exam.toUpperCase())} · {a.score}/{a.total} ·{" "}
                    {a.mode === "timed" ? "Timed" : "Practice"}
                    {a.duration_s ? ` · ${Math.max(1, Math.round(a.duration_s / 60))} min` : ""}
                  </AppText>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {saved.length ? (
        <View style={{ gap: 8 }}>
          <Label>SAVED</Label>
          {saved.map((r) => {
            const q = r.payload;
            const open = openSaved === r.question_id;
            return (
              <Panel key={r.question_id} style={{ gap: 8 }}>
                <Pressable onPress={() => setOpenSaved(open ? null : r.question_id)} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <Pill label={prettySubject(q.subject)} />
                      <Pill label={String(q.year)} />
                    </View>
                    <AppText size={14} weight="600" numberOfLines={open ? undefined : 2}>
                      {q.question}
                    </AppText>
                  </View>
                  <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={colors.muted} />
                </Pressable>
                {open ? (
                  <View style={{ gap: 6 }}>
                    {Object.entries(q.options).map(([k, v]) => (
                      <AppText
                        key={k}
                        size={13}
                        weight={k === q.answer ? "700" : "400"}
                        style={{ color: k === q.answer ? colors.success : colors.fg }}
                      >
                        {k.toUpperCase()}. {v}
                      </AppText>
                    ))}
                    <Pressable onPress={() => void removeSaved(r.question_id)} style={{ alignSelf: "flex-start", paddingVertical: 4 }}>
                      <AppText size={12} weight="600" style={{ color: colors.danger }}>
                        Remove
                      </AppText>
                    </Pressable>
                  </View>
                ) : null}
              </Panel>
            );
          })}
        </View>
      ) : null}

      <AppText muted size={11} style={{ textAlign: "center", marginTop: 4 }}>
        Questions: ALOC · for practice only
      </AppText>
    </StudyShell>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 13, height: 36, borderRadius: radii.pill, alignItems: "center", justifyContent: "center", borderWidth: 1.5 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  resume: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: radii.lg },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: radii.md },
  score: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
});
