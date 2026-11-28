import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Group, ListRow, Pill } from "@/src/components/page";
import { Avatar, AppText, Button, SearchBar } from "@/src/components/ui";
import { errorText, rpc, type Author, type Person } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

export function PersonRow({ person, onChange }: { person: Person; onChange: (p: Person) => void }) {
  const colors = useTheme();
  const [busy, setBusy] = useState(false);

  async function toggleFollow() {
    setBusy(true);
    const on = !person.following;
    try {
      await rpc("follow_user", { p_user: person.id, p_on: on });
      onChange({ ...person, following: on, followers_count: Math.max(0, person.followers_count + (on ? 1 : -1)) });
    } catch (e) {
      toast.error("Couldn't update that", errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Pressable onPress={() => router.push(`/people/${person.id}` as never)} style={styles.row}>
      <Avatar label={person.name} size={46} uri={person.avatar_url} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText weight="700" numberOfLines={1}>
          {person.name}
        </AppText>
        <AppText muted size={12} numberOfLines={1}>
          {person.handle ? `@${person.handle}` : ""}
          {person.label ? ` · ${person.label}` : ""}
        </AppText>
        {person.headline ? (
          <AppText size={12} numberOfLines={1} style={{ opacity: 0.85 }}>
            {person.headline}
          </AppText>
        ) : person.school ? (
          <AppText size={12} muted numberOfLines={1}>
            {person.school}
            {person.department ? ` · ${person.department}` : ""}
          </AppText>
        ) : null}
      </View>
      {person.is_me ? (
        <Pill label="You" />
      ) : (
        <Button
          title={person.following ? "Following" : person.follows_me ? "Follow back" : "Follow"}
          variant={person.following ? "secondary" : "primary"}
          compact
          loading={busy}
          onPress={toggleFollow}
          style={{ minWidth: 96 }}
        />
      )}
      <View style={{ width: 0, height: 0, backgroundColor: colors.bg }} />
    </Pressable>
  );
}

export function PeopleTab({ bottomPad = 120 }: { bottomPad?: number }) {
  const colors = useTheme();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Person[] | null>(null);
  const [suggested, setSuggested] = useState<Person[]>([]);
  const [requests, setRequests] = useState<(Author & { requested_at: string })[]>([]);
  const [msgRequests, setMsgRequests] = useState(0);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);

  const loadHome = useCallback(async () => {
    try {
      const [s, c, m] = await Promise.all([
        rpc<Person[]>("suggest_people", { p_limit: 12 }),
        rpc<(Author & { requested_at: string })[]>("my_connection_requests"),
        rpc<unknown[]>("my_message_requests"),
      ]);
      setSuggested(s ?? []);
      setRequests(c ?? []);
      setMsgRequests((m ?? []).length);
    } catch (e) {
      toast.error("Couldn't load people", errorText(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadHome();
  }, [loadHome]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults(null);
      return;
    }
    const id = ++seq.current;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const data = await rpc<Person[]>("search_people", { p_query: term, p_limit: 30 });
        if (id === seq.current) setResults(data ?? []);
      } catch (e) {
        if (id === seq.current) toast.error("Search failed", errorText(e));
      } finally {
        if (id === seq.current) setSearching(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  async function answer(a: Author, accept: boolean) {
    try {
      await rpc("respond_connection", { p_user: a.id, p_accept: accept });
      setRequests((prev) => prev.filter((r) => r.id !== a.id));
      toast.success(accept ? "Connected" : "Request declined");
    } catch (e) {
      toast.error("Couldn't answer that", errorText(e));
    }
  }

  const list = results ?? suggested;
  const setPerson = (next: Person) => {
    if (results) setResults((prev) => (prev ?? []).map((p) => (p.id === next.id ? next : p)));
    else setSuggested((prev) => prev.map((p) => (p.id === next.id ? next : p)));
  };

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 14, paddingBottom: bottomPad }}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.fg} onRefresh={() => { setRefreshing(true); void loadHome(); }} />}
    >
      <SearchBar value={q} onChangeText={setQ} placeholder="Search by name or @handle" />

      {!results ? (
        <Group>
          <ListRow
            icon="mail-unread-outline"
            title="Message requests"
            subtitle={msgRequests ? `${msgRequests} waiting for you` : "People who are not connected yet"}
            onPress={() => router.push("/inbox/requests" as never)}
            right={msgRequests ? <Pill label={String(msgRequests)} tone="warn" /> : undefined}
          />
          <ListRow icon="person-circle-outline" title="My profile and privacy" onPress={() => router.push("/people/me" as never)} />
        </Group>
      ) : null}

      {!results && requests.length ? (
        <View style={{ gap: 8 }}>
          <AppText weight="700" size={17}>
            Connection requests
          </AppText>
          {requests.map((r) => (
            <View key={r.id} style={[styles.reqRow, { backgroundColor: colors.surface }]}>
              <Avatar label={r.name} size={40} uri={r.avatar_url} />
              <View style={{ flex: 1 }}>
                <AppText weight="700" numberOfLines={1}>
                  {r.name}
                </AppText>
                <AppText muted size={12} numberOfLines={1}>
                  {r.handle ? `@${r.handle}` : r.label ?? ""}
                </AppText>
              </View>
              <Button title="Accept" compact onPress={() => answer(r, true)} />
              <Pressable hitSlop={8} onPress={() => answer(r, false)}>
                <Ionicons name="close" size={22} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      <AppText weight="700" size={17}>
        {results ? "Results" : "People you may know"}
      </AppText>
      {loading || searching ? (
        <ActivityIndicator color={colors.fg} style={{ marginTop: 16 }} />
      ) : list.length === 0 ? (
        <AppText muted style={{ textAlign: "center", marginTop: 16 }}>
          {results ? "Nobody found. Try a different name." : "No suggestions yet. Search for classmates by name."}
        </AppText>
      ) : (
        <View>
          {list.map((p) => (
            <PersonRow key={p.id} person={p} onChange={setPerson} />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  reqRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderRadius: radii.md },
});
