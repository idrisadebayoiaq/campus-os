import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Group, ListRow, PageShell, Section } from "@/src/components/page";
import { DropdownField, PickerSheet, Select, type PickerItem } from "@/src/components/picker-sheet";
import { AppText, Avatar, Button, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { forgetSocialContext } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import { distanceKm, formatDistance, loadSavedLocation, type SavedLocation } from "@/src/lib/location";
import { loadCampusAuthorities, type CampusAuthorities } from "@/src/lib/profiles";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Campus = { id: string; name: string; city: string | null; state: string | null; lat: number | null; lng: number | null };
type Institution = { id: string; name: string; short_name: string | null; institution_type: string; campuses: Campus[] | Campus | null };
type Department = { id: string; name: string; faculty: string | null };

const TYPES = ["university", "polytechnic", "college_of_education", "college", "monotechnic", "other"];
const LEVELS = [
  { value: "100", label: "100 Level" },
  { value: "200", label: "200 Level" },
  { value: "300", label: "300 Level" },
  { value: "400", label: "400 Level" },
  { value: "500", label: "500 Level" },
  { value: "600", label: "600 Level" },
  { value: "ND1", label: "ND 1" },
  { value: "ND2", label: "ND 2" },
  { value: "HND1", label: "HND 1" },
  { value: "HND2", label: "HND 2" },
  { value: "Postgraduate", label: "Postgraduate" },
];

const campusesOf = (i: Institution | null | undefined): Campus[] =>
  !i?.campuses ? [] : Array.isArray(i.campuses) ? i.campuses : [i.campuses];

export default function CampusScreen() {
  const { user } = useAuth();
  const colors = useTheme();
  const { isExamPrep, goals, refresh: refreshKind } = useStudentKind();
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [home, setHome] = useState<SavedLocation | null>(null);
  const [institutionId, setInstitutionId] = useState("");
  const [campusId, setCampusId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [department, setDepartment] = useState("");
  const [typingDept, setTypingDept] = useState(false);
  const [level, setLevel] = useState("");
  const [initial, setInitial] = useState({ institutionId: "", campusId: "", department: "", level: "" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState<"school" | "campus" | "dept" | null>(null);
  const [authorities, setAuthorities] = useState<CampusAuthorities>({ officials: [], student_leaders: [] });

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const [inst, mem, prof, loc] = await Promise.all([
        supabase
          .from("institutions")
          .select("id, name, short_name, institution_type, campuses(id, name, city, state, lat, lng)")
          .eq("is_active", true)
          .in("institution_type", TYPES)
          .order("name"),
        supabase.from("campus_memberships").select("institution_id, campus_id, department, department_id, year_of_study").eq("user_id", user.id).eq("is_primary", true).maybeSingle(),
        supabase.from("student_profiles").select("academic_level, department_name").eq("user_id", user.id).maybeSingle(),
        loadSavedLocation(supabase, user.id),
      ]);
      setInstitutions((inst.data as Institution[]) ?? []);
      setHome(loc);
      const start = {
        institutionId: mem.data?.institution_id ?? "",
        campusId: mem.data?.campus_id ?? "",
        department: String(prof.data?.department_name ?? mem.data?.department ?? ""),
        level: String(prof.data?.academic_level ?? mem.data?.year_of_study ?? ""),
      };
      setInitial(start);
      setInstitutionId(start.institutionId);
      setCampusId(start.campusId);
      setDepartmentId(mem.data?.department_id ?? "");
      setDepartment(start.department);
      setLevel(start.level);
      setLoading(false);
    })();
  }, [user]);

  useEffect(() => {
    setDepartments([]);
    if (!institutionId) return;
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("departments")
        .select("id, name, faculties(name)")
        .eq("institution_id", institutionId)
        .order("name");
      if (cancelled) return;
      const list: Department[] = (data || []).map((d) => {
        const f = (d as { faculties?: { name: string } | { name: string }[] | null }).faculties;
        return {
          id: d.id as string,
          name: d.name as string,
          faculty: (Array.isArray(f) ? f[0]?.name : f?.name) ?? null,
        };
      });
      setDepartments(list);
    })();
    return () => {
      cancelled = true;
    };
  }, [institutionId]);

  useEffect(() => {
    if (!institutionId || isExamPrep) {
      setAuthorities({ officials: [], student_leaders: [] });
      return;
    }
    let cancelled = false;
    void loadCampusAuthorities(institutionId)
      .then((res) => {
        if (!cancelled && res) setAuthorities(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [institutionId, isExamPrep]);

  useEffect(() => {
    if (typingDept || departmentId || !department.trim()) return;
    const match = departments.find((d) => d.name.toLowerCase() === department.trim().toLowerCase());
    if (match) setDepartmentId(match.id);
  }, [departments, department, departmentId, typingDept]);

  const distance = useMemo(() => {
    const map = new Map<string, number>();
    if (!home) return map;
    for (const i of institutions) {
      let best = Infinity;
      for (const c of campusesOf(i)) if (c.lat != null && c.lng != null) best = Math.min(best, distanceKm(home, { lat: c.lat, lng: c.lng }));
      if (best < Infinity) map.set(i.id, best);
    }
    return map;
  }, [institutions, home]);

  const schoolItems: PickerItem[] = useMemo(
    () =>
      [...institutions]
        .sort((a, b) => (distance.get(a.id) ?? Infinity) - (distance.get(b.id) ?? Infinity))
        .map((i) => {
          const km = distance.get(i.id);
          return {
            id: i.id,
            label: i.name,
            sub: [i.short_name, campusesOf(i)[0]?.city, km != null ? formatDistance(km) : null].filter(Boolean).join(" · "),
            keywords: campusesOf(i).map((c) => `${c.name} ${c.city ?? ""} ${c.state ?? ""}`).join(" "),
          };
        }),
    [institutions, distance],
  );

  const school = institutions.find((i) => i.id === institutionId) ?? null;
  const campuses = campusesOf(school);
  const campus = campuses.find((c) => c.id === campusId) ?? null;
  const selectedDept = departments.find((d) => d.id === departmentId) ?? null;
  const effectiveDept = selectedDept?.name ?? department.trim();
  const dirty =
    institutionId !== initial.institutionId ||
    campusId !== initial.campusId ||
    effectiveDept !== initial.department ||
    level !== initial.level;

  async function save() {
    if (!user || !school || !campusId) {
      notify("Pick your school and campus", undefined, undefined, { tone: "danger" });
      return;
    }
    setSaving(true);
    try {
      const dept = effectiveDept || null;
      const lvl = level || null;
      const { data: res, error } = await supabase.rpc("complete_admission", {
        p_institution: school.id,
        p_campus: campusId,
        p_department_id: selectedDept?.id ?? null,
        p_department_name: dept,
        p_level: lvl,
      });
      if (error) throw new Error(error.message);
      forgetSocialContext();
      await AsyncStorage.setItem(`campusos.hasCampus.${user.id}`, "1").catch(() => undefined);
      await refreshKind();
      setInitial({ institutionId, campusId, department: dept ?? "", level: lvl ?? "" });
      const added = Number((res as { classes_added?: number } | null)?.classes_added ?? 0);
      toast.success(added > 0 ? `Campus saved · ${added} class${added === 1 ? "" : "es"} added` : "Campus saved");
    } catch (e) {
      notify("Couldn't save", e instanceof Error ? e.message : "Try again.", undefined, { tone: "danger" });
    } finally {
      setSaving(false);
    }
  }

  if (isExamPrep) {
    const targetSub = [goals.school, goals.course].filter(Boolean).join(" · ") || "Not set yet — tap to pick";
    return (
      <PageShell title="Campus">
        <Group>
          <ListRow icon="flag-outline" title="Target school" subtitle={targetSub} onPress={() => router.push("/exam-goals")} />
          <ListRow
            icon="school-outline"
            title="Got admitted?"
            subtitle="Switch to a school account"
            onPress={() => router.push({ pathname: "/onboarding", params: { mode: "admitted" } })}
          />
        </Group>
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Campus"
      loading={loading}
      footer={dirty ? <Button title="Save changes" onPress={() => void save()} loading={saving} /> : undefined}
    >
      <View style={[styles.hero, { backgroundColor: colors.heroBg }]}>
        <View style={[styles.heroIcon, { backgroundColor: colors.accent }]}>
          <Ionicons name="school" size={24} color={colors.onAccent} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText weight="700" size={18} style={{ color: colors.heroFg }} numberOfLines={2}>
            {school?.name ?? "No school yet"}
          </AppText>
          <AppText size={13} style={{ color: colors.heroMuted }} numberOfLines={1}>
            {[campus?.name, campus?.city].filter(Boolean).join(" · ") || "Select your school below"}
          </AppText>
        </View>
      </View>

      <Section title="School">
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <DropdownField
            label="School"
            value={school?.name}
            placeholder="Select school"
            onPress={() => setSheet("school")}
          />
          <DropdownField
            label="Campus"
            value={campus?.name}
            placeholder="Select campus"
            disabled={!school || campuses.length <= 1}
            onPress={() => (school ? setSheet("campus") : setSheet("school"))}
          />
        </View>
      </Section>

      <Section title="Academics">
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          {departments.length > 0 && !typingDept ? (
            <>
              <DropdownField
                label="Department"
                value={selectedDept?.name ?? (department || null)}
                placeholder="Select department"
                onPress={() => setSheet("dept")}
              />
              <Pressable
                hitSlop={6}
                onPress={() => {
                  setTypingDept(true);
                  setDepartmentId("");
                }}
              >
                <AppText size={12} weight="600" style={{ color: colors.accent }}>
                  My department isn&apos;t listed
                </AppText>
              </Pressable>
            </>
          ) : (
            <Input
              value={department}
              onChangeText={(t) => {
                setDepartment(t);
                setDepartmentId("");
              }}
              placeholder="Department, e.g. Computer Science"
              maxLength={80}
            />
          )}
          <Select
            label="Level"
            value={level || null}
            options={LEVELS}
            placeholder="Select level"
            onChange={setLevel}
          />
        </View>
      </Section>

      {authorities.officials.length > 0 ? (
        <Section title="School officials">
          <Group>
            {authorities.officials.map((o) => (
              <ListRow
                key={o.user_id}
                title={o.name}
                subtitle={[o.title, o.scope_label, o.office_location].filter(Boolean).join(" · ")}
                right={<Avatar label={o.name} uri={o.avatar_url} size={34} />}
                onPress={() => router.push(`/authority/${o.user_id}` as never)}
              />
            ))}
          </Group>
        </Section>
      ) : null}

      {authorities.student_leaders.length > 0 ? (
        <Section title="Student leaders">
          <Group>
            {authorities.student_leaders.map((s) => (
              <ListRow
                key={`${s.user_id}-${s.title}`}
                title={s.name}
                subtitle={[s.title, s.scope_label || "Whole school"].filter(Boolean).join(" · ")}
                right={<Avatar label={s.name} uri={s.avatar_url} size={34} />}
                onPress={() => router.push(`/authority/${s.user_id}` as never)}
              />
            ))}
          </Group>
        </Section>
      ) : null}

      <PickerSheet
        visible={sheet === "school"}
        title="Your school"
        items={schoolItems}
        selectedId={institutionId}
        searchPlaceholder="Search schools"
        onSelect={({ id }) => {
          const inst = institutions.find((i) => i.id === id);
          setInstitutionId(id);
          setCampusId(campusesOf(inst)[0]?.id ?? "");
          setDepartmentId("");
          setTypingDept(false);
          setSheet(campusesOf(inst).length > 1 ? "campus" : null);
        }}
        onClose={() => setSheet(null)}
      />
      <PickerSheet
        visible={sheet === "campus"}
        title="Campus"
        searchable={campuses.length > 8}
        items={campuses.map((c) => ({ id: c.id, label: c.name, sub: [c.city, c.state].filter(Boolean).join(", ") }))}
        selectedId={campusId}
        onSelect={({ id }) => {
          setCampusId(id);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <PickerSheet
        visible={sheet === "dept"}
        title="Department"
        searchPlaceholder="Search department"
        items={departments.map((d) => ({ id: d.id, label: d.name, sub: d.faculty ?? undefined }))}
        selectedId={departmentId}
        onSelect={({ id }) => {
          const d = departments.find((x) => x.id === id);
          setDepartmentId(id);
          if (d) setDepartment(d.name);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
    </PageShell>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: "row", alignItems: "center", gap: 14, padding: 18, borderRadius: radii.xl },
  heroIcon: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
  card: { borderRadius: radii.lg, padding: 16, gap: 12 },
});
