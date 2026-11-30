import { schoolOnly } from "@/src/components/school-only";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { Empty, Pill } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { StudyShell, SyncBanner } from "@/src/components/study";
import { AppText, Button, Card } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { errorText, formatWhen } from "@/src/lib/community";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type SchoolAnn = {
  id: string;
  title: string;
  body: string;
  scope: "school" | "faculty" | "department";
  author_label: string | null;
  author_user_id: string | null;
  created_at: string;
};

type ClassAnn = {
  id: string;
  class_id: string;
  course_code: string;
  title: string;
  body: string;
  author_role: string;
  created_at: string;
};

type FeedItem =
  | { kind: "school"; key: string; authorUserId: string | null; authorName: string; title: string; body: string; tag: string; meta: string; created_at: string }
  | { kind: "class"; key: string; classId: string; title: string; body: string; tag: string; meta: string; created_at: string };

const FILTERS = [
  { value: "all", label: "All announcements" },
  { value: "school", label: "School & SUG" },
  { value: "class", label: "Classes" },
];

export default schoolOnly(StudyAnnouncementsScreen, { redirect: "/(tabs)/study" });

function StudyAnnouncementsScreen() {
  const { user } = useAuth();
  const colors = useTheme();
  const [schoolName, setSchoolName] = useState<string | null>(null);
  const [schoolAnns, setSchoolAnns] = useState<SchoolAnn[]>([]);
  const [classAnns, setClassAnns] = useState<ClassAnn[]>([]);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setError(null);
    try {
      const [{ data: mem }, { data: enrs }] = await Promise.all([
        supabase
          .from("campus_memberships")
          .select("institution_id, institutions(name)")
          .eq("user_id", user.id)
          .eq("is_primary", true)
          .maybeSingle(),
        supabase
          .from("class_enrollments")
          .select("class_id, class_offerings(course_code)")
          .eq("student_user_id", user.id)
          .eq("status", "active"),
      ]);

      const inst = mem?.institutions
        ? Array.isArray(mem.institutions)
          ? mem.institutions[0]
          : mem.institutions
        : null;
      setSchoolName((inst as { name?: string } | null)?.name ?? null);

      const classMap = new Map<string, string>();
      for (const e of enrs ?? []) {
        const cls = Array.isArray(e.class_offerings) ? e.class_offerings[0] : e.class_offerings;
        if (e.class_id && cls?.course_code) classMap.set(e.class_id as string, cls.course_code as string);
      }
      const classIds = Array.from(classMap.keys());

      const [schoolRes, classRes] = await Promise.all([
        mem?.institution_id
          ? supabase
              .from("school_announcements")
              .select("id, title, body, scope, author_label, author_user_id, created_at")
              .eq("institution_id", mem.institution_id)
              .in("audience", ["all", "students"])
              .order("created_at", { ascending: false })
              .limit(40)
          : Promise.resolve({ data: [] as SchoolAnn[], error: null }),
        classIds.length
          ? supabase
              .from("class_announcements")
              .select("id, class_id, title, body, author_role, created_at")
              .in("class_id", classIds)
              .order("created_at", { ascending: false })
              .limit(40)
          : Promise.resolve({ data: [] as Omit<ClassAnn, "course_code">[], error: null }),
      ]);

      if (schoolRes.error) throw schoolRes.error;
      if (classRes.error) throw classRes.error;

      setSchoolAnns((schoolRes.data as SchoolAnn[]) ?? []);
      setClassAnns(
        ((classRes.data ?? []) as Omit<ClassAnn, "course_code">[]).map((c) => ({
          ...c,
          course_code: classMap.get(c.class_id) ?? "Class",
        })),
      );
    } catch (e) {
      setError(errorText(e, "Could not load announcements."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const items = useMemo<FeedItem[]>(() => {
    const schoolItems: FeedItem[] = schoolAnns.map((s) => ({
      kind: "school",
      key: `s-${s.id}`,
      authorUserId: s.author_user_id ?? null,
      authorName: s.author_label || "School authority",
      title: s.title,
      body: s.body,
      tag: s.scope === "department" ? "Department" : s.scope === "faculty" ? "Faculty" : "School",
      meta: [s.author_label || "School authority", formatWhen(s.created_at)].join(" · "),
      created_at: s.created_at,
    }));
    const classItems: FeedItem[] = classAnns.map((c) => ({
      kind: "class",
      key: `c-${c.id}`,
      classId: c.class_id,
      title: c.title,
      body: c.body,
      tag: c.course_code,
      meta: [c.author_role === "class_rep" ? "Class rep" : "Lecturer", formatWhen(c.created_at)].join(" · "),
      created_at: c.created_at,
    }));
    const combined =
      filter === "school" ? schoolItems : filter === "class" ? classItems : [...schoolItems, ...classItems];
    return combined.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [schoolAnns, classAnns, filter]);

  return (
    <StudyShell
      title="Announcements"
      subtitle={schoolName ?? "School & class updates"}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
      banner={<SyncBanner error={error} />}
    >
      <View style={{ backgroundColor: colors.heroBg, borderRadius: radii.xl, padding: 18, gap: 4 }}>
        <AppText size={13} style={{ color: colors.heroMuted }}>
          {schoolName || "Your campus"}
        </AppText>
        <AppText size={18} weight="700" style={{ color: colors.heroFg }}>
          Official notices & class updates
        </AppText>
      </View>

      <Select compact label="Show" value={filter} options={FILTERS} onChange={setFilter} />

      {loading ? null : items.length === 0 ? (
        <Empty
          icon="megaphone-outline"
          title="No announcements yet"
          body="School, faculty, department and class updates appear here."
        />
      ) : (
        <View style={{ gap: 10 }}>
          {items.map((item) => (
            <Card key={item.key} style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Pill label={item.tag} tone={item.kind === "school" ? "warn" : "neutral"} />
                <AppText muted size={12}>
                  {item.meta}
                </AppText>
              </View>
              <AppText size={16} weight="700">
                {item.title}
              </AppText>
              <AppText size={14}>{item.body}</AppText>
              {item.kind === "school" && item.authorUserId ? (
                <Pressable onPress={() => router.push(`/authority/${item.authorUserId}` as never)} hitSlop={6}>
                  <AppText size={13} weight="700" style={{ color: colors.accent }}>
                    {`View ${item.authorName} profile →`}
                  </AppText>
                </Pressable>
              ) : null}
              {item.kind === "class" ? (
                <Button
                  title={`Open ${item.tag}`}
                  variant="secondary"
                  compact
                  onPress={() => router.push({ pathname: "/study/class/[id]", params: { id: item.classId } })}
                />
              ) : null}
            </Card>
          ))}
        </View>
      )}
    </StudyShell>
  );
}
