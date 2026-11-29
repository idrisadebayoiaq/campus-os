import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Avatar, Button } from "@/src/components/ui";
import { errorText, rpc, type Person } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { addGroupMembers, loadChatInfo } from "@/src/lib/group";
import { useTheme } from "@/src/theme/ThemeProvider";

export default function AddMembersScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [existing, setExisting] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Map<string, Person>>(new Map());
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!id) return;
    void loadChatInfo(id).then((i) => setExisting(new Set((i?.members ?? []).map((m) => m.user_id))));
  }, [id]);

  useEffect(() => {
    const term = query.trim();
    const mine = ++seq.current;
    setLoading(true);
    const t = setTimeout(
      async () => {
        try {
          const data = term.length >= 2
            ? await rpc<Person[]>("search_people", { p_query: term, p_limit: 30 })
            : await rpc<Person[]>("suggest_people", { p_limit: 20 });
          if (mine === seq.current) setRows(data ?? []);
        } catch (e) {
          if (mine === seq.current) toast.error("Search failed", errorText(e));
        } finally {
          if (mine === seq.current) setLoading(false);
        }
      },
      term ? 300 : 0,
    );
    return () => clearTimeout(t);
  }, [query]);

  function toggle(p: Person) {
    setPicked((cur) => {
      const next = new Map(cur);
      if (next.has(p.id)) next.delete(p.id);
      else next.set(p.id, p);
      return next;
    });
  }

  async function save() {
    if (!id || !picked.size) return;
    setSaving(true);
    try {
      const added = await addGroupMembers(id, [...picked.keys()]);
      if (added === 0) toast.info("Nobody was added", "They may already be in the group or have blocked you.");
      router.back();
    } catch (e) {
      toast.error("Couldn't add people", errorText(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={styles.top}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={[styles.back, { backgroundColor: colors.surface }]} accessibilityLabel="Back">
          <Ionicons name="arrow-back" size={21} color={colors.fg} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <AppText size={18} weight="700">
            Add members
          </AppText>
          {picked.size ? (
            <AppText size={12} muted>
              {picked.size} selected
            </AppText>
          ) : null}
        </View>
      </View>

      <View style={[styles.search, { backgroundColor: colors.surface }]}>
        <Ionicons name="search" size={17} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search by name or @handle"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          style={{ flex: 1, color: colors.fg, paddingVertical: 10 }}
        />
      </View>

      {picked.size ? (
        <FlatList
          horizontal
          data={[...picked.values()]}
          keyExtractor={(p) => p.id}
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, marginTop: 10 }}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
          renderItem={({ item }) => (
            <Pressable onPress={() => toggle(item)} style={{ alignItems: "center", width: 62 }}>
              <View>
                <Avatar label={item.name} size={48} uri={item.avatar_url} />
                <View style={[styles.x, { backgroundColor: colors.fg }]}>
                  <Ionicons name="close" size={11} color={colors.bg} />
                </View>
              </View>
              <AppText size={11} numberOfLines={1} style={{ marginTop: 3 }}>
                {item.name.split(" ")[0]}
              </AppText>
            </Pressable>
          )}
        />
      ) : null}

      <AppText size={13} weight="700" muted style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 4 }}>
        {query.trim().length >= 2 ? "Results" : "Suggested"}
      </AppText>
      {loading && rows.length === 0 ? (
        <View style={{ paddingTop: 40 }}>
          <ActivityIndicator />
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(p) => p.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 120 }}
          ListEmptyComponent={
            <AppText muted style={{ textAlign: "center", padding: 32 }}>
              {query.trim().length >= 2 ? "Nobody found." : "No suggestions yet. Search for someone by name."}
            </AppText>
          }
          renderItem={({ item }) => {
            const inGroup = existing.has(item.id);
            const on = picked.has(item.id);
            return (
              <Pressable onPress={() => !inGroup && toggle(item)} disabled={inGroup} style={[styles.row, inGroup && { opacity: 0.5 }]}>
                <Avatar label={item.name} size={46} uri={item.avatar_url} />
                <View style={{ flex: 1 }}>
                  <AppText weight="600" size={16} numberOfLines={1}>
                    {item.name}
                  </AppText>
                  <AppText size={13} muted numberOfLines={1}>
                    {inGroup ? "Already in this group" : item.handle ? `@${item.handle}` : (item.school ?? "")}
                  </AppText>
                </View>
                {!inGroup ? (
                  <View style={[styles.check, on ? { backgroundColor: colors.accent, borderColor: colors.accent } : { borderColor: colors.border }]}>
                    {on ? <Ionicons name="checkmark" size={16} color={colors.onAccent} /> : null}
                  </View>
                ) : null}
              </Pressable>
            );
          }}
        />
      )}

      {picked.size ? (
        <View style={[styles.footer, { paddingBottom: insets.bottom + 14, backgroundColor: colors.bg, borderTopColor: colors.border }]}>
          <Button title={`Add ${picked.size} ${picked.size === 1 ? "person" : "people"}`} loading={saving} onPress={() => void save()} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 8 },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  search: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 16, paddingHorizontal: 14, borderRadius: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 20, paddingVertical: 10 },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  x: { position: "absolute", right: -2, top: -2, width: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  footer: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
});
