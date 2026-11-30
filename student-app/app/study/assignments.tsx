import { router } from "expo-router";
import { useMemo } from "react";
import { CrudScreen } from "@/src/components/study";
import { EXAM_SUBJECTS } from "@/src/lib/exams";
import { CACHE_KEYS } from "@/src/lib/offline";
import { useStudentKind } from "@/src/lib/student-kind";
import { formatDateTime, type Assignment } from "@/src/lib/study";
import { celebrateWin } from "@/src/lib/win";

export default function AssignmentsScreen() {
  const { isExamPrep, goals } = useStudentKind();

  const subjectOptions = useMemo(() => {
    const picked = goals.subjects ?? [];
    const ordered = [...picked, ...EXAM_SUBJECTS.filter((s) => !picked.includes(s))];
    return ordered.map((s) => ({ label: picked.includes(s) ? `${s} ★` : s, value: s }));
  }, [goals.subjects]);

  return (
    <CrudScreen<Assignment>
      title={isExamPrep ? "Study tasks" : "Assignments"}
      subtitle={isExamPrep ? "Revision tasks & deadlines" : "Tasks and due dates"}
      table="academic_tasks"
      cacheKey={CACHE_KEYS.assignments}
      fields={[
        {
          key: "title",
          label: "Title",
          placeholder: isExamPrep ? "Solve 30 Physics questions" : "Chapter 3 problem set",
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
        { key: "due_at", label: "Due", type: "datetime" },
        {
          key: "priority",
          label: "Priority",
          type: "select",
          defaultValue: "medium",
          options: [
            { label: "Low", value: "low" },
            { label: "Medium", value: "medium" },
            { label: "High", value: "high" },
          ],
        },
        { key: "description", label: "Notes", type: "multiline" },
      ]}
      addLabel={isExamPrep ? "Add task" : "Add assignment"}
      transformDraft={(d) => ({
        ...d,
        course_code: d.course_code ? (isExamPrep ? String(d.course_code) : String(d.course_code).toUpperCase()) : null,
        is_done: false,
      })}
      sortItems={(items) =>
        [...items].sort((a, b) => {
          if (!!a.is_done !== !!b.is_done) return a.is_done ? 1 : -1;
          return (a.due_at ?? "9999").localeCompare(b.due_at ?? "9999");
        })
      }
      emptyTitle={isExamPrep ? "No tasks yet" : "Nothing due"}
      emptyBody={isExamPrep ? "Add revision goals or practice sets to tick off." : "Add assignments and tick them off when done."}
      renderItem={(a, api) => {
        const assignmentId = (a as Assignment & { assignment_id?: string | null }).assignment_id;
        return {
          title: a.title,
          subtitle: [a.course_code, a.due_at ? `Due ${formatDateTime(a.due_at)}` : null]
            .filter(Boolean)
            .join(" · "),
          meta: [assignmentId ? "Class assignment" : null, a.priority ? `${a.priority} priority` : null]
            .filter(Boolean)
            .join(" · "),
          done: !!a.is_done,
          onPress: assignmentId
            ? () => router.push({ pathname: "/study/assignment/[id]", params: { id: assignmentId } })
            : () =>
                void api.update(a.id, { is_done: !a.is_done }).then((r) => {
                  if (!r.error && !a.is_done) celebrateWin("task", { title: isExamPrep ? "Study task done" : "Task done" });
                }),
        };
      }}
    />
  );
}
