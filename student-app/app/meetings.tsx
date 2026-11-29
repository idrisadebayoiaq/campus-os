import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { Empty } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { Row, StudyShell, SyncBanner } from "@/src/components/study";
import { Button } from "@/src/components/ui";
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
};

const FILTERS = [
  { value: "upcoming", label: "Upcoming" },
  { value: "all", label: "All" },
  { value: "ended", label: "Past" },
];

export default function MeetingsScreen() {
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
        .select("id, title, mode, scheduled_at, status, room_name, lecturer_user_id")
        .or(`student_user_id.eq.${user.id},lecturer_user_id.eq.${user.id}`)
        .neq("status", "cancelled")
        .order("scheduled_at", { ascending: true })
        .limit(40);
      if (qErr) throw qErr;
      setRows((data as Meeting[]) || []);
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
          {visible.map((m) => (
            <View key={m.id} style={{ gap: 8 }}>
              <Row
                icon={m.mode === "voice" ? "call-outline" : "videocam-outline"}
                info={{
                  title: m.title,
                  subtitle: `${m.mode === "voice" ? "Voice" : "Video"} · ${new Date(m.scheduled_at).toLocaleString()}`,
                  badge: m.status === "live" ? "Live" : m.status,
                  badgeTone: m.status === "live" ? "success" : "neutral",
                }}
              />
              {m.status !== "ended" ? (
                <Button
                  title={`Join ${m.mode === "voice" ? "voice" : "video"}`}
                  onPress={() => join(m)}
                />
              ) : null}
            </View>
          ))}
        </View>
      )}
    </StudyShell>
  );
}
