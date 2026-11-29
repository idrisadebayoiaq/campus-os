import { router } from "expo-router";
import { useMemo } from "react";
import { Group, ListRow } from "@/src/components/page";
import { CrudScreen } from "@/src/components/study";
import { EXAM_SUBJECTS } from "@/src/lib/exams";
import { CACHE_KEYS } from "@/src/lib/offline";
import { useStudentKind } from "@/src/lib/student-kind";
import type { LocalMeta } from "@/src/lib/study";

type StudyGroup = LocalMeta & {
  id: string;
  name: string;
  course_code?: string | null;
  meeting?: string | null;
  contact?: string | null;
};

export default function GroupsScreen() {
  const { isExamPrep, goals } = useStudentKind();

  const subjectOptions = useMemo(() => {
    const picked = goals.subjects ?? [];
    const ordered = [...picked, ...EXAM_SUBJECTS.filter((s) => !picked.includes(s))];
    return ordered.map((s) => ({ label: picked.includes(s) ? `${s} ★` : s, value: s }));
  }, [goals.subjects]);

  return (
    <CrudScreen<StudyGroup>
      title="Study groups"
      subtitle="Saved on this device"
      table="study_groups"
      remote={false}
      cacheKey={CACHE_KEYS.groups}
      header={() => (
        <Group>
          <ListRow
            icon="chatbubbles-outline"
            title={isExamPrep ? "Find exam-prep peers" : "Find peers & rooms"}
            subtitle="Connect in Community rooms and feeds"
            chevron
            onPress={() => router.push({ pathname: "/(tabs)/community", params: { tab: "people" } })}
          />
        </Group>
      )}
      fields={[
        {
          key: "name",
          label: "Group name",
          placeholder: isExamPrep ? "JAMB Chemistry revision" : "CSC 201 revision",
          required: true,
        },
        isExamPrep
          ? {
              key: "course_code",
              label: "Subject",
              type: "select",
              placeholder: "Optional subject",
              options: subjectOptions,
            }
          : { key: "course_code", label: "Course code", placeholder: "CSC 201" },
        {
          key: "meeting",
          label: "When / where",
          placeholder: isExamPrep ? "Saturdays 4pm, online" : "Fridays 4pm, library",
        },
        { key: "contact", label: "Group chat / contact" },
      ]}
      addLabel="Add group"
      emptyTitle="No groups yet"
      emptyBody="Keep track of your study circles, or meet peers in Community above."
      renderItem={(g) => ({
        title: g.name,
        subtitle: [g.course_code, g.meeting].filter(Boolean).join(" · "),
        meta: g.contact ?? undefined,
      })}
    />
  );
}
