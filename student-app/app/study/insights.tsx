import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, View } from "react-native";
import { Group, ListRow } from "@/src/components/page";
import { StudyShell, SyncBanner } from "@/src/components/study";
import { AppText, Card } from "@/src/components/ui";
import { daysUntil, examLabel } from "@/src/lib/exams";
import { CACHE_KEYS } from "@/src/lib/offline";
import { useStudentKind } from "@/src/lib/student-kind";
import {
  calcCgpa,
  type Assignment,
  type GradeEntry,
  type LocalMeta,
  type StudySession,
} from "@/src/lib/study";
import { useStudyTable } from "@/src/lib/use-study-table";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Cbt = LocalMeta & { id: string; course_code?: string | null; total?: number | null; correct?: number | null };

function Stat({ label, value, hint, onPress }: { label: string; value: string; hint?: string; onPress?: () => void }) {
  const inner = (
    <Card style={{ flexGrow: 1, width: "47%", gap: 4 }}>
      <AppText muted size={12}>
        {label}
      </AppText>
      <AppText size={26} weight="700">
        {value}
      </AppText>
      {hint ? (
        <AppText muted size={12} numberOfLines={1}>
          {hint}
        </AppText>
      ) : null}
    </Card>
  );
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [{ flexGrow: 1, width: "47%", opacity: pressed ? 0.8 : 1 }]}>
        <Card style={{ gap: 4 }}>
          <AppText muted size={12}>
            {label}
          </AppText>
          <AppText size={26} weight="700">
            {value}
          </AppText>
          {hint ? (
            <AppText muted size={12} numberOfLines={1}>
              {hint}
            </AppText>
          ) : null}
        </Card>
      </Pressable>
    );
  }
  return inner;
}

export default function InsightsScreen() {
  const colors = useTheme();
  const { isExamPrep, goals, loading: kindLoading } = useStudentKind();
  const sessions = useStudyTable<StudySession>({ table: "study_sessions", cacheKey: CACHE_KEYS.focus });
  const grades = useStudyTable<GradeEntry>({
    table: "grade_entries",
    cacheKey: CACHE_KEYS.grades,
    enabled: !kindLoading && !isExamPrep,
  });
  const tasks = useStudyTable<Assignment>({ table: "academic_tasks", cacheKey: CACHE_KEYS.assignments });
  const cbt = useStudyTable<Cbt>({ table: "cbt_attempts", cacheKey: CACHE_KEYS.cbt });

  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const weekMinutes = sessions.items
    .filter((s) => s.created_at && new Date(s.created_at).getTime() >= weekAgo)
    .reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
  const totalMinutes = sessions.items.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);

  // Last 7 days bar chart
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (6 - i));
    const minutes = sessions.items
      .filter((s) => s.created_at && new Date(s.created_at).toDateString() === d.toDateString())
      .reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
    return { label: d.toLocaleDateString(undefined, { weekday: "narrow" }), minutes };
  });
  const maxMinutes = Math.max(30, ...days.map((d) => d.minutes));

  const { cgpa } = calcCgpa(grades.items);
  const done = tasks.items.filter((t) => t.is_done).length;
  const scored = cbt.items.filter((a) => a.total && a.correct != null);
  const avgCbt = scored.length
    ? Math.round(
        (scored.reduce((sum, a) => sum + (a.correct as number) / (a.total as number), 0) /
          scored.length) *
          100,
      )
    : null;

  const subjectStats = useMemo(() => {
    const map = new Map<string, { sum: number; count: number; best: number }>();
    for (const a of scored) {
      const label = (a.course_code || "Practice").trim();
      const pct = Math.round(((a.correct as number) / (a.total as number)) * 100);
      const cur = map.get(label) ?? { sum: 0, count: 0, best: 0 };
      map.set(label, { sum: cur.sum + pct, count: cur.count + 1, best: Math.max(cur.best, pct) });
    }
    return Array.from(map.entries())
      .map(([name, v]) => ({ name, avg: Math.round(v.sum / v.count), count: v.count, best: v.best }))
      .sort((a, b) => a.avg - b.avg);
  }, [scored]);

  const examDays = daysUntil(goals.date);
  const examNames = goals.exams.map(examLabel).join(" · ");
  const all = isExamPrep ? [sessions, tasks, cbt] : [sessions, grades, tasks, cbt];

  return (
    <StudyShell
      title="Insights"
      subtitle={isExamPrep ? "Your prep progress" : "Your study trends"}
      refreshing={all.some((s) => s.refreshing)}
      onRefresh={() => all.forEach((s) => void s.refresh())}
      banner={
        <SyncBanner
          offline={all.some((s) => s.offline)}
          pending={all.reduce((n, s) => n + s.pendingCount, 0)}
        />
      }
    >
      <View style={{ backgroundColor: colors.heroBg, borderRadius: radii.xl, padding: 22, gap: 14 }}>
        <View>
          <AppText size={13} style={{ color: colors.heroMuted }}>
            Focus time this week
          </AppText>
          <AppText size={36} weight="700" style={{ color: colors.heroFg }}>
            {weekMinutes} min
          </AppText>
        </View>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, height: 80 }}>
          {days.map((d, i) => (
            <View key={i} style={{ flex: 1, alignItems: "center", gap: 4 }}>
              <View
                style={{
                  width: "100%",
                  height: Math.max(4, (d.minutes / maxMinutes) * 56),
                  borderRadius: 6,
                  backgroundColor: d.minutes ? colors.heroFg : "rgba(255,255,255,0.2)",
                }}
              />
              <AppText size={11} style={{ color: colors.heroMuted }}>
                {d.label}
              </AppText>
            </View>
          ))}
        </View>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Stat label="All-time focus" value={`${Math.round((totalMinutes / 60) * 10) / 10}h`} hint={`${sessions.items.length} sessions`} />
        {isExamPrep ? (
          <Stat
            label="Exam countdown"
            value={examDays != null ? (examDays >= 0 ? `${examDays}d` : "Passed") : "Set date"}
            hint={examNames || "Tap Exam goals"}
            onPress={() => router.push("/exam-goals")}
          />
        ) : (
          <Stat label="CGPA" value={cgpa != null ? cgpa.toFixed(2) : "—"} hint={`${grades.items.length} graded courses`} />
        )}
        <Stat label="Tasks done" value={`${done}/${tasks.items.length}`} onPress={() => router.push("/study/assignments")} />
        <Stat label="CBT average" value={avgCbt != null ? `${avgCbt}%` : "—"} hint={`${scored.length} attempts`} onPress={() => router.push("/study/cbt")} />
      </View>

      {isExamPrep && subjectStats.length > 0 ? (
        <View style={{ gap: 8 }}>
          <AppText muted size={12} weight="700" style={{ marginLeft: 4 }}>
            CBT BY SUBJECT
          </AppText>
          <Group>
            {subjectStats.map((s) => (
              <ListRow
                key={s.name}
                icon="stats-chart-outline"
                title={s.name}
                subtitle={`${s.count} attempt${s.count === 1 ? "" : "s"} · Best ${s.best}%`}
                value={`${s.avg}%`}
                valueTone={s.avg >= 70 ? "success" : s.avg >= 50 ? "warn" : "danger"}
                onPress={() => router.push("/study/cbt")}
              />
            ))}
          </Group>
        </View>
      ) : null}
    </StudyShell>
  );
}
