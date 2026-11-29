import { schoolOnly } from "@/src/components/school-only";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { Empty } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { Row, StudyShell, SyncBanner } from "@/src/components/study";
import { AppText, Button, Card, Field, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { notify, toast } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type ClassRow = {
  id: string;
  course_code: string;
  course_title: string;
};

type Assignment = {
  id: string;
  class_id: string;
  title: string;
  description: string | null;
  due_at: string | null;
  max_score: number | null;
};

type SubStatus = {
  assignment_id: string;
  submitted_at: string;
  score: number | null;
  graded_at: string | null;
};

type LiveSession = {
  id: string;
  class_id: string;
  title: string;
  mode: string;
  scheduled_at: string;
  status: string;
  room_name: string;
};

export default schoolOnly(StudyClassesScreen, { redirect: "/(tabs)/study" });

function StudyClassesScreen() {
  const { user } = useAuth();
  const colors = useTheme();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [pending, setPending] = useState<ClassRow[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [subs, setSubs] = useState<Record<string, SubStatus>>({});
  const [live, setLive] = useState<LiveSession[]>([]);
  const [classFilter, setClassFilter] = useState("all");
  const [joinCode, setJoinCode] = useState("");
  const [joining, setJoining] = useState(false);

  const load = useCallback(async () => {
    if (!user) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setError(null);
    try {
      const { data: enrollments, error: enrErr } = await supabase
        .from("class_enrollments")
        .select("class_id, status, class_offerings(id, course_code, course_title)")
        .eq("student_user_id", user.id)
        .in("status", ["active", "invited"]);
      if (enrErr) throw enrErr;

      const rows: ClassRow[] = [];
      const invitedRows: ClassRow[] = [];
      const ids: string[] = [];
      for (const e of enrollments || []) {
        const c = Array.isArray(e.class_offerings) ? e.class_offerings[0] : e.class_offerings;
        if (!c?.id) continue;
        const item = { id: c.id, course_code: c.course_code, course_title: c.course_title };
        if (e.status === "invited") {
          invitedRows.push(item);
        } else {
          ids.push(c.id);
          rows.push(item);
        }
      }
      setClasses(rows);
      setPending(invitedRows);

      if (ids.length) {
        const [{ data: asg, error: asgErr }, { data: lives, error: liveErr }] = await Promise.all([
          supabase
            .from("class_assignments")
            .select("id, class_id, title, description, due_at, max_score")
            .in("class_id", ids)
            .order("due_at", { ascending: true })
            .limit(40),
          supabase
            .from("class_live_sessions")
            .select("id, class_id, title, mode, scheduled_at, status, room_name")
            .in("class_id", ids)
            .in("status", ["scheduled", "live"])
            .order("scheduled_at", { ascending: true })
            .limit(20),
        ]);
        if (asgErr) throw asgErr;
        if (liveErr) throw liveErr;
        const asgList = (asg as Assignment[]) || [];
        setAssignments(asgList);
        setLive((lives as LiveSession[]) || []);

        if (asgList.length) {
          const { data: mySubs } = await supabase
            .from("class_assignment_submissions")
            .select("assignment_id, submitted_at, score, graded_at")
            .eq("student_user_id", user.id)
            .in(
              "assignment_id",
              asgList.map((a) => a.id),
            );
          const map: Record<string, SubStatus> = {};
          for (const s of (mySubs as SubStatus[]) || []) map[s.assignment_id] = s;
          setSubs(map);
        } else {
          setSubs({});
        }
      } else {
        setAssignments([]);
        setSubs({});
        setLive([]);
      }
    } catch (e) {
      setError(
        e && typeof e === "object" && "message" in e
          ? String((e as { message: unknown }).message)
          : "Could not load classes.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onJoin() {
    if (!joinCode.trim()) return;
    setJoining(true);
    const { data: classId, error: joinErr } = await supabase.rpc("join_class_by_code", {
      p_code: joinCode.trim(),
    });
    if (joinErr || !classId || !user) {
      setJoining(false);
      notify("Couldn't join", joinErr?.message ?? "Try again.", undefined, { tone: "danger" });
      return;
    }
    const { data: enr } = await supabase
      .from("class_enrollments")
      .select("status")
      .eq("class_id", classId as string)
      .eq("student_user_id", user.id)
      .maybeSingle();
    setJoining(false);
    setJoinCode("");
    if (enr?.status === "invited") {
      notify("Request sent", "Waiting for lecturer approval.");
      void load();
      return;
    }
    toast.success("Joined class");
    void load();
    router.push({ pathname: "/study/class/[id]", params: { id: classId as string } });
  }

  function cancelRequest(c: ClassRow) {
    notify(`Cancel request for ${c.course_code}?`, undefined, [
      { text: "Keep", style: "cancel" },
      {
        text: "Cancel request",
        style: "destructive",
        onPress: () => {
          void (async () => {
            const { error: err } = await supabase.rpc("leave_class", { p_class: c.id });
            if (err) return notify("Couldn't cancel", err.message, undefined, { tone: "danger" });
            toast.success("Request cancelled");
            void load();
          })();
        },
      },
    ]);
  }

  function openLive(s: LiveSession) {
    router.push({
      pathname: "/live/[room]",
      params: {
        room: s.room_name,
        mode: s.mode === "voice" ? "voice" : "video",
        title: s.title,
      },
    });
  }

  const classById = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);
  const filterOptions = useMemo(
    () => [
      { value: "all", label: "All classes" },
      ...classes.map((c) => ({ value: c.id, label: c.course_code, sub: c.course_title })),
    ],
    [classes],
  );
  const shownLive = useMemo(
    () => (classFilter === "all" ? live : live.filter((s) => s.class_id === classFilter)),
    [live, classFilter],
  );
  const shownAssignments = useMemo(
    () => (classFilter === "all" ? assignments : assignments.filter((a) => a.class_id === classFilter)),
    [assignments, classFilter],
  );

  return (
    <StudyShell
      title="Classes"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
      banner={<SyncBanner error={error} />}
    >
      <View
        style={{
          backgroundColor: colors.heroBg,
          borderRadius: radii.xl,
          padding: 20,
          gap: 6,
        }}
      >
        <AppText size={13} style={{ color: colors.heroMuted }}>
          {classes.length} enrolled
        </AppText>
        <AppText size={19} weight="700" style={{ color: colors.heroFg }}>
          Department & course classes
        </AppText>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16, marginTop: 4 }}>
          <Pressable onPress={() => router.push("/meetings")}>
            <AppText size={14} weight="600" style={{ color: colors.accent }}>
              1:1 meetings →
            </AppText>
          </Pressable>
          <Pressable onPress={() => router.push("/study/announcements")}>
            <AppText size={14} weight="600" style={{ color: colors.accent }}>
              Announcements →
            </AppText>
          </Pressable>
        </View>
      </View>

      <Card style={{ gap: 10 }}>
        <AppText weight="700">Join with code</AppText>
        <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-end" }}>
          <View style={{ flex: 1 }}>
            <Field label="Class code">
              <Input
                value={joinCode}
                onChangeText={setJoinCode}
                autoCapitalize="characters"
                placeholder="ABC123"
              />
            </Field>
          </View>
          <Button title="Join" compact onPress={onJoin} loading={joining} />
        </View>
      </Card>

      {loading ? null : (
        <>
          {pending.length ? (
            <>
              <AppText weight="700" size={17}>
                Waiting for approval
              </AppText>
              <View style={{ gap: 10 }}>
                {pending.map((c) => (
                  <Row
                    key={c.id}
                    icon="time-outline"
                    info={{
                      title: c.course_code,
                      subtitle: c.course_title,
                      badge: "Pending",
                      badgeTone: "warn",
                      onPress: () => cancelRequest(c),
                    }}
                  />
                ))}
              </View>
            </>
          ) : null}

          <AppText weight="700" size={17}>
            Enrolled
          </AppText>
          {classes.length === 0 ? (
            <Empty icon="school-outline" title="No classes yet" body="Enter a class code to join." />
          ) : (
            <View style={{ gap: 10 }}>
              {classes.map((c) => (
                <Row
                  key={c.id}
                  icon="school-outline"
                  info={{
                    title: c.course_code,
                    subtitle: c.course_title,
                    onPress: () => router.push({ pathname: "/study/class/[id]", params: { id: c.id } }),
                  }}
                />
              ))}
            </View>
          )}

          {classes.length > 1 ? (
            <Select compact label="Class" value={classFilter} options={filterOptions} onChange={setClassFilter} />
          ) : null}

          <AppText weight="700" size={17}>
            Live classes
          </AppText>
          {shownLive.length === 0 ? (
            <Card>
              <AppText muted size={13}>
                No live sessions scheduled.
              </AppText>
            </Card>
          ) : (
            <View style={{ gap: 10 }}>
              {shownLive.map((s) => {
                const cls = classById.get(s.class_id);
                return (
                  <Row
                    key={s.id}
                    icon={s.mode === "voice" ? "call-outline" : "videocam-outline"}
                    info={{
                      title: s.title,
                      subtitle: [cls?.course_code, new Date(s.scheduled_at).toLocaleString()].filter(Boolean).join(" · "),
                      badge: s.status === "live" ? "Live" : "Soon",
                      badgeTone: s.status === "live" ? "success" : "neutral",
                      onPress: () => openLive(s),
                    }}
                  />
                );
              })}
            </View>
          )}

          <AppText weight="700" size={17}>
            Assignments
          </AppText>
          {shownAssignments.length === 0 ? (
            <Card>
              <AppText muted size={13}>
                No class assignments yet.
              </AppText>
            </Card>
          ) : (
            <View style={{ gap: 10 }}>
              {shownAssignments.map((a) => {
                const sub = subs[a.id];
                const cls = classById.get(a.class_id);
                const overdue = !sub && Boolean(a.due_at && new Date(a.due_at).getTime() < Date.now());
                const badge = sub?.graded_at
                  ? `${sub.score ?? 0}/${a.max_score ?? 100}`
                  : sub
                    ? "Submitted"
                    : overdue
                      ? "Overdue"
                      : a.due_at
                        ? new Date(a.due_at).toLocaleDateString()
                        : "Open";
                const badgeTone = sub ? "success" : overdue ? "danger" : "neutral";
                return (
                  <Row
                    key={a.id}
                    icon="document-text-outline"
                    info={{
                      title: a.title,
                      subtitle: [cls?.course_code, a.description].filter(Boolean).join(" · ") || undefined,
                      badge,
                      badgeTone,
                      onPress: () => router.push({ pathname: "/study/assignment/[id]", params: { id: a.id } }),
                    }}
                  />
                );
              })}
            </View>
          )}

          <Button
            title="Personal tasks"
            variant="secondary"
            onPress={() => router.push("/study/assignments")}
          />
        </>
      )}
    </StudyShell>
  );
}
