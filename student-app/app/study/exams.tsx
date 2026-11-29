import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { CrudScreen } from "@/src/components/study";
import { AppText } from "@/src/components/ui";
import { daysUntil, EXAMS, EXAM_SUBJECTS, examLabel } from "@/src/lib/exams";
import { CACHE_KEYS } from "@/src/lib/offline";
import { useStudentKind } from "@/src/lib/student-kind";
import { formatDate, formatDateTime, type LocalMeta } from "@/src/lib/study";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Exam = LocalMeta & {
  id: string;
  course_code: string;
  title?: string | null;
  starts_at: string;
  venue?: string | null;
  notes?: string | null;
};

export default function ExamsScreen() {
  const colors = useTheme();
  const { isExamPrep, goals } = useStudentKind();

  const examSubjectOptions = useMemo(() => {
    const labels = [
      ...goals.exams.map(examLabel),
      ...goals.subjects,
      ...EXAMS.map((e) => e.label),
      ...EXAM_SUBJECTS,
    ];
    return Array.from(new Set(labels)).map((v) => ({ label: v, value: v }));
  }, [goals.exams, goals.subjects]);

  const targetDays = daysUntil(goals.date);
  const examNames = goals.exams.map(examLabel).join(" · ") || "Main exam";

  return (
    <CrudScreen<Exam>
      title={isExamPrep ? "Exam dates" : "Exams"}
      subtitle={isExamPrep ? "Mock tests, sittings & centres" : "Dates, venues and notes"}
      table="exam_entries"
      cacheKey={CACHE_KEYS.exams}
      orderBy={{ column: "starts_at", ascending: true }}
      fields={[
        isExamPrep
          ? {
              key: "course_code",
              label: "Exam / Subject",
              type: "select",
              required: true,
              options: examSubjectOptions,
            }
          : { key: "course_code", label: "Course code", placeholder: "CSC 201", required: true },
        {
          key: "title",
          label: isExamPrep ? "Paper / sitting" : "Title",
          placeholder: isExamPrep ? "Mock CBT or Morning sitting" : "First semester exam",
        },
        { key: "starts_at", label: "Starts", type: "datetime", required: true },
        {
          key: "venue",
          label: isExamPrep ? "Exam centre" : "Venue",
          placeholder: isExamPrep ? "CBT centre address" : undefined,
        },
        { key: "notes", label: "Notes", type: "multiline" },
      ]}
      addLabel={isExamPrep ? "Add sitting" : "Add exam"}
      transformDraft={(d) => ({
        ...d,
        course_code: isExamPrep ? String(d.course_code) : String(d.course_code).toUpperCase(),
      })}
      sortItems={(items) => [...items].sort((a, b) => a.starts_at.localeCompare(b.starts_at))}
      header={
        isExamPrep
          ? () => (
              <Pressable
                onPress={() => router.push("/exam-goals")}
                style={{
                  backgroundColor: colors.heroBg,
                  borderRadius: radii.xl,
                  padding: 18,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                }}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <AppText size={12} weight="700" style={{ color: colors.heroMuted }}>
                    {examNames.toUpperCase()}
                  </AppText>
                  <AppText size={20} weight="700" style={{ color: colors.heroFg }}>
                    {targetDays != null
                      ? targetDays >= 0
                        ? `${targetDays} day${targetDays === 1 ? "" : "s"} to go`
                        : "Exam date passed"
                      : "Set main exam date"}
                  </AppText>
                  {goals.date ? (
                    <AppText size={12} style={{ color: colors.heroMuted }}>
                      {formatDate(goals.date)}
                    </AppText>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.heroMuted} />
              </Pressable>
            )
          : undefined
      }
      emptyTitle={isExamPrep ? "No sittings added" : "No exams scheduled"}
      emptyBody={
        isExamPrep
          ? "Add mock tests, Post-UTME dates or CBT centre details."
          : "Add exam dates so nothing catches you off guard."
      }
      renderItem={(e) => ({
        title: e.course_code,
        subtitle: formatDateTime(e.starts_at),
        meta: [e.title, e.venue].filter(Boolean).join(" · "),
      })}
    />
  );
}
