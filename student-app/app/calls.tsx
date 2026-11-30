import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Empty, PageShell } from "@/src/components/page";
import { AppText, Avatar } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatDuration, loadCallHistory, placeCall, type CallHistoryItem } from "@/src/lib/calls";
import { notify } from "@/src/lib/feedback";
import { recall, remember } from "@/src/lib/screen-cache";
import { liveChannel, supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

function when(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (diff === 0) return time;
  if (diff === 1) return `Yesterday, ${time}`;
  if (diff < 7) return `${d.toLocaleDateString([], { weekday: "long" })}, ${time}`;
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

export default function CallsScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const key = user ? `calls:${user.id}` : null;
  const saved = recall<CallHistoryItem[]>(key);
  const [rows, setRows] = useState<CallHistoryItem[]>(saved ?? []);
  const [loading, setLoading] = useState(!saved);
  const [refreshing, setRefreshing] = useState(false);
  const [calling, setCalling] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await loadCallHistory(60);
      setRows(list);
      remember(key, list);
    } catch {
      // keep the list we already have
    }
    setLoading(false);
    setRefreshing(false);
  }, [key]);

  useEffect(() => {
    void load();
    if (!user) return;
    const channel = liveChannel(`call-history-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "call_participants", filter: `user_id=eq.${user.id}` }, () => void load())
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, load]);

  async function callBack(c: CallHistoryItem, media: "voice" | "video") {
    if (calling) return;
    setCalling(c.id);
    await placeCall(c.conversation_id, media);
    setCalling(null);
  }

  function clearAll() {
    notify("Clear call history?", "This only clears your list. Other people keep theirs.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear",
        style: "destructive",
        onPress: async () => {
          const { error } = await supabase.rpc("clear_my_call_history");
          if (error) return notify("Couldn't clear history", error.message);
          setRows([]);
          remember(key, []);
        },
      },
    ]);
  }

  return (
    <PageShell
      title="Calls"
      loading={loading}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
      right={
        rows.length ? (
          <Pressable onPress={clearAll} hitSlop={10} accessibilityLabel="Clear call history">
            <Ionicons name="trash-outline" size={20} color={colors.fg} />
          </Pressable>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <Empty
          icon="call-outline"
          title="No calls yet"
          body="Open a chat and tap the phone or video icon to call a friend, a study group, a class or a room."
        />
      ) : (
        <View style={{ gap: 2 }}>
          {rows.map((c) => {
            const missed = c.outcome === "missed";
            const tone = missed ? colors.danger : colors.muted;
            const detail =
              c.outcome === "ongoing"
                ? "Ongoing · tap to join"
                : c.outcome === "answered" && c.duration_seconds != null
                  ? formatDuration(c.duration_seconds)
                  : c.outcome === "declined"
                    ? "Declined"
                    : c.outcome === "no_answer"
                      ? "No answer"
                      : c.outcome === "missed"
                        ? "Missed"
                        : "";
            return (
              <Pressable
                key={c.id}
                onPress={() => (c.ongoing ? router.push(`/call/${c.id}` as never) : router.push(`/inbox/${c.conversation_id}` as never))}
                style={styles.row}
              >
                <Avatar label={c.peer_name} size={48} uri={c.peer_avatar} />
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText weight="700" size={16} numberOfLines={1} style={missed ? { color: colors.danger } : undefined}>
                    {c.peer_name}
                    {c.is_group && c.people > 2 ? ` (${c.people})` : ""}
                  </AppText>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                    <Ionicons
                      name={c.direction === "outgoing" ? "arrow-up" : "arrow-down"}
                      size={13}
                      color={tone}
                      style={{ transform: [{ rotate: "45deg" }] }}
                    />
                    <AppText size={13} style={{ color: tone }} numberOfLines={1}>
                      {when(c.created_at)}
                      {detail ? ` · ${detail}` : ""}
                    </AppText>
                  </View>
                </View>
                <Pressable
                  onPress={() => void callBack(c, c.media_type)}
                  hitSlop={10}
                  disabled={!!calling}
                  accessibilityLabel={c.ongoing ? "Join call" : "Call again"}
                  style={styles.callBtn}
                >
                  <Ionicons name={c.media_type === "video" ? "videocam-outline" : "call-outline"} size={22} color={colors.fg} />
                </Pressable>
              </Pressable>
            );
          })}
        </View>
      )}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 10 },
  callBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
});
