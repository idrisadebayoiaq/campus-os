import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Pill } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button, Input, SearchBar } from "@/src/components/ui";
import {
  ROOM_CATEGORIES,
  ROOM_PRICES,
  ROOM_SECTIONS,
  categoryLabel,
  errorText,
  formatWhen,
  naira,
  rpc,
  type RoomCard,
} from "@/src/lib/community";
import { useAuth } from "@/src/lib/auth";
import { toast } from "@/src/lib/feedback";
import { recall, remember } from "@/src/lib/screen-cache";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type UpcomingClass = { id: string; room_id: string; room_title: string; title: string; scheduled_at: string; status: string };

const PAGE = 20;

type RoomsSnapshot = { rooms: RoomCard[]; done: boolean };

export function RoomCardView({ room }: { room: RoomCard }) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={() => router.push(`/rooms/${room.id}` as never)}
      style={({ pressed }) => [styles.card, { backgroundColor: colors.surface, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={[styles.cover, { backgroundColor: colors.soft }]}>
        {room.cover_url ? (
          <Image source={{ uri: room.cover_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        ) : (
          <Ionicons name="school-outline" size={34} color={colors.accent} />
        )}
        {room.featured ? (
          <View style={[styles.badge, { backgroundColor: colors.accent }]}>
            <AppText size={10} weight="700" style={{ color: colors.onAccent }}>
              Featured
            </AppText>
          </View>
        ) : null}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <AppText weight="700" size={16} numberOfLines={2}>
          {room.title}
        </AppText>
        <AppText muted size={12} numberOfLines={1}>
          {room.tutor_name} · {categoryLabel(room.category)}
          {room.subject ? ` · ${room.subject}` : ""}
        </AppText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {room.rating_count > 0 ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
              <Ionicons name="star" size={12} color="#f59e0b" />
              <AppText size={12} weight="600">
                {Number(room.rating_avg).toFixed(1)} ({room.rating_count})
              </AppText>
            </View>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <Ionicons name="people-outline" size={13} color={colors.muted} />
            <AppText size={12} muted>
              {room.member_count}
              {room.capacity ? `/${room.capacity}` : ""}
            </AppText>
          </View>
          {room.next_session ? (
            <AppText size={12} muted numberOfLines={1}>
              Next: {formatWhen(room.next_session)}
            </AppText>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 2 }}>
          <AppText weight="700" size={14}>
            {room.billing === "free" ? "Free" : `${naira(room.price)}/month`}
          </AppText>
          {room.joined ? <Pill label="Joined" tone="success" /> : room.full ? <Pill label="Waitlist" tone="warn" /> : null}
        </View>
      </View>
    </Pressable>
  );
}

export function RoomsTab({ bottomPad = 120 }: { bottomPad?: number }) {
  const colors = useTheme();
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [section, setSection] = useState("all");
  const [category, setCategory] = useState("all");
  const [price, setPrice] = useState("any");
  const snapKey = user && !q.trim() ? `rooms:${user.id}:${section}:${category}:${price}` : null;
  const snap = recall<RoomsSnapshot>(snapKey);
  const [rooms, setRooms] = useState<RoomCard[]>(snap?.rooms ?? []);
  const [loading, setLoading] = useState(!snap);
  const [refreshing, setRefreshing] = useState(false);
  const [more, setMore] = useState(false);
  const [done, setDone] = useState(snap?.done ?? false);
  const [code, setCode] = useState("");
  const [opening, setOpening] = useState(false);
  const [upcoming, setUpcoming] = useState<UpcomingClass[]>([]);
  const seq = useRef(0);

  const load = useCallback(
    async (reset: boolean) => {
      const id = ++seq.current;
      if (reset) {
        if (!recall(snapKey)) setLoading(true);
      } else setMore(true);
      try {
        const offset = reset ? 0 : rooms.length;
        const data = await rpc<RoomCard[]>("discover_rooms", {
          p_search: q.trim() || null,
          p_category: category,
          p_price: price,
          p_section: section,
          p_limit: PAGE,
          p_offset: offset,
        });
        if (id !== seq.current) return;
        setRooms((prev) => (reset ? data : [...prev, ...data]));
        setDone(data.length < PAGE);
        if (reset) remember<RoomsSnapshot>(snapKey, { rooms: data, done: data.length < PAGE });
      } catch (e) {
        if (id === seq.current) toast.error("Couldn't load rooms", errorText(e));
      } finally {
        if (id === seq.current) {
          setLoading(false);
          setMore(false);
          setRefreshing(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, section, category, price, rooms.length, snapKey],
  );

  useEffect(() => {
    const saved = recall<RoomsSnapshot>(snapKey);
    if (saved) {
      setRooms(saved.rooms);
      setDone(saved.done);
      setLoading(false);
    }
    const t = setTimeout(() => void load(true), q ? 350 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, section, category, price]);

  useEffect(() => {
    if (section !== "mine") return;
    void rpc<UpcomingClass[]>("my_room_sessions")
      .then((r) => setUpcoming(r ?? []))
      .catch(() => undefined);
  }, [section]);

  async function openByCode() {
    const c = code.trim();
    if (c.length < 4) return;
    setOpening(true);
    try {
      const id = await rpc<string | null>("room_by_invite", { p_code: c.toUpperCase() });
      if (!id) throw new Error("No room has that code");
      setCode("");
      router.push(`/rooms/${id}` as never);
    } catch (e) {
      toast.error("Couldn't open that room", errorText(e));
    } finally {
      setOpening(false);
    }
  }

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 14, paddingBottom: bottomPad }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={colors.fg}
          onRefresh={() => {
            setRefreshing(true);
            void load(true);
          }}
        />
      }
    >
      <SearchBar value={q} onChangeText={setQ} placeholder="Search rooms or subjects" />

      <View style={styles.filters}>
        <Select compact label="Show" value={section} options={ROOM_SECTIONS} onChange={setSection} />
        <Select compact label="Category" value={category} options={ROOM_CATEGORIES} onChange={setCategory} />
        <Select compact label="Price" value={price} options={ROOM_PRICES} onChange={setPrice} />
      </View>

      {section === "mine" && upcoming.length ? (
        <View style={{ gap: 8 }}>
          <AppText weight="700" size={17}>
            Upcoming classes
          </AppText>
          {upcoming.slice(0, 5).map((s) => (
            <Pressable
              key={s.id}
              onPress={() => router.push(`/rooms/${s.room_id}` as never)}
              style={[styles.codeBox, { backgroundColor: colors.surface, gap: 2 }]}
            >
              <AppText weight="700" size={14} numberOfLines={1}>
                {s.title}
              </AppText>
              <AppText muted size={12} numberOfLines={1}>
                {s.room_title} · {s.status === "live" ? "Live now" : formatWhen(s.scheduled_at)}
              </AppText>
            </Pressable>
          ))}
        </View>
      ) : null}

      {loading ? (
        <ActivityIndicator color={colors.fg} style={{ marginTop: 30 }} />
      ) : rooms.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="school-outline" size={40} color={colors.muted} />
          <AppText weight="700" size={17}>
            {section === "mine" ? "No rooms joined yet" : "No rooms found"}
          </AppText>
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          {rooms.map((r) => (
            <RoomCardView key={r.id} room={r} />
          ))}
          {!done ? (
            <Button title="Show more" variant="secondary" compact loading={more} onPress={() => void load(false)} />
          ) : null}
        </View>
      )}

      <View style={[styles.codeBox, { backgroundColor: colors.surface }]}>
        <AppText weight="700">Have an invite code?</AppText>
        <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
          <View style={{ flex: 1 }}>
            <Input value={code} onChangeText={setCode} placeholder="Enter code" autoCapitalize="characters" autoCorrect={false} />
          </View>
          <Button title="Open" compact loading={opening} onPress={openByCode} disabled={code.trim().length < 4} />
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: { flexDirection: "row", gap: 12, padding: 12, borderRadius: radii.md },
  cover: { width: 92, height: 92, borderRadius: radii.sm, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  badge: { position: "absolute", top: 6, left: 6, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 40 },
  codeBox: { borderRadius: radii.md, padding: 14, gap: 10 },
});
