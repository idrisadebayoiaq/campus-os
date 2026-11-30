import { schoolOnly } from "@/src/components/school-only";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { Empty, Group, ListRow, Panel, Pill } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { Row, StudyShell, SyncBanner } from "@/src/components/study";
import { AppText, Avatar, Button, Card, Field, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { errorText, formatWhen, signedFileUrl } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import { DAYS } from "@/src/lib/study";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Rep = { user_id: string; role: string; name: string; avatar_url: string | null };
type Announcement = {
  id: string;
  title: string;
  body: string;
  created_at: string;
  author_role: string;
  author: string;
};
type Overview = {
  id: string;
  course_code: string;
  course_title: string;
  level: string | null;
  semester: string | null;
  academic_session: string | null;
  department: string | null;
  lecturer: string | null;
  lecturer_user_id?: string | null;
  enrolled: number;
  my_role: "lecturer" | "rep" | "student";
  conversation_id: string | null;
  reps: Rep[];
  my_invite: { id: string; role: string } | null;
  announcements: Announcement[];
};
type Hub = {
  assignments: {
    id: string;
    title: string;
    description: string | null;
    due_at: string | null;
    max_score: number | null;
    submission: {
      id: string;
      submitted_at: string;
      score: number | null;
      graded_at: string | null;
      feedback: string | null;
      has_file: boolean;
    } | null;
  }[];
  materials: {
    id: string;
    title: string;
    description: string | null;
    file_path: string | null;
    file_name: string | null;
    file_url: string | null;
    link_url: string | null;
    created_at: string;
  }[];
  past_questions: {
    id: string;
    title: string;
    year: string | null;
    file_path: string | null;
    file_name: string | null;
    file_url: string | null;
    notes: string | null;
  }[];
  grades: { id: string; label: string; score: number; max_score: number; created_at: string }[];
  timetable: { id: string; day_of_week: number; start_time: string; end_time: string; venue: string | null }[];
  office_hours: {
    id: string;
    day_of_week: number | null;
    start_time: string;
    end_time: string;
    venue: string | null;
    notes: string | null;
    lecturer: string;
  }[];
  live_sessions: {
    id: string;
    title: string;
    mode: string;
    scheduled_at: string;
    status: string;
    room_name: string;
    notes: string | null;
  }[];
  attendance: {
    present: number;
    late: number;
    absent: number;
    excused: number;
    records: { id: string; label: string; held_at: string; status: string }[];
  };
  staff: { user_id: string; role: string; name: string; avatar_url: string | null }[];
};

type OpenAttendance = { session_id: string; label: string | null; closes_at: string; marked: boolean };
type LiveCode = { code: string; seconds_left: number; present: number; enrolled: number; closes_at: string };
type TabKey =
  | "overview"
  | "assignments"
  | "materials"
  | "grades"
  | "attendance"
  | "timetable"
  | "live"
  | "office"
  | "pastq"
  | "people";

const SECTIONS: { value: TabKey; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "assignments", label: "Assignments" },
  { value: "materials", label: "Materials" },
  { value: "grades", label: "Grades" },
  { value: "attendance", label: "Attendance" },
  { value: "timetable", label: "Timetable" },
  { value: "live", label: "Live classes" },
  { value: "office", label: "Office hours" },
  { value: "pastq", label: "Past questions" },
  { value: "people", label: "Staff & reps" },
];

const MARK_MESSAGES: Record<string, string> = {
  wrong: "Wrong code. Check the latest 6-digit code.",
  locked: "Too many wrong tries. Ask your lecturer or rep.",
  closed: "Attendance is closed.",
};

function roleLabel(role: string) {
  if (role === "assistant_rep") return "Assistant rep";
  if (role === "class_rep") return "Class rep";
  if (role === "co_lecturer") return "Co-lecturer";
  if (role === "ta") return "Teaching assistant";
  return "Lecturer";
}

function minutesLeft(closesAt: string) {
  return Math.max(0, Math.ceil((new Date(closesAt).getTime() - Date.now()) / 60000));
}

export default schoolOnly(ClassScreen, { redirect: "/(tabs)/study" });

function ClassScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const classId = String(id || "");
  const { user } = useAuth();
  const colors = useTheme();
  const [info, setInfo] = useState<Overview | null>(null);
  const [hub, setHub] = useState<Hub | null>(null);
  const [tab, setTab] = useState<TabKey>("overview");
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState<OpenAttendance | null>(null);
  const [live, setLive] = useState<LiveCode | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [composing, setComposing] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [enrollSource, setEnrollSource] = useState<string | null>(null);
  const fetchedAt = useRef(0);

  const canRun = info?.my_role === "lecturer" || info?.my_role === "rep";

  const load = useCallback(async () => {
    if (!classId) {
      setError("Class not found.");
      setRefreshing(false);
      return;
    }
    setError(null);
    const [{ data, error: err }, { data: att }, { data: hubData }, enrRes] = await Promise.all([
      supabase.rpc("class_overview", { p_class: classId }),
      supabase.rpc("class_open_attendance", { p_class: classId }),
      supabase.rpc("class_student_hub", { p_class: classId }),
      user
        ? supabase
            .from("class_enrollments")
            .select("source")
            .eq("class_id", classId)
            .eq("student_user_id", user.id)
            .eq("status", "active")
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    if (err) setError(err.message);
    else setInfo(data as Overview);
    if (hubData) setHub(hubData as Hub);
    setEnrollSource((enrRes.data as { source?: string } | null)?.source ?? null);
    const row = (att as OpenAttendance[] | null)?.[0] ?? null;
    setOpen(row);
    if (!row) setLive(null);
    setRefreshing(false);
  }, [classId, user]);

  useEffect(() => {
    void load();
  }, [load]);

  const fetchCode = useCallback(async (sessionId: string) => {
    const { data, error: err } = await supabase.rpc("attendance_code", { p_session: sessionId });
    if (err) {
      setCodeError(err.message);
      return;
    }
    const row = (data as LiveCode[] | null)?.[0];
    if (!row) return;
    setCodeError(null);
    fetchedAt.current = Date.now();
    setLive(row);
    if (new Date(row.closes_at).getTime() <= Date.now()) {
      setOpen(null);
      setLive(null);
    }
  }, []);

  useEffect(() => {
    if (!canRun || !open) return;
    void fetchCode(open.session_id);
    const t = setInterval(() => void fetchCode(open.session_id), 4000);
    return () => clearInterval(t);
  }, [canRun, open, fetchCode]);

  const [, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);
  const secondsLeft = live
    ? Math.max(0, live.seconds_left - Math.floor((Date.now() - fetchedAt.current) / 1000))
    : 0;

  async function respondInvite(accept: boolean) {
    if (!info?.my_invite) return;
    setBusy("invite");
    const { error: err } = await supabase.rpc("respond_role_invite", {
      p_kind: "class_rep",
      p_id: info.my_invite.id,
      p_accept: accept,
    });
    setBusy(null);
    if (err) return notify("Couldn't respond", err.message, undefined, { tone: "danger" });
    toast.success(accept ? "You're now a class rep" : "Invite declined");
    void load();
  }

  async function startAttendance() {
    setBusy("start");
    const { error: err } = await supabase.rpc("open_code_attendance", {
      p_class: classId,
      p_minutes: 10,
      p_label: null,
    });
    setBusy(null);
    if (err) return notify("Couldn't start attendance", err.message, undefined, { tone: "danger" });
    void load();
  }

  function closeAttendance() {
    if (!open) return;
    notify("Close attendance?", "Unmarked students will be recorded as absent.", [
      { text: "Keep open", style: "cancel" },
      {
        text: "Close",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setBusy("close");
            const { data, error: err } = await supabase.rpc("close_attendance", { p_session: open.session_id });
            setBusy(null);
            if (err) return notify("Couldn't close", err.message, undefined, { tone: "danger" });
            toast.success(`Attendance closed · ${Number(data ?? 0)} present`);
            void load();
          })();
        },
      },
    ]);
  }

  async function markPresent() {
    if (code.replace(/\D/g, "").length !== 6) return;
    setBusy("mark");
    const { data, error: err } = await supabase.rpc("mark_attendance_with_code", { p_class: classId, p_code: code });
    setBusy(null);
    if (err) return notify("Couldn't mark attendance", err.message, undefined, { tone: "danger" });
    const result = String(data);
    if (result === "ok" || result === "already") {
      setCode("");
      toast.success(result === "ok" ? "Marked present" : "Already marked present");
      void load();
      return;
    }
    notify("Not marked", MARK_MESSAGES[result] ?? "Try again.", undefined, { tone: "danger" });
    if (result === "closed") void load();
  }

  async function post() {
    if (!title.trim() || !body.trim()) return;
    setBusy("post");
    const { error: err } = await supabase.rpc("publish_class_announcement", {
      p_class_id: classId,
      p_title: title.trim(),
      p_body: body.trim(),
    });
    setBusy(null);
    if (err) return notify("Couldn't post", err.message, undefined, { tone: "danger" });
    setTitle("");
    setBody("");
    setComposing(false);
    toast.success("Announcement posted");
    void load();
  }

  function stepDown() {
    if (!user) return;
    notify("Step down as class rep?", undefined, [
      { text: "Stay", style: "cancel" },
      {
        text: "Step down",
        style: "destructive",
        onPress: () => {
          void (async () => {
            const { error: err } = await supabase.rpc("remove_class_rep", { p_class: classId, p_user: user.id });
            if (err) return notify("Couldn't step down", err.message, undefined, { tone: "danger" });
            toast.success("Stepped down");
            void load();
          })();
        },
      },
    ]);
  }

  function leaveClass() {
    if (!info) return;
    notify(`Leave ${info.course_code}?`, "You'll also leave its class chat.", [
      { text: "Stay", style: "cancel" },
      {
        text: "Leave",
        style: "destructive",
        onPress: () => {
          void (async () => {
            const { error: err } = await supabase.rpc("leave_class", { p_class: classId });
            if (err) return notify("Couldn't leave", err.message, undefined, { tone: "danger" });
            toast.success(`Left ${info.course_code}`);
            router.dismissTo("/study/classes");
          })();
        },
      },
    ]);
  }

  async function openResource(filePath?: string | null, externalUrl?: string | null) {
    try {
      if (filePath) {
        const url = await signedFileUrl("class-files", filePath);
        if (url) {
          await Linking.openURL(url);
          return;
        }
      }
      if (externalUrl) {
        const clean = /^https?:\/\//i.test(externalUrl.trim()) ? externalUrl.trim() : `https://${externalUrl.trim()}`;
        await Linking.openURL(clean);
        return;
      }
      toast.error("No file link available");
    } catch (e) {
      toast.error("Couldn't open file", errorText(e));
    }
  }

  function joinLive(ls: Hub["live_sessions"][number]) {
    router.push({
      pathname: "/live/[room]",
      params: {
        room: ls.room_name,
        mode: ls.mode === "voice" ? "voice" : "video",
        title: ls.title,
      },
    });
  }

  const meta = info
    ? [info.department, info.level ? `${info.level} level` : null, info.semester, info.academic_session]
        .filter(Boolean)
        .join(" · ")
    : "";

  const repSelfMark =
    info?.my_role === "rep" && open ? (
      open.marked ? (
        <Card style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Ionicons name="checkmark-circle" size={22} color={colors.success} />
          <AppText weight="600">You&apos;re marked present</AppText>
        </Card>
      ) : (
        <Card style={{ gap: 10 }}>
          <AppText weight="700">Mark yourself present</AppText>
          <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-end" }}>
            <View style={{ flex: 1 }}>
              <Field label="6-digit code">
                <Input
                  value={code}
                  onChangeText={(t) => setCode(t.replace(/\D/g, "").slice(0, 6))}
                  keyboardType="number-pad"
                  placeholder="000000"
                  maxLength={6}
                />
              </Field>
            </View>
            <Button
              title="Mark"
              compact
              onPress={() => void markPresent()}
              loading={busy === "mark"}
              disabled={code.length !== 6}
            />
          </View>
        </Card>
      )
    ) : null;

  const attendanceBlock = (
    <View style={{ gap: 10 }}>
      {canRun ? (
        open && live ? (
          <Card style={{ gap: 10, alignItems: "center" }}>
            <AppText muted size={13}>
              Rotates in {secondsLeft}s
            </AppText>
            <AppText size={44} weight="700" style={{ letterSpacing: 8 }}>
              {live.code}
            </AppText>
            <View style={{ width: "100%", height: 6, borderRadius: 3, backgroundColor: colors.accentSoft }}>
              <View
                style={{
                  width: `${Math.round((secondsLeft / 30) * 100)}%`,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: colors.accent,
                }}
              />
            </View>
            <AppText size={14} weight="600">
              {live.present} of {live.enrolled} present · {minutesLeft(live.closes_at)} min left
            </AppText>
            <Button title="Close attendance" variant="secondary" onPress={closeAttendance} loading={busy === "close"} />
          </Card>
        ) : open ? (
          <Card style={{ gap: 8 }}>
            <AppText muted size={13}>
              {codeError ? `Couldn't load code: ${codeError}` : "Loading code…"}
            </AppText>
            {codeError ? (
              <Button title="Retry" variant="secondary" compact onPress={() => void fetchCode(open.session_id)} />
            ) : null}
          </Card>
        ) : (
          <Card style={{ gap: 10 }}>
            <Button title="Take attendance (10 min)" onPress={() => void startAttendance()} loading={busy === "start"} />
          </Card>
        )
      ) : open ? (
        open.marked ? (
          <Card style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Ionicons name="checkmark-circle" size={22} color={colors.success} />
            <AppText weight="600">Marked present</AppText>
          </Card>
        ) : (
          <Card style={{ gap: 10 }}>
            <AppText weight="700">Attendance open · {minutesLeft(open.closes_at)} min left</AppText>
            <Field label="6-digit code">
              <Input
                value={code}
                onChangeText={(t) => setCode(t.replace(/\D/g, "").slice(0, 6))}
                keyboardType="number-pad"
                placeholder="000000"
                maxLength={6}
              />
            </Field>
            <Button
              title="Mark present"
              onPress={() => void markPresent()}
              loading={busy === "mark"}
              disabled={code.length !== 6}
            />
          </Card>
        )
      ) : (
        <Card>
          <AppText muted size={13}>
            No attendance open right now.
          </AppText>
        </Card>
      )}
      {repSelfMark}
    </View>
  );

  return (
    <StudyShell
      title={info?.course_code ?? "Class"}
      subtitle={info?.course_title}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
      banner={<SyncBanner error={error} />}
    >
      {info ? (
        <>
          <View style={{ backgroundColor: colors.heroBg, borderRadius: radii.xl, padding: 20, gap: 6 }}>
            {meta ? (
              <AppText size={13} style={{ color: colors.heroMuted }}>
                {meta}
              </AppText>
            ) : null}
            <AppText size={18} weight="700" style={{ color: colors.heroFg }}>
              {info.course_title}
            </AppText>
            <Pressable
              disabled={!info.lecturer_user_id}
              onPress={() => info.lecturer_user_id && router.push(`/lecturer/${info.lecturer_user_id}` as never)}
              style={{ flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" }}
            >
              <AppText size={13} style={{ color: info.lecturer_user_id ? colors.heroFg : colors.heroMuted, textDecorationLine: info.lecturer_user_id ? "underline" : "none" }}>
                {info.lecturer || "Lecturer"}
              </AppText>
              {info.lecturer_user_id ? <Ionicons name="chevron-forward" size={13} color={colors.heroFg} /> : null}
              <AppText size={13} style={{ color: colors.heroMuted }}>
                {`· ${info.enrolled} student${info.enrolled === 1 ? "" : "s"}`}
              </AppText>
            </Pressable>
            {info.my_role !== "student" ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}>
                <Ionicons name="ribbon-outline" size={14} color={colors.heroFg} />
                <AppText size={13} weight="700" style={{ color: colors.heroFg }}>
                  {info.my_role === "lecturer" ? "Teaching staff" : "Class rep"}
                </AppText>
              </View>
            ) : null}
          </View>

          {info.my_invite ? (
            <Card style={{ gap: 10 }}>
              <AppText weight="700">Invited as {roleLabel(info.my_invite.role).toLowerCase()}</AppText>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button title="Accept" onPress={() => void respondInvite(true)} loading={busy === "invite"} style={{ flex: 1 }} />
                <Button title="Decline" variant="secondary" onPress={() => void respondInvite(false)} style={{ flex: 1 }} />
              </View>
            </Card>
          ) : null}

          <Select label="Section" value={tab} options={SECTIONS} onChange={setTab} />

          {tab === "overview" ? (
            <View style={{ gap: 14 }}>
              {info.conversation_id ? (
                <Button
                  title="Open class chat"
                  variant="secondary"
                  onPress={() => router.push(`/inbox/${info.conversation_id}` as never)}
                />
              ) : null}

              {hub?.live_sessions.length ? (
                <Panel>
                  <AppText weight="700">Live class</AppText>
                  {hub.live_sessions.slice(0, 2).map((ls) => (
                    <ListRow
                      key={ls.id}
                      icon={ls.mode === "voice" ? "call-outline" : "videocam-outline"}
                      title={ls.title}
                      subtitle={`${ls.status === "live" ? "Live now" : formatWhen(ls.scheduled_at)}`}
                      right={<Button title="Join" compact onPress={() => joinLive(ls)} />}
                    />
                  ))}
                </Panel>
              ) : null}

              <AppText weight="700" size={17}>
                Attendance
              </AppText>
              {attendanceBlock}

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <AppText weight="700" size={17}>
                  Announcements
                </AppText>
                {canRun && !composing ? (
                  <Button title="New" compact variant="secondary" onPress={() => setComposing(true)} />
                ) : null}
              </View>
              {composing ? (
                <Card style={{ gap: 10 }}>
                  <Field label="Title">
                    <Input value={title} onChangeText={setTitle} placeholder="Update title" maxLength={120} />
                  </Field>
                  <Field label="Message">
                    <Input
                      value={body}
                      onChangeText={setBody}
                      placeholder="Write announcement"
                      multiline
                      style={{ minHeight: 80, textAlignVertical: "top" }}
                    />
                  </Field>
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    <Button
                      title="Post"
                      onPress={() => void post()}
                      loading={busy === "post"}
                      disabled={!title.trim() || !body.trim()}
                      style={{ flex: 1 }}
                    />
                    <Button title="Cancel" variant="ghost" onPress={() => setComposing(false)} style={{ flex: 1 }} />
                  </View>
                </Card>
              ) : null}
              {info.announcements.length === 0 ? (
                <Card>
                  <AppText muted size={13}>
                    No announcements yet.
                  </AppText>
                </Card>
              ) : (
                info.announcements.map((a) => (
                  <Card key={a.id} style={{ gap: 4 }}>
                    <AppText weight="700">{a.title}</AppText>
                    <AppText size={14}>{a.body}</AppText>
                    <AppText muted size={12}>
                      {a.author} · {roleLabel(a.author_role)} · {new Date(a.created_at).toLocaleString()}
                    </AppText>
                  </Card>
                ))
              )}
            </View>
          ) : null}

          {tab === "assignments" ? (
            !hub?.assignments.length ? (
              <Empty icon="document-text-outline" title="No assignments yet" />
            ) : (
              <View style={{ gap: 10 }}>
                {hub.assignments.map((a) => {
                  const sub = a.submission;
                  const badge = sub?.graded_at
                    ? `${sub.score ?? 0}/${a.max_score ?? 100}`
                    : sub
                      ? "Submitted"
                      : a.due_at
                        ? formatWhen(a.due_at)
                        : "Open";
                  return (
                    <Row
                      key={a.id}
                      icon="document-text-outline"
                      info={{
                        title: a.title,
                        subtitle: a.description ?? undefined,
                        badge,
                        badgeTone: sub ? "success" : "neutral",
                        onPress: () => router.push({ pathname: "/study/assignment/[id]", params: { id: a.id } }),
                      }}
                    />
                  );
                })}
              </View>
            )
          ) : null}

          {tab === "materials" ? (
            !hub?.materials.length ? (
              <Empty icon="folder-outline" title="No materials yet" />
            ) : (
              <Group>
                {hub.materials.map((m) => (
                  <ListRow
                    key={m.id}
                    icon="document-text-outline"
                    title={m.title}
                    subtitle={m.description ?? m.file_name ?? undefined}
                    onPress={
                      m.file_path || m.file_url || m.link_url
                        ? () => void openResource(m.file_path, m.file_url ?? m.link_url)
                        : undefined
                    }
                  />
                ))}
              </Group>
            )
          ) : null}

          {tab === "grades" ? (
            !hub?.grades.length ? (
              <Empty icon="ribbon-outline" title="No grades yet" />
            ) : (
              <Group>
                {hub.grades.map((g) => (
                  <ListRow
                    key={g.id}
                    title={g.label}
                    subtitle={new Date(g.created_at).toLocaleDateString()}
                    value={`${g.score}/${g.max_score}`}
                  />
                ))}
              </Group>
            )
          ) : null}

          {tab === "attendance" ? (
            <View style={{ gap: 14 }}>
              {attendanceBlock}
              {hub ? (
                <>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Card style={{ flex: 1, alignItems: "center", padding: 12 }}>
                      <AppText size={20} weight="700">
                        {hub.attendance.present}
                      </AppText>
                      <AppText muted size={11}>
                        Present
                      </AppText>
                    </Card>
                    <Card style={{ flex: 1, alignItems: "center", padding: 12 }}>
                      <AppText size={20} weight="700">
                        {hub.attendance.late}
                      </AppText>
                      <AppText muted size={11}>
                        Late
                      </AppText>
                    </Card>
                    <Card style={{ flex: 1, alignItems: "center", padding: 12 }}>
                      <AppText size={20} weight="700">
                        {hub.attendance.absent}
                      </AppText>
                      <AppText muted size={11}>
                        Absent
                      </AppText>
                    </Card>
                  </View>
                  {hub.attendance.records.length ? (
                    <Group>
                      {hub.attendance.records.map((r) => (
                        <ListRow
                          key={r.id}
                          title={r.label}
                          subtitle={new Date(r.held_at).toLocaleDateString()}
                          right={
                            <Pill
                              label={r.status}
                              tone={r.status === "present" ? "success" : r.status === "absent" ? "danger" : "warn"}
                            />
                          }
                        />
                      ))}
                    </Group>
                  ) : null}
                </>
              ) : null}
            </View>
          ) : null}

          {tab === "timetable" ? (
            !hub?.timetable.length ? (
              <Empty icon="calendar-outline" title="No timetable slots yet" />
            ) : (
              <Group>
                {hub.timetable.map((t) => (
                  <ListRow
                    key={t.id}
                    icon="time-outline"
                    title={DAYS[t.day_of_week] ?? "Day"}
                    subtitle={`${t.start_time}–${t.end_time}${t.venue ? ` · ${t.venue}` : ""}`}
                  />
                ))}
              </Group>
            )
          ) : null}

          {tab === "live" ? (
            <View style={{ gap: 12 }}>
              {!hub?.live_sessions.length ? (
                <Empty icon="videocam-outline" title="No upcoming live classes" />
              ) : (
                <Group>
                  {hub.live_sessions.map((ls) => (
                    <ListRow
                      key={ls.id}
                      icon={ls.mode === "voice" ? "call-outline" : "videocam-outline"}
                      title={ls.title}
                      subtitle={`${ls.mode === "voice" ? "Voice" : "Video"} · ${ls.status === "live" ? "Live now" : formatWhen(ls.scheduled_at)}`}
                      right={<Button title="Join" compact onPress={() => joinLive(ls)} />}
                    />
                  ))}
                </Group>
              )}
              <Button title="1:1 meetings" variant="secondary" onPress={() => router.push("/meetings")} />
            </View>
          ) : null}

          {tab === "office" ? (
            !hub?.office_hours.length ? (
              <Empty icon="time-outline" title="No office hours posted" />
            ) : (
              <Group>
                {hub.office_hours.map((oh) => (
                  <ListRow
                    key={oh.id}
                    icon="person-outline"
                    title={`${oh.day_of_week != null ? DAYS[oh.day_of_week] : "Weekly"} · ${oh.start_time}–${oh.end_time}`}
                    subtitle={[oh.lecturer, oh.venue, oh.notes].filter(Boolean).join(" · ")}
                  />
                ))}
              </Group>
            )
          ) : null}

          {tab === "pastq" ? (
            !hub?.past_questions.length ? (
              <Empty icon="help-circle-outline" title="No past questions yet" />
            ) : (
              <Group>
                {hub.past_questions.map((pq) => (
                  <ListRow
                    key={pq.id}
                    icon="document-text-outline"
                    title={pq.title}
                    subtitle={[pq.year, pq.notes].filter(Boolean).join(" · ") || undefined}
                    onPress={
                      pq.file_path || pq.file_url
                        ? () => void openResource(pq.file_path, pq.file_url)
                        : undefined
                    }
                  />
                ))}
              </Group>
            )
          ) : null}

          {tab === "people" ? (
            <View style={{ gap: 14 }}>
              <AppText weight="700" size={17}>
                Teaching staff
              </AppText>
              <Group>
                {(hub?.staff ?? []).map((s) => (
                  <ListRow
                    key={`${s.user_id}-${s.role}`}
                    title={s.name}
                    subtitle={roleLabel(s.role)}
                    right={<Avatar label={s.name} uri={s.avatar_url} size={34} />}
                    onPress={() =>
                      router.push(
                        (s.role === "lecturer" || s.role === "co_lecturer" || s.role === "ta"
                          ? `/lecturer/${s.user_id}`
                          : `/authority/${s.user_id}`) as never,
                      )
                    }
                  />
                ))}
              </Group>

              <AppText weight="700" size={17}>
                Class reps
              </AppText>
              <Card style={{ gap: 10 }}>
                {info.reps.length === 0 ? (
                  <AppText muted size={13}>
                    No class rep yet.
                  </AppText>
                ) : (
                  info.reps.map((r) => (
                    <Pressable
                      key={r.user_id}
                      onPress={() => router.push(`/authority/${r.user_id}` as never)}
                      style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
                    >
                      <Avatar label={r.name} uri={r.avatar_url} size={36} />
                      <View style={{ flex: 1 }}>
                        <AppText weight="600">{r.user_id === user?.id ? `${r.name} (you)` : r.name}</AppText>
                        <AppText muted size={12}>
                          {roleLabel(r.role)}
                        </AppText>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={colors.muted} />
                    </Pressable>
                  ))
                )}
                {info.my_role === "rep" ? <Button title="Step down" variant="ghost" compact onPress={stepDown} /> : null}
              </Card>
              {info.my_role === "student" && enrollSource === "code" ? (
                <Button title="Leave class" variant="ghost" onPress={leaveClass} />
              ) : null}
            </View>
          ) : null}
        </>
      ) : error ? (
        <Button title="Back to classes" variant="secondary" onPress={() => router.dismissTo("/study/classes")} />
      ) : null}
    </StudyShell>
  );
}
