import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DateTimeField, fromPickerString, toPickerString } from "@/src/components/date-time-picker";
import { DropdownField, PickerSheet } from "@/src/components/picker-sheet";
import { StudyShell } from "@/src/components/study";
import { AppText, Button, Field, Input, SearchBar } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { EXAMS, EXAM_SUBJECTS, examLabel, isIsoDate } from "@/src/lib/exams";
import { notify, toast } from "@/src/lib/feedback";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type SchoolCampus = { id: string; name: string; city: string | null; state: string | null };
type School = {
  id: string;
  name: string;
  short_name: string | null;
  institution_type: string;
  campuses: SchoolCampus[] | SchoolCampus | null;
};

const SCHOOL_TYPES = ["university", "polytechnic", "college_of_education", "college", "monotechnic", "other"];

function campusesOf(s: School | null | undefined): SchoolCampus[] {
  if (!s?.campuses) return [];
  return Array.isArray(s.campuses) ? s.campuses : [s.campuses];
}

function MultiSelectSheet({
  visible,
  title,
  items,
  selected,
  searchable = false,
  onToggle,
  onClear,
  onClose,
}: {
  visible: boolean;
  title: string;
  items: { id: string; label: string }[];
  selected: string[];
  searchable?: boolean;
  onToggle: (id: string) => void;
  onClear?: () => void;
  onClose: () => void;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((i) => i.label.toLowerCase().includes(q)) : items;
  }, [items, query]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 12) }]}>
        <View style={[styles.grab, { backgroundColor: colors.border }]} />
        <View style={styles.titleRow}>
          <AppText size={18} weight="700" style={{ flex: 1 }}>
            {title}{selected.length ? ` (${selected.length})` : ""}
          </AppText>
          {onClear && selected.length > 0 ? (
            <Pressable onPress={onClear} hitSlop={10} style={{ marginRight: 14 }}>
              <AppText size={14} weight="600" style={{ color: colors.muted }}>
                Clear
              </AppText>
            </Pressable>
          ) : null}
          <Pressable onPress={onClose} hitSlop={10}>
            <AppText size={15} weight="700" style={{ color: colors.accent }}>
              Done
            </AppText>
          </Pressable>
        </View>
        {searchable ? (
          <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
            <SearchBar value={query} onChangeText={setQuery} placeholder="Search…" />
          </View>
        ) : null}
        <FlatList
          data={shown}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8, gap: 6 }}
          renderItem={({ item }) => {
            const on = selected.includes(item.id);
            return (
              <Pressable
                onPress={() => onToggle(item.id)}
                style={[
                  styles.row,
                  {
                    backgroundColor: on ? colors.accentSoft : colors.surface,
                    borderColor: on ? colors.accent : "transparent",
                  },
                ]}
              >
                <AppText weight="600" size={15} style={{ flex: 1 }}>
                  {item.label}
                </AppText>
                <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? colors.accent : colors.muted} />
              </Pressable>
            );
          }}
        />
      </View>
    </Modal>
  );
}

export default function ExamGoalsScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const { setup } = useLocalSearchParams<{ setup?: string }>();
  const isSetup = setup === "1";
  const { isExamPrep, goals, loading, refresh } = useStudentKind();
  const [exams, setExams] = useState<string[]>([]);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [date, setDate] = useState("");
  const [schools, setSchools] = useState<School[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const [campusId, setCampusId] = useState("");
  const [examsOpen, setExamsOpen] = useState(false);
  const [subjectsOpen, setSubjectsOpen] = useState(false);
  const [schoolOpen, setSchoolOpen] = useState(false);
  const [campusOpen, setCampusOpen] = useState(false);
  const [course, setCourse] = useState("");
  const [score, setScore] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setExams(goals.exams);
    setSubjects(goals.subjects);
    setDate(goals.date ?? "");
    setCampusId(goals.campusId ?? "");
    setCourse(goals.course ?? "");
    setScore(goals.targetScore ? String(goals.targetScore) : "");
  }, [goals]);

  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("institutions")
      .select("id, name, short_name, institution_type, campuses(id, name, city, state)")
      .eq("is_active", true)
      .in("institution_type", SCHOOL_TYPES)
      .order("name")
      .then(({ data }) => {
        if (!cancelled) setSchools((data as School[]) || []);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!campusId || schoolId) return;
    const owner = schools.find((s) => campusesOf(s).some((c) => c.id === campusId));
    if (owner) setSchoolId(owner.id);
  }, [campusId, schoolId, schools]);

  const school = schools.find((s) => s.id === schoolId) || null;
  const schoolCampuses = campusesOf(school);
  const campus = schoolCampuses.find((c) => c.id === campusId) || null;
  const schoolItems = useMemo(
    () =>
      schools.map((s) => ({
        id: s.id,
        label: s.name,
        sub: [s.short_name, s.institution_type.replaceAll("_", " "), campusesOf(s)[0]?.city].filter(Boolean).join(" · "),
        keywords: campusesOf(s)
          .map((c) => `${c.name} ${c.city ?? ""} ${c.state ?? ""}`)
          .join(" "),
      })),
    [schools],
  );

  if (!loading && !isExamPrep) return <Redirect href="/(tabs)" />;

  function toggle(list: string[], set: (v: string[]) => void, v: string) {
    set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  }

  async function save() {
    setError(null);
    if (exams.length === 0) {
      setError("Choose at least one exam.");
      return;
    }
    if (date.trim() && !isIsoDate(date.trim())) {
      setError("Pick a valid exam date.");
      return;
    }
    const target = score.trim() ? Number(score.trim()) : 0;
    if (!Number.isInteger(target) || target < 0 || target > 400) {
      setError("Target score must be a whole number up to 400.");
      return;
    }
    setSaving(true);
    const { error: err } = await supabase.rpc("save_exam_goals", {
      p_exams: exams,
      p_subjects: subjects,
      p_date: date.trim() || null,
      p_school: school?.name ?? null,
      p_course: course.trim() || null,
      p_campus: campusId || null,
      p_target_score: target,
    });
    setSaving(false);
    if (err) {
      setError(err.message);
      return;
    }
    if (user) await AsyncStorage.setItem(`campusos.prepSetupDone.${user.id}`, "1").catch(() => undefined);
    await refresh();
    toast.success("Exam goals saved");
    if (!isSetup && router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  }

  async function skipSetup() {
    if (user) {
      await AsyncStorage.setItem(`campusos.prepSetupDone.${user.id}`, "1").catch(() => undefined);
      await supabase.from("onboarding_progress").upsert({
        user_id: user.id,
        current_step: "done",
        is_complete: true,
        updated_at: new Date().toISOString(),
      });
    }
    router.replace("/(tabs)");
  }

  function admitted() {
    notify(
      "Switch to a school account?",
      "Select your admitting school, department, and level. Your study notes and progress stay intact.",
      [
        { text: "Not yet", style: "cancel" },
        {
          text: "Continue",
          onPress: () => router.push({ pathname: "/onboarding", params: { mode: "admitted" } }),
        },
      ],
    );
  }

  return (
    <StudyShell
      title={isSetup ? "Set exam goals" : "Exam goals"}
      subtitle={isSetup ? "Subjects, exam date & target school" : undefined}
      showBack={!isSetup}
    >
      <DropdownField
        label="Exams"
        value={exams.length ? exams.map(examLabel).join(", ") : null}
        placeholder="Select exams"
        onPress={() => setExamsOpen(true)}
      />

      <DropdownField
        label="Subjects"
        value={
          subjects.length
            ? subjects.length <= 3
              ? subjects.join(", ")
              : `${subjects.length} selected (${subjects.slice(0, 2).join(", ")}…)`
            : null
        }
        placeholder="Select subjects"
        onPress={() => setSubjectsOpen(true)}
      />

      <DateTimeField
        label="Exam date"
        mode="date"
        value={fromPickerString(date, "date")}
        onChange={(d) => setDate(toPickerString(d, "date"))}
        placeholder="Optional"
        minimumDate={new Date()}
        clearable
      />

      <View style={{ gap: 6 }}>
        <DropdownField
          label="Target school (optional)"
          value={school?.name}
          placeholder={schools.length ? "Choose a school" : "Loading schools…"}
          disabled={schools.length === 0}
          onPress={() => setSchoolOpen(true)}
        />
        {school ? (
          <Pressable
            onPress={() => {
              setSchoolId("");
              setCampusId("");
            }}
            hitSlop={8}
            style={{ alignSelf: "flex-end" }}
          >
            <AppText size={12} weight="600" style={{ color: colors.muted }}>
              Clear target school
            </AppText>
          </Pressable>
        ) : null}
      </View>

      {school ? (
        <DropdownField
          label="Campus"
          value={campus ? [campus.name, campus.city].filter(Boolean).join(" · ") : null}
          placeholder="Choose a campus"
          disabled={schoolCampuses.length <= 1}
          onPress={() => setCampusOpen(true)}
        />
      ) : null}

      <Field label="Target course" hint="Optional">
        <Input placeholder="e.g. Medicine and Surgery" value={course} onChangeText={setCourse} />
      </Field>

      <Field label="Target score" hint={exams.includes("jamb") ? "Optional · JAMB is out of 400" : "Optional"}>
        <Input
          placeholder={exams.includes("jamb") ? "e.g. 280" : "e.g. 70"}
          value={score}
          onChangeText={(v) => setScore(v.replace(/[^0-9]/g, "").slice(0, 3))}
          keyboardType="number-pad"
        />
      </Field>

      {error ? (
        <View style={{ borderWidth: 1, borderColor: colors.danger, borderRadius: radii.sm, padding: 12 }}>
          <AppText size={14} style={{ color: colors.danger }}>
            {error}
          </AppText>
        </View>
      ) : null}

      <Button title="Save goals" onPress={() => void save()} loading={saving} />

      {isSetup ? (
        <Button title="Skip for now" variant="ghost" onPress={() => void skipSetup()} />
      ) : (
        <View style={{ backgroundColor: colors.surface, borderRadius: radii.lg, padding: 16, gap: 10, marginTop: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons name="school-outline" size={18} color={colors.fg} />
            <AppText weight="700">Got admitted?</AppText>
          </View>
          <Button title="Switch to school account" variant="secondary" onPress={admitted} />
        </View>
      )}

      <MultiSelectSheet
        visible={examsOpen}
        title="Select exams"
        items={EXAMS.map((e) => ({ id: e.key, label: e.label }))}
        selected={exams}
        onToggle={(k) => toggle(exams, setExams, k)}
        onClose={() => setExamsOpen(false)}
      />

      <MultiSelectSheet
        visible={subjectsOpen}
        title="Select subjects"
        searchable
        items={EXAM_SUBJECTS.map((s) => ({ id: s, label: s }))}
        selected={subjects}
        onToggle={(k) => toggle(subjects, setSubjects, k)}
        onClear={() => setSubjects([])}
        onClose={() => setSubjectsOpen(false)}
      />

      <PickerSheet
        visible={schoolOpen}
        title="Choose a school"
        searchPlaceholder="Search school or city…"
        items={schoolItems}
        selectedId={schoolId}
        onSelect={(i) => {
          const s = schools.find((x) => x.id === i.id);
          setSchoolId(i.id);
          setCampusId(campusesOf(s)[0]?.id ?? "");
          setSchoolOpen(false);
        }}
        onClose={() => setSchoolOpen(false)}
        emptyText="No matching school."
      />

      <PickerSheet
        visible={campusOpen}
        title="Choose a campus"
        searchable={false}
        items={schoolCampuses.map((c) => ({
          id: c.id,
          label: c.name,
          sub: [c.city, c.state].filter(Boolean).join(", ") || undefined,
        }))}
        selectedId={campusId}
        onSelect={(i) => {
          setCampusId(i.id);
          setCampusOpen(false);
        }}
        onClose={() => setCampusOpen(false)}
      />
    </StudyShell>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { maxHeight: "80%", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8 },
  grab: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 8 },
  titleRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingBottom: 10 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1.5,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
});
