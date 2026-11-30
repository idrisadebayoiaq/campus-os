import { schoolOnly } from "@/src/components/school-only";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { Empty } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { Row, StudyShell, SyncBanner } from "@/src/components/study";
import { AppText, Button, Card } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { supabase } from "@/src/lib/supabase";

type Meeting = {
  id: string;
  title: string;
  mode: string;
  scheduled_at: string;
  status: string;
  room_name: string;
  lecturer_user_id: string;
  class_id: string | null;
  notes: string | null;
  lecturerName?: string;
  courseCode?: string | null;
};

const FILTERS = [
  { value: "upcoming", label: "Upcoming" },
  { value: "all", label: "All" },
  { value: "ended", label: "Past" },
];

export default schoolOnly(MeetingsScreen, { redirect: "/(tabs)" });

function MeetingsScreen() {
  const { user } = useAuth();
  const [rows, setRows] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("upcoming");

  const load = useCallback(async () => {
    if (!user) return;
    setError(null);
    try {
      const { data, error: qErr } = await supabase
        .from("staff_student_meetings")
        .select("id, title, mode, scheduled_at, status, room_name, lecturer_user_id, class_id, notes")
        .or(`student_user_id.eq.${user.id},lecturer_user_id.eq.${user.id}`)
        .neq("status", "cancelled")
        .order("scheduled_at", { ascending: true })
        .limit(40);
      if (qErr) throw qErr;

      const raw = (data as Meeting[]) || [];
      const lecturerIds = Array.from(new Set(raw.map((m) => m.lecturer_user_id).filter(Boolean)));
      const classIds = Array.from(new Set(raw.map((m) => m.class_id).filter((x): x is string => Boolean(x))));

      const [profRes, clsRes] = await Promise.all([
        lecturerIds.length
          ? supabase.from("profiles").select("id, preferred_name, full_name").in("id", lecturerIds)
          : Promise.resolve({ data: [] as { id: string; preferred_name: string | null; full_name: string | null }[] }),
        classIds.length
          ? supabase.from("class_offerings").select("id, course_code").in("id", classIds)
          : Promise.resolve({ data: [] as { id: string; course_code: string }[] }),
      ]);

      const names = new Map(
        (profRes.data ?? []).map((p) => [p.id, p.preferred_name || p.full_name || "Lecturer"]),
      );
      const codes = new Map((clsRes.data ?? []).map((c) => [c.id, c.course_code]));

      setRows(
        raw.map((m) => ({
          ...m,
          lecturerName: names.get(m.lecturer_user_id) ?? "Lecturer",
          courseCode: m.class_id ? codes.get(m.class_id) ?? null : null,
        })),
      );
    } catch (e) {
      setError(
        e && typeof e === "object" && "message" in e
          ? String((e as { message: unknown }).message)
          : "Could not load meetings.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    if (filter === "all") return rows;
    if (filter === "ended") return rows.filter((m) => m.status === "ended");
    return rows.filter((m) => m.status !== "ended");
  }, [rows, filter]);

  function join(m: Meeting) {
    router.push({
      pathname: "/live/[room]",
      params: {
        room: m.room_name,
        mode: m.mode === "voice" ? "voice" : "video",
        title: m.title,
      },
    });
  }

  return (
    <StudyShell
      title="Meetings"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
      banner={<SyncBanner error={error} />}
    >
      <Select compact label="Show" value={filter} options={FILTERS} onChange={setFilter} />

      {loading ? null : visible.length === 0 ? (
        <Empty icon="videocam-outline" title="No meetings" body="Scheduled 1:1 calls show here." />
      ) : (
        <View style={{ gap: 10 }}>
          {visible.map((m) => {
            const sub = [
              m.courseCode,
              m.lecturerName,
              m.mode === "voice" ? "Voice" : "Video",
              new Date(m.scheduled_at).toLocaleString(),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <Card key={m.id} style={{ gap: 8 }}>
                <Row
                  icon={m.mode === "voice" ? "call-outline" : "videocam-outline"}
                  info={{
                    title: m.title,
                    subtitle: sub,
                    badge: m.status === "live" ? "Live" : m.status === "ended" ? "Ended" : "Scheduled",
                    badgeTone: m.status === "live" ? "success" : "neutral",
                  }}
                />
                {m.lecturer_user_id ? (
                  <Pressable onPress={() => router.push(`/lecturer/${m.lecturer_user_id}` as never)} hitSlop={6}>
                    <AppText size={13} weight="700">
                      {`Lecturer profile · ${m.lecturerName} →`}
                    </AppText>
                  </Pressable>
                ) : null}
                {m.notes ? (
                  <AppText muted size={13}>
                    {m.notes}
                  </AppText>
                ) : null}
                {m.status !== "ended" ? (
                  <Button
                    title={`Join ${m.mode === "voice" ? "voice" : "video"}`}
                    onPress={() => join(m)}
                  />
                ) : null}
              </Card>
            );
          })}
        </View>
      )}
    </StudyShell>
  );
}
