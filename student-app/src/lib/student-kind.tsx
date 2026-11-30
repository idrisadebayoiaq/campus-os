import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/src/lib/auth";
import { forgetStudentCampus } from "@/src/lib/campus";
import { supabase } from "@/src/lib/supabase";

const cacheKey = (uid: string) => `campusos.studentKind.v1.${uid}`;

/**
 * Which kind of student this is decides which features they see:
 *  - "enrolled": in school (courses, timetable, classes, housing, AI tutor free with a limit)
 *  - "exam_prep": preparing for JAMB, WAEC, NECO or similar (exam countdown and plan; AI tutor and
 *    past questions come with Premium)
 */
export type StudentKind = "enrolled" | "exam_prep";

export type ExamGoals = {
  exams: string[];
  subjects: string[];
  date: string | null;
  school: string | null;
  course: string | null;
  /** Campus of the school they want, used to show housing and marketplace listings there */
  campusId: string | null;
  /** Score they are aiming for (JAMB is out of 400) */
  targetScore: number | null;
};

type Ctx = {
  kind: StudentKind;
  isExamPrep: boolean;
  goals: ExamGoals;
  /** True until the first read finishes for the signed-in user */
  loading: boolean;
  refresh: () => Promise<void>;
};

const EMPTY: ExamGoals = { exams: [], subjects: [], date: null, school: null, course: null, campusId: null, targetScore: null };

const StudentKindContext = createContext<Ctx>({
  kind: "enrolled",
  isExamPrep: false,
  goals: EMPTY,
  loading: false,
  refresh: async () => undefined,
});

export const useStudentKind = () => useContext(StudentKindContext);

export function StudentKindProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const uid = user?.id ?? null;
  const [kind, setKind] = useState<StudentKind>("enrolled");
  const [goals, setGoals] = useState<ExamGoals>(EMPTY);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    forgetStudentCampus();
    if (!uid) {
      setKind("enrolled");
      setGoals(EMPTY);
      setLoadedFor(null);
      return;
    }
    try {
      const { data, error } = await supabase
        .from("student_profiles")
        .select("kind, exam_targets, exam_subjects, exam_date, exam_target_score, target_school, target_course, target_campus_id")
        .eq("user_id", uid)
        .maybeSingle();
      if (error) return;
      const nextKind: StudentKind = data?.kind === "exam_prep" ? "exam_prep" : "enrolled";
      const nextGoals: ExamGoals = data
        ? {
            exams: (data.exam_targets as string[] | null) ?? [],
            subjects: (data.exam_subjects as string[] | null) ?? [],
            date: (data.exam_date as string | null) ?? null,
            school: (data.target_school as string | null) ?? null,
            course: (data.target_course as string | null) ?? null,
            campusId: (data.target_campus_id as string | null) ?? null,
            targetScore: data.exam_target_score == null ? null : Number(data.exam_target_score),
          }
        : EMPTY;
      setKind(nextKind);
      setGoals(nextGoals);
      void AsyncStorage.setItem(cacheKey(uid), JSON.stringify({ kind: nextKind, goals: nextGoals })).catch(() => undefined);
    } finally {
      setLoadedFor(uid);
    }
  }, [uid]);

  // Show the saved answer at once (the tabs wait on it), then confirm with the server.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (uid) {
        const raw = await AsyncStorage.getItem(cacheKey(uid)).catch(() => null);
        if (raw && !cancelled) {
          try {
            const saved = JSON.parse(raw) as { kind: StudentKind; goals: ExamGoals };
            setKind(saved.kind === "exam_prep" ? "exam_prep" : "enrolled");
            setGoals({ ...EMPTY, ...saved.goals });
            setLoadedFor(uid);
          } catch {
            /* broken cache: wait for the server */
          }
        }
      }
      if (!cancelled) await refresh();
    })();
    return () => {
      cancelled = true;
    };
  }, [uid, refresh]);

  const loading = Boolean(uid) && loadedFor !== uid;
  const value = useMemo<Ctx>(
    () => ({ kind, isExamPrep: kind === "exam_prep", goals, loading, refresh }),
    [kind, goals, loading, refresh],
  );
  return <StudentKindContext.Provider value={value}>{children}</StudentKindContext.Provider>;
}
