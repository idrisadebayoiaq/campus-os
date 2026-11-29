import { View } from "react-native";
import { AppText } from "@/src/components/ui";
import { CrudScreen } from "@/src/components/study";
import { examLabel } from "@/src/lib/exams";
import { CACHE_KEYS } from "@/src/lib/offline";
import { useStudentKind } from "@/src/lib/student-kind";
import { formatDate, type LocalMeta } from "@/src/lib/study";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type CalendarEvent = LocalMeta & {
  id: string;
  title: string;
  starts_at: string;
  ends_at?: string | null;
};

function CalendarHero({ items }: { items: CalendarEvent[] }) {
  const colors = useTheme();
  const { isExamPrep, goals } = useStudentKind();
  const now = Date.now();
  const merged: CalendarEvent[] = [...items];
  if (isExamPrep && goals.date) {
    merged.push({
      id: "exam-goal-date",
      title: goals.exams.length ? `${goals.exams.map(examLabel).join(" · ")} exam` : "Exam date",
      starts_at: goals.date,
    });
  }
  const upcoming = merged
    .filter((e) => new Date(e.starts_at).getTime() >= now - 86400000)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  return (
    <View
      style={{
        backgroundColor: colors.heroBg,
        borderRadius: radii.xl,
        padding: 20,
        gap: 4,
      }}
    >
      <AppText size={13} style={{ color: colors.heroMuted }}>
        Next up
      </AppText>
      <AppText size={20} weight="700" style={{ color: colors.heroFg }}>
        {upcoming ? upcoming.title : "No upcoming events"}
      </AppText>
      <AppText size={13} style={{ color: colors.heroMuted }}>
        {upcoming
          ? formatDate(upcoming.starts_at)
          : isExamPrep
            ? "Add registration dates, mocks and study milestones."
            : "Add semester dates, deadlines and breaks."}
      </AppText>
    </View>
  );
}

export default function CalendarScreen() {
  const { isExamPrep } = useStudentKind();
  return (
    <CrudScreen<CalendarEvent>
      title="Calendar"
      subtitle={isExamPrep ? "Exam dates, registration & mocks" : "Academic calendar events"}
      table="academic_calendar_events"
      cacheKey={CACHE_KEYS.calendar}
      orderBy={{ column: "starts_at", ascending: true }}
      fields={[
        {
          key: "title",
          label: "Event",
          placeholder: isExamPrep ? "JAMB registration closes" : "Registration deadline",
          required: true,
        },
        { key: "starts_at", label: "Starts", type: "date", required: true },
        { key: "ends_at", label: "Ends", type: "date" },
      ]}
      addLabel="Add event"
      transformDraft={(d) => ({ ...d, source: "personal" })}
      sortItems={(items) => [...items].sort((a, b) => a.starts_at.localeCompare(b.starts_at))}
      emptyTitle="No events yet"
      emptyBody={
        isExamPrep
          ? "Add exam registration dates, mock tests and milestones."
          : "Add semester dates, deadlines and breaks."
      }
      header={(items) => <CalendarHero items={items} />}
      renderItem={(e) => ({
        title: e.title,
        subtitle:
          formatDate(e.starts_at) + (e.ends_at ? ` → ${formatDate(e.ends_at)}` : ""),
      })}
    />
  );
}
