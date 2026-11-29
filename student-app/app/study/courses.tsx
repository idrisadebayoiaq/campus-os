import { schoolOnly } from "@/src/components/school-only";
import { Redirect } from "expo-router";
import { CrudScreen } from "@/src/components/study";
import { CACHE_KEYS } from "@/src/lib/offline";
import { useStudentKind } from "@/src/lib/student-kind";
import type { Course } from "@/src/lib/study";

export default schoolOnly(CoursesScreen, { redirect: "/(tabs)/study" });

function CoursesScreen() {
  const { isExamPrep, loading } = useStudentKind();
  if (!loading && isExamPrep) return <Redirect href="/(tabs)/study" />;

  return (
    <CrudScreen<Course>
      title="Courses"
      subtitle="Your modules"
      table="student_courses"
      cacheKey={CACHE_KEYS.courses}
      fields={[
        { key: "code", label: "Course code", placeholder: "CSC 201", required: true },
        { key: "title", label: "Title", placeholder: "Data Structures", required: true },
        { key: "units", label: "Credit units", type: "number", placeholder: "3" },
        {
          key: "semester",
          label: "Semester",
          type: "select",
          defaultValue: "First",
          options: [
            { label: "First", value: "First" },
            { label: "Second", value: "Second" },
            { label: "Summer", value: "Summer" },
          ],
        },
      ]}
      addLabel="Add course"
      transformDraft={(d) => ({ ...d, code: String(d.code).toUpperCase() })}
      emptyTitle="No courses yet"
      emptyBody="Add your semester courses."
      renderItem={(c) => ({
        title: c.code,
        subtitle: c.title,
        meta: [c.units != null ? `${c.units} units` : null, c.semester].filter(Boolean).join(" · "),
      })}
    />
  );
}
