import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Empty } from "@/src/components/page";
import { AppText, Avatar, Button } from "@/src/components/ui";
import { errorText } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import {
  cancelGroupJoin,
  discoverGroups,
  joinGroup,
  levelsLabel,
  type DiscoverGroup,
  type GroupJoinStatus,
} from "@/src/lib/group";
import { useStudentKind } from "@/src/lib/student-kind";
import { useTheme } from "@/src/theme/ThemeProvider";

export default function DiscoverGroupsScreen() {
  const colors = useTheme();
  const { isExamPrep } = useStudentKind();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<DiscoverGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (q: string) => {
    const mine = ++seq.current;
    try {
      const data = (await discoverGroups(q)) ?? [];
      if (mine === seq.current) setRows(data);
    } catch (e) {
      if (mine === seq.current) toast.error("Couldn't load groups", errorText(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(query), query ? 300 : 0);
    return () => clearTimeout(t);
  }, [query, load]);

  const setStatus = (id: string, my_status: GroupJoinStatus) =>
    setRows((p) => p.map((r) => (r.id === id ? { ...r, my_status } : r)));

  async function join(g: DiscoverGroup) {
    setBusy(g.id);
    try {
      const res = await joinGroup(g.id);
      if (res === "requested") {
        setStatus(g.id, "pending");
        toast.success("Request sent");
      } else {
        setStatus(g.id, "member");
        router.push(`/inbox/${g.id}` as never);
      }
    } catch (e) {
      toast.error("Couldn't join", errorText(e));
      void load(query);
    } finally {
      setBusy(null);
    }
  }

  function withdraw(g: DiscoverGroup) {
    notify("Cancel your request?", g.name, [
      { text: "Keep", style: "cancel" },
      {
        text: "Cancel request",
        style: "destructive",
        onPress: async () => {
          try {
            await cancelGroupJoin(g.id);
            setStatus(g.id, g.join_mode === "open" ? "can_join" : "can_request");
          } catch (e) {
            toast.error("Couldn't cancel", errorText(e));
          }
        },
      },
    ]);
  }

  function action(g: DiscoverGroup) {
    const loadingNow = busy === g.id;
    switch (g.my_status) {
      case "member":
        return <Button title="Open" variant="secondary" compact onPress={() => router.push(`/inbox/${g.id}` as never)} />;
      case "pending":
        return <Button title="Requested" variant="secondary" compact onPress={() => withdraw(g)} />;
      case "level_blocked":
        return (
          <AppText size={12} muted style={{ maxWidth: 90, textAlign: "right" }}>
            {isExamPrep ? "For enrolled students" : "Not for your level"}
          </AppText>
        );
      case "can_join":
        return <Button title="Join" compact loading={loadingNow} onPress={() => void join(g)} />;
      default:
        return <Button title="Request" compact loading={loadingNow} onPress={() => void join(g)} />;
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={styles.top}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/inbox"))} hitSlop={8} style={[styles.back, { backgroundColor: colors.surface }]} accessibilityLabel="Back">
          <Ionicons name="arrow-back" size={21} color={colors.fg} />
        </Pressable>
        <AppText size={18} weight="700" style={{ flex: 1 }}>
          Discover groups
        </AppText>
      </View>

      <View style={[styles.search, { backgroundColor: colors.surface }]}>
        <Ionicons name="search" size={17} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search groups"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          style={{ flex: 1, color: colors.fg, paddingVertical: 10 }}
        />
        {query ? (
          <Pressable onPress={() => setQuery("")} hitSlop={10}>
            <Ionicons name="close-circle" size={17} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>

      {loading ? (
        <View style={{ paddingTop: 60 }}>
          <ActivityIndicator color={colors.fg} />
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(g) => g.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24, flexGrow: 1 }}
          ListEmptyComponent={
            <View style={{ padding: 20 }}>
              <Empty icon="people-outline" title={query ? "No groups found" : "No public groups yet"} />
            </View>
          }
          renderItem={({ item: g }) => (
            <View style={styles.row}>
              <Avatar label={g.name} size={48} uri={g.avatar_url} />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText weight="700" size={16} numberOfLines={1}>
                  {g.name}
                </AppText>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <AppText size={13} muted>
                    {g.member_count} {g.member_count === 1 ? "member" : "members"}
                  </AppText>
                  {g.allowed_levels.length ? (
                    <View style={[styles.badge, { backgroundColor: colors.accentSoft }]}>
                      <AppText size={11} weight="700">
                        {levelsLabel(g.allowed_levels)}
                      </AppText>
                    </View>
                  ) : null}
                </View>
                {g.description ? (
                  <AppText size={13} muted numberOfLines={1}>
                    {g.description}
                  </AppText>
                ) : null}
              </View>
              {action(g)}
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 8 },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  search: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 16, marginBottom: 6, paddingHorizontal: 14, borderRadius: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingVertical: 10 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
});
