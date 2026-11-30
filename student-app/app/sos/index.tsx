import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, Vibration, View } from "react-native";
import { Notice, PageShell, Pill, Section } from "@/src/components/page";
import { AppText, Avatar, Button } from "@/src/components/ui";
import { errorText } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import {
  addressFor,
  callNumber,
  currentFix,
  ensureLocationPermission,
  loadSosInbox,
  loadSosOverview,
  postSosLocation,
  resolveSos,
  smsSos,
  SOS_POST_MS,
  SOS_RED,
  SOS_RED_DARK,
  startSos,
  type EmergencyContact,
  type Fix,
  type SosInboxItem,
  type SosOverview,
} from "@/src/lib/sos";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const HOLD_MS = 2000;
const COUNTDOWN = 5;
const DOTS = 28;
const RING = 268;
const BUTTON = 196;

type Phase = "idle" | "countdown" | "sending" | "active";

export default function SosScreen() {
  const colors = useTheme();
  const [overview, setOverview] = useState<SosOverview | null>(null);
  const [inbox, setInbox] = useState<SosInboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState<Phase>("idle");
  const [count, setCount] = useState(COUNTDOWN);
  const [alertId, setAlertId] = useState<string | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [locOff, setLocOff] = useState(false);
  const [notified, setNotified] = useState(0);
  const [busy, setBusy] = useState(false);
  const lastPost = useRef(0);

  const load = useCallback(async () => {
    try {
      const [o, i] = await Promise.all([loadSosOverview(), loadSosInbox().catch(() => [] as SosInboxItem[])]);
      setOverview(o);
      setInbox(i);
      // A running alert (for example after the app was reopened) picks up where it left off.
      setAlertId((cur) => cur ?? o.active_alert?.id ?? null);
      setPhase((p) => (p === "idle" && o.active_alert ? "active" : p));
    } catch (e) {
      toast.error("Couldn't load", errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  /* ---- countdown ---- */
  useEffect(() => {
    if (phase !== "countdown") return;
    if (count <= 0) {
      void send();
      return;
    }
    Vibration.vibrate(40);
    const t = setTimeout(() => setCount((c) => c - 1), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, count]);

  async function send() {
    setPhase("sending");
    try {
      const ok = await ensureLocationPermission();
      setLocOff(!ok);
      const f = ok ? await currentFix() : null;
      if (ok && !f) setLocOff(true);
      const address = f
        ? await Promise.race([addressFor(f), new Promise<null>((r) => setTimeout(() => r(null), 3000))])
        : null;
      const res = await startSos({ lat: f?.lat ?? null, lng: f?.lng ?? null, accuracy: f?.accuracy ?? null, address });
      setFix(f);
      setNotified(res.notified);
      setAlertId(res.id);
      lastPost.current = Date.now();
      Vibration.vibrate([0, 200, 100, 200]);
      setPhase("active");
      void load();
    } catch (e) {
      setPhase("idle");
      notify("SOS not sent", errorText(e), undefined, { tone: "danger" });
    }
  }

  /* ---- live location while active ---- */
  useEffect(() => {
    if (phase !== "active" || !alertId) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    void (async () => {
      const ok = await ensureLocationPermission();
      if (!ok || cancelled) {
        setLocOff(!ok);
        return;
      }
      try {
        sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, timeInterval: SOS_POST_MS, distanceInterval: 0 },
          (pos) => {
            const now = Date.now();
            if (now - lastPost.current < SOS_POST_MS - 1500) return;
            lastPost.current = now;
            const f: Fix = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null };
            setFix(f);
            setLocOff(false);
            postSosLocation(alertId, f.lat, f.lng, f.accuracy).catch((e) => {
              if (/over/i.test(errorText(e))) {
                setPhase("idle");
                setAlertId(null);
                void load();
              }
            });
          },
        );
        if (cancelled) sub.remove();
      } catch {
        setLocOff(true);
      }
    })();
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [phase, alertId, load]);

  async function finish(falseAlarm: boolean) {
    if (!alertId || busy) return;
    setBusy(true);
    try {
      await resolveSos(alertId, falseAlarm);
      setAlertId(null);
      setPhase("idle");
      setOverview((o) => (o ? { ...o, active_alert: null } : o));
      toast.success(falseAlarm ? "Marked as false alarm" : "Marked safe", "Your contacts were told.");
      void load();
    } catch (e) {
      notify("Couldn't update", errorText(e), undefined, { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  const contacts = overview?.contacts ?? [];
  const covered = contacts.filter((c) => c.status === "accepted").length;
  const active = phase === "active" || phase === "sending";

  return (
    <PageShell
      title="SOS"
      loading={loading}
      right={
        <Pressable
          onPress={() => router.push("/sos/contacts" as never)}
          hitSlop={8}
          accessibilityLabel="Emergency contacts"
          style={[styles.roundBtn, { backgroundColor: colors.surface }]}
        >
          <Ionicons name="people" size={20} color={colors.fg} />
        </Pressable>
      }
    >
      {inbox.length > 0 ? (
        <Section>
          {inbox.map((a) => (
            <Pressable
              key={a.id}
              onPress={() => router.push(`/sos/${a.id}` as never)}
              style={[styles.incoming, { backgroundColor: SOS_RED }]}
            >
              <Avatar label={a.name} uri={a.avatar_url} size={40} />
              <View style={{ flex: 1 }}>
                <AppText weight="700" style={{ color: "#fff" }} numberOfLines={1}>
                  {a.name} needs help
                </AppText>
                <AppText size={12} style={{ color: "rgba(255,255,255,0.85)" }}>
                  Tap to see where
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#fff" />
            </Pressable>
          ))}
        </Section>
      ) : null}

      {phase === "idle" ? (
        <IdleView covered={covered} onTrigger={() => { setCount(COUNTDOWN); setPhase("countdown"); }} />
      ) : null}

      {phase === "countdown" ? (
        <View style={styles.center}>
          <View style={[styles.bigCircle, { backgroundColor: SOS_RED }]}>
            <AppText size={72} weight="700" style={{ color: "#fff", lineHeight: 84 }}>
              {Math.max(count, 0)}
            </AppText>
          </View>
          <AppText weight="700" size={18}>
            Sending SOS
          </AppText>
          <Button title="Cancel" variant="secondary" onPress={() => setPhase("idle")} style={{ alignSelf: "stretch" }} />
        </View>
      ) : null}

      {active ? (
        <ActiveView
          sending={phase === "sending"}
          notified={notified}
          locOff={locOff}
          fix={fix}
          contacts={contacts}
          busy={busy}
          onSafe={() => void finish(false)}
          onFalse={() => void finish(true)}
        />
      ) : null}

      {phase === "idle" || phase === "countdown" ? (
        <ContactsStrip contacts={contacts} fix={fix} />
      ) : null}
    </PageShell>
  );
}

/* ------------------------------ idle: press and hold ------------------------------ */

function IdleView({ covered, onTrigger }: { covered: number; onTrigger: () => void }) {
  const colors = useTheme();
  const fill = useRef(new Animated.Value(0)).current;
  const anim = useRef<Animated.CompositeAnimation | null>(null);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const done = useRef(false);

  const dots = useMemo(
    () =>
      Array.from({ length: DOTS }, (_, i) => {
        const a = (i / DOTS) * Math.PI * 2 - Math.PI / 2;
        const r = RING / 2 - 8;
        return {
          i,
          left: RING / 2 + Math.cos(a) * r - 6,
          top: RING / 2 + Math.sin(a) * r - 6,
          opacity: fill.interpolate({
            inputRange: [Math.max(0, i / DOTS - 0.001), (i + 1) / DOTS],
            outputRange: [0.18, 1],
            extrapolate: "clamp",
          }),
        };
      }),
    [fill],
  );

  const scale = fill.interpolate({ inputRange: [0, 1], outputRange: [1, 0.94] });

  function stopTick() {
    if (tick.current) clearInterval(tick.current);
    tick.current = null;
  }

  function begin() {
    done.current = false;
    Vibration.vibrate(15);
    stopTick();
    tick.current = setInterval(() => Vibration.vibrate(12), 450);
    anim.current = Animated.timing(fill, { toValue: 1, duration: HOLD_MS, easing: Easing.linear, useNativeDriver: true });
    anim.current.start(({ finished }) => {
      if (!finished) return;
      done.current = true;
      stopTick();
      Vibration.vibrate(300);
      onTrigger();
      setTimeout(() => fill.setValue(0), 400);
    });
  }

  function release() {
    if (done.current) return;
    stopTick();
    anim.current?.stop();
    Animated.timing(fill, { toValue: 0, duration: 180, useNativeDriver: true }).start();
  }

  useEffect(() => stopTick, []);

  return (
    <View style={styles.center}>
      <View style={{ width: RING, height: RING }}>
        {dots.map((d) => (
          <Animated.View key={d.i} style={[styles.dot, { left: d.left, top: d.top, opacity: d.opacity }]} />
        ))}
        <Pressable
          onPressIn={begin}
          onPressOut={release}
          accessibilityRole="button"
          accessibilityLabel="Hold to send SOS"
          style={styles.holdWrap}
        >
          <Animated.View style={[styles.bigCircle, { backgroundColor: SOS_RED, transform: [{ scale }] }]}>
            <Ionicons name="alert" size={44} color="#fff" />
            <AppText size={34} weight="700" style={{ color: "#fff", lineHeight: 40, letterSpacing: 2 }}>
              SOS
            </AppText>
          </Animated.View>
        </Pressable>
      </View>
      <AppText weight="700" size={16}>
        Hold 2 seconds
      </AppText>
      <View style={styles.row}>
        <Ionicons
          name={covered > 0 ? "shield-checkmark" : "shield-outline"}
          size={16}
          color={covered > 0 ? colors.success : colors.warn}
        />
        <AppText size={13} muted>
          {covered > 0 ? `${covered} ${covered === 1 ? "contact" : "contacts"} ready` : "No contacts yet"}
        </AppText>
      </View>
    </View>
  );
}

/* ------------------------------ active ------------------------------ */

function ActiveView({
  sending,
  notified,
  locOff,
  fix,
  contacts,
  busy,
  onSafe,
  onFalse,
}: {
  sending: boolean;
  notified: number;
  locOff: boolean;
  fix: Fix | null;
  contacts: EmergencyContact[];
  busy: boolean;
  onSafe: () => void;
  onFalse: () => void;
}) {
  const colors = useTheme();
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1400, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const halo = {
    opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
    transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }],
  };

  return (
    <View style={{ gap: 18 }}>
      <View style={styles.center}>
        <View style={styles.pulseBox}>
          <Animated.View style={[styles.halo, halo]} />
          <View style={[styles.bigCircle, { width: 132, height: 132, borderRadius: 66, backgroundColor: SOS_RED }]}>
            <Ionicons name={sending ? "locate" : "radio"} size={40} color="#fff" />
          </View>
        </View>
        <AppText weight="700" size={20} style={{ color: SOS_RED }}>
          {sending ? "Sending…" : "SOS is on"}
        </AppText>
        {!sending ? (
          <View style={styles.row}>
            <Ionicons name="notifications" size={15} color={colors.muted} />
            <AppText size={13} muted>
              {notified > 0 ? `${notified} alerted` : "No app contacts alerted"}
            </AppText>
          </View>
        ) : null}
      </View>

      {locOff ? <Notice tone="warn" icon="location-outline">Location is off. Contacts can't see where you are.</Notice> : null}

      {!sending ? (
        <View style={{ gap: 10 }}>
          <Button title="I'm safe" onPress={onSafe} loading={busy} />
          <Button title="False alarm" variant="secondary" onPress={onFalse} disabled={busy} />
        </View>
      ) : null}

      <ContactsStrip contacts={contacts} fix={fix} />
    </View>
  );
}

/* ------------------------------ contacts ------------------------------ */

function ContactsStrip({ contacts, fix }: { contacts: EmergencyContact[]; fix: Fix | null }) {
  const colors = useTheme();
  if (!contacts.length) {
    return (
      <Notice tone="warn" icon="people-outline">
        <Pressable onPress={() => router.push("/sos/contacts" as never)}>
          <AppText size={13} weight="600">
            Add an emergency contact
          </AppText>
        </Pressable>
      </Notice>
    );
  }
  return (
    <Section title="Contacts">
      <View style={[styles.group, { backgroundColor: colors.surface }]}>
        {contacts.map((c, i) => {
          const phone = c.phone;
          return (
            <View
              key={c.id}
              style={[styles.contactRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}
            >
              <Avatar label={c.name} uri={c.avatar_url} size={36} />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText weight="600" numberOfLines={1}>
                  {c.name}
                </AppText>
                {c.relationship ? (
                  <AppText size={12} muted numberOfLines={1}>
                    {c.relationship}
                  </AppText>
                ) : null}
              </View>
              {c.app_user ? (
                <Pill
                  label={c.status === "accepted" ? "Alerted" : c.status === "pending" ? "Pending" : "Declined"}
                  tone={c.status === "accepted" ? "success" : c.status === "pending" ? "warn" : "danger"}
                />
              ) : null}
              {phone && c.status === "accepted" ? (
                <View style={styles.row}>
                  <Pressable
                    onPress={() => void callNumber(phone)}
                    hitSlop={6}
                    accessibilityLabel={`Call ${c.name}`}
                    style={[styles.roundBtn, { backgroundColor: colors.soft }]}
                  >
                    <Ionicons name="call" size={16} color={colors.fg} />
                  </Pressable>
                  <Pressable
                    onPress={() => void smsSos(phone, fix)}
                    hitSlop={6}
                    accessibilityLabel={`Text ${c.name}`}
                    style={[styles.roundBtn, { backgroundColor: colors.soft }]}
                  >
                    <Ionicons name="chatbubble" size={16} color={colors.fg} />
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", gap: 14, paddingVertical: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  roundBtn: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  holdWrap: { position: "absolute", left: (RING - BUTTON) / 2, top: (RING - BUTTON) / 2, width: BUTTON, height: BUTTON },
  bigCircle: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 6,
    borderColor: SOS_RED_DARK,
  },
  dot: { position: "absolute", width: 12, height: 12, borderRadius: 6, backgroundColor: SOS_RED },
  pulseBox: { width: 220, height: 220, alignItems: "center", justifyContent: "center" },
  halo: { position: "absolute", width: 132, height: 132, borderRadius: 66, backgroundColor: SOS_RED },
  incoming: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: radii.md },
  group: { borderRadius: radii.lg, overflow: "hidden" },
  contactRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
});
