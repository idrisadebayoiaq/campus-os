import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import { Notice, PageShell } from "@/src/components/page";
import { AppText, Avatar } from "@/src/components/ui";
import { errorText, rpc } from "@/src/lib/community";
import { notify } from "@/src/lib/feedback";
import {
  agoText,
  callNumber,
  distanceM,
  distanceText,
  loadSosForContact,
  openDirections,
  SOS_RED,
  SOS_RED_DARK,
  type Fix,
  type SosForContact,
} from "@/src/lib/sos";
import { liveChannel, supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

export default function SosAlertScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const [data, setData] = useState<SosForContact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [me, setMe] = useState<Fix | null>(null);
  const blink = useRef(new Animated.Value(0)).current;

  const load = useCallback(async () => {
    if (!id) {
      setError("SOS alert not found.");
      setLoading(false);
      return;
    }
    try {
      setData(await loadSosForContact(id));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
    if (!id) return;
    // Realtime follows the alert row; the poll also catches the moment it is closed
    // (contacts lose access to a finished alert's row, so no event arrives then).
    const channel = liveChannel(`sos-${id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "sos_alerts", filter: `id=eq.${id}` }, () => void load())
      .subscribe();
    const poll = setInterval(() => void load(), 10_000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      void supabase.removeChannel(channel);
    };
  }, [id, load]);

  // My own position (for the distance), when allowed.
  useEffect(() => {
    let off = false;
    const read = async () => {
      try {
        const cur = await Location.getForegroundPermissionsAsync();
        const ok = cur.granted || (await Location.requestForegroundPermissionsAsync()).granted;
        if (!ok || off) return;
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!off) setMe({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null });
      } catch {
        // No location: the distance is simply not shown.
      }
    };
    void read();
    const t = setInterval(() => void read(), 30_000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, []);

  const live = !!data?.live;
  useEffect(() => {
    if (!live) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(blink, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: false }),
        Animated.timing(blink, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [live, blink]);

  const bannerBg = live
    ? blink.interpolate({ inputRange: [0, 1], outputRange: [SOS_RED, SOS_RED_DARK] })
    : data
      ? colors.success
      : colors.surface;

  const hasPoint = live && data?.lat != null && data?.lng != null;
  const meters = hasPoint && me ? distanceM(me, { lat: data!.lat as number, lng: data!.lng as number }) : null;

  async function message() {
    if (!data) return;
    try {
      const cid = await rpc<string>("start_direct_chat", { p_peer: data.user_id });
      router.push(`/inbox/${cid}` as never);
    } catch (e) {
      notify("Can't message", errorText(e), undefined, { tone: "danger" });
    }
  }

  return (
    <PageShell title="SOS" loading={loading}>
      {error && !data ? <Notice tone="danger">{error}</Notice> : null}

      {data ? (
        <>
          <Animated.View style={[styles.banner, { backgroundColor: bannerBg }]}>
            <Avatar label={data.name} uri={data.avatar_url} size={64} />
            <AppText weight="700" size={22} style={{ color: "#fff", textAlign: "center" }} numberOfLines={2}>
              {data.name}
            </AppText>
            <AppText weight="700" size={15} style={{ color: "rgba(255,255,255,0.92)" }}>
              {live ? "needs help now" : data.status === "false_alarm" ? "false alarm, all okay" : "is safe"}
            </AppText>
            <View style={styles.chips}>
              <View style={styles.chip}>
                <Ionicons name="time-outline" size={13} color="#fff" />
                <AppText size={12} weight="600" style={{ color: "#fff" }}>
                  {live ? `updated ${agoText(data.updated_at, now)}` : `ended ${agoText(data.resolved_at ?? data.updated_at, now)}`}
                </AppText>
              </View>
              {live && data.battery != null ? (
                <View style={styles.chip}>
                  <Ionicons name="battery-half-outline" size={13} color="#fff" />
                  <AppText size={12} weight="600" style={{ color: "#fff" }}>
                    {data.battery}%
                  </AppText>
                </View>
              ) : null}
            </View>
            {data.message ? (
              <AppText size={14} style={{ color: "#fff", textAlign: "center" }} numberOfLines={3}>
                “{data.message}”
              </AppText>
            ) : null}
          </Animated.View>

          {live ? (
            hasPoint ? (
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                <View style={styles.row}>
                  <Ionicons name="location" size={20} color={SOS_RED} />
                  <View style={{ flex: 1 }}>
                    <AppText weight="700" size={16}>
                      {(data.lat as number).toFixed(5)}, {(data.lng as number).toFixed(5)}
                    </AppText>
                    {data.address ? (
                      <AppText size={13} muted numberOfLines={2}>
                        {data.address}
                      </AppText>
                    ) : null}
                  </View>
                </View>
                <View style={styles.chips}>
                  {meters != null ? (
                    <Tag icon="walk-outline" text={`${distanceText(meters)} away`} />
                  ) : null}
                  {data.accuracy != null ? <Tag icon="radio-outline" text={`±${Math.round(data.accuracy)} m`} /> : null}
                </View>
              </View>
            ) : (
              <Notice tone="warn" icon="location-outline">
                Location not shared. Try calling.
              </Notice>
            )
          ) : null}

          <View style={{ gap: 10 }}>
            {hasPoint ? (
              <BigButton
                icon="navigate"
                label="Directions"
                primary
                onPress={() => void openDirections(data.lat as number, data.lng as number)}
              />
            ) : null}
            {live && data.phone ? (
              <BigButton icon="call" label="Call" onPress={() => void callNumber(data.phone as string)} />
            ) : null}
            <BigButton icon="chatbubble-ellipses" label="Message" onPress={() => void message()} />
          </View>
        </>
      ) : null}
    </PageShell>
  );
}

function Tag({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  const colors = useTheme();
  return (
    <View style={[styles.tag, { backgroundColor: colors.soft }]}>
      <Ionicons name={icon} size={14} color={colors.fg} />
      <AppText size={12} weight="700">
        {text}
      </AppText>
    </View>
  );
}

function BigButton({
  icon,
  label,
  onPress,
  primary,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  primary?: boolean;
}) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.big,
        { backgroundColor: primary ? SOS_RED : colors.surface, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <Ionicons name={icon} size={22} color={primary ? "#fff" : colors.fg} />
      <AppText weight="700" size={17} style={{ color: primary ? "#fff" : colors.fg }}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: { alignItems: "center", gap: 8, padding: 22, borderRadius: radii.xl },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: "rgba(255,255,255,0.2)",
  },
  card: { gap: 12, padding: 16, borderRadius: radii.lg },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  tag: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radii.pill },
  big: { height: 58, borderRadius: radii.pill, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
});
