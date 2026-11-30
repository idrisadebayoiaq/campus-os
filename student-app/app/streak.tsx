import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import { Empty, Group, ListRow, Notice, PageShell, Section } from "@/src/components/page";
import { AppText, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira } from "@/src/lib/campus";
import { errorText, timeAgo } from "@/src/lib/community";
import { notify } from "@/src/lib/feedback";
import {
  claimStreak,
  countdown,
  loadStreak,
  moveStreakToWallet,
  setStreakReminders,
  streakHistory,
  type StreakEntry,
  type StreakStatus,
} from "@/src/lib/streak";
import { celebrateWin } from "@/src/lib/win";
import { useTheme } from "@/src/theme/ThemeProvider";

const FLAME = "#F97316";
const FLAME_SOFT = "#FDBA74";
const ICE = "#38BDF8";

const ENTRY: Record<StreakEntry["kind"], { icon: keyof typeof Ionicons.glyphMap; label: (e: StreakEntry) => string }> = {
  claim: { icon: "flame", label: (e) => `Day ${e.day_no ?? ""}`.trim() },
  freeze: { icon: "snow", label: () => "Freeze used" },
  convert: { icon: "wallet-outline", label: () => "To wallet" },
  spend: { icon: "bag-check-outline", label: () => "Paid" },
  withdraw: { icon: "arrow-up-outline", label: () => "Withdrawn" },
  adjust: { icon: "sparkles-outline", label: () => "Bonus" },
};

function Flame({ count, lit }: { count: number; lit: boolean }) {
  const pulse = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(1)).current;
  const last = useRef(count);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  useEffect(() => {
    if (count > last.current) {
      pop.setValue(0.6);
      Animated.spring(pop, { toValue: 1, friction: 3, tension: 120, useNativeDriver: true }).start();
    }
    last.current = count;
  }, [count, pop]);

  const scale = Animated.multiply(pop, pulse.interpolate({ inputRange: [0, 1], outputRange: [1, lit ? 1.08 : 1.02] }));
  const rotate = pulse.interpolate({ inputRange: [0, 1], outputRange: ["-3deg", "3deg"] });

  return (
    <View style={styles.flameWrap}>
      <Animated.View style={{ transform: [{ scale }, { rotate }] }}>
        <Ionicons name="flame" size={132} color={lit ? FLAME : FLAME_SOFT} />
      </Animated.View>
      <View style={styles.flameCount} pointerEvents="none">
        <AppText size={34} weight="700" style={{ color: "#FFFFFF", lineHeight: 40 }}>
          {count}
        </AppText>
      </View>
    </View>
  );
}

function Dot({ day, reward, done, today }: { day: number; reward: number; done: boolean; today: boolean }) {
  const colors = useTheme();
  const gift = day === 7;
  const bg = done ? FLAME : colors.surface;
  return (
    <View style={styles.dotCol}>
      <View style={[styles.dot, { backgroundColor: bg, borderColor: today ? FLAME : "transparent" }]}>
        {done ? (
          <Ionicons name={gift ? "gift" : "checkmark"} size={18} color="#FFFFFF" />
        ) : gift ? (
          <Ionicons name="gift-outline" size={18} color={today ? FLAME : colors.muted} />
        ) : (
          <AppText size={13} weight="700" style={{ color: today ? FLAME : colors.muted }}>
            {day}
          </AppText>
        )}
      </View>
      <AppText size={11} weight={gift ? "700" : "500"} style={{ color: gift ? FLAME : colors.muted }}>
        {formatNaira(reward)}
      </AppText>
    </View>
  );
}

export default function StreakScreen() {
  const { user } = useAuth();
  const colors = useTheme();
  const [s, setS] = useState<StreakStatus | null>(null);
  const [history, setHistory] = useState<StreakEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<"claim" | "move" | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    if (!user) return;
    const [status, rows] = await Promise.all([loadStreak(), streakHistory(15).catch(() => [] as StreakEntry[])]);
    setS(status);
    setHistory(rows ?? []);
    setLoading(false);
    setRefreshing(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!s?.claimed_today) return;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [s?.claimed_today]);

  useEffect(() => {
    if (s?.claimed_today && s.next_at && new Date(s.next_at).getTime() <= now) void load();
  }, [now, s?.claimed_today, s?.next_at, load]);

  async function claim() {
    if (busy || !s?.claimable) return;
    setBusy("claim");
    try {
      const r = await claimStreak();
      celebrateWin("streak", { title: `+${formatNaira(r.reward)} · Day ${r.streak}` });
      if (r.got_freeze) notify("Freeze earned", "Saves your streak if you miss a day.", undefined, { tone: "success" });
      else if (r.used_freeze) notify("Streak saved", "A freeze covered yesterday.", undefined, { tone: "info" });
      await load();
    } catch (e) {
      notify("Couldn't claim", errorText(e), undefined, { tone: "danger" });
      void load();
    } finally {
      setBusy(null);
    }
  }

  async function move() {
    if (busy || !s || s.balance <= 0) return;
    setBusy("move");
    try {
      const r = await moveStreakToWallet();
      notify(`${formatNaira(r.moved)} moved`, `Wallet ${formatNaira(r.wallet_balance)}`, undefined, { tone: "success" });
      await load();
    } catch (e) {
      notify("Couldn't move", errorText(e), undefined, { tone: "danger" });
    } finally {
      setBusy(null);
    }
  }

  async function toggleReminders() {
    if (!s) return;
    const next = !s.reminders;
    setS({ ...s, reminders: next });
    try {
      await setStreakReminders(next);
      notify(next ? "Reminders on" : "Reminders off", undefined, undefined, { tone: "info" });
    } catch (e) {
      setS({ ...s, reminders: !next });
      notify("Couldn't save", errorText(e), undefined, { tone: "danger" });
    }
  }

  const bell = s ? (
    <Pressable onPress={() => void toggleReminders()} hitSlop={10} accessibilityLabel="Daily reminder" style={[styles.bell, { backgroundColor: colors.surface }]}>
      <Ionicons name={s.reminders ? "notifications" : "notifications-off-outline"} size={19} color={colors.fg} />
    </Pressable>
  ) : undefined;

  if (!loading && (!s || !s.eligible)) {
    return (
      <PageShell title="Streak">
        <Empty icon="flame-outline" title="For students" />
      </PageShell>
    );
  }

  const left = s ? Math.max(0, s.move_daily_max - s.moved_today) : 0;

  return (
    <PageShell
      title="Streak"
      right={bell}
      loading={loading}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
    >
      {s ? (
        <>
          <View style={[styles.hero, { backgroundColor: colors.heroBg }]}>
            <Flame count={s.streak} lit={s.claimed_today} />
            <AppText size={15} weight="700" style={{ color: colors.heroFg }}>
              day streak
            </AppText>
            <View style={styles.chips}>
              <View style={[styles.chip, { backgroundColor: "rgba(255,255,255,0.12)" }]}>
                <Ionicons name="trophy-outline" size={13} color={colors.heroFg} />
                <AppText size={12} weight="700" style={{ color: colors.heroFg }}>
                  Best {s.longest}
                </AppText>
              </View>
              {Array.from({ length: s.freezes }).map((_, i) => (
                <View key={i} style={[styles.chip, { backgroundColor: "rgba(56,189,248,0.22)" }]}>
                  <Ionicons name="snow" size={13} color={ICE} />
                  <AppText size={12} weight="700" style={{ color: colors.heroFg }}>
                    Freeze
                  </AppText>
                </View>
              ))}
            </View>
          </View>

          <View style={styles.dots}>
            {s.days.map((d) => (
              <Dot key={d.day} {...d} />
            ))}
          </View>

          {s.freeze_will_save ? <Notice icon="snow-outline">A freeze will save your streak.</Notice> : null}

          {s.claimable ? (
            <Button title={`Claim ${formatNaira(s.next_reward)}`} onPress={() => void claim()} loading={busy === "claim"} />
          ) : (
            <Button variant="secondary" title={`Next in ${countdown(s.next_at, now)}`} disabled />
          )}

          <View style={[styles.balance, { backgroundColor: colors.surface }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText size={12} muted>
                Streak money
              </AppText>
              <AppText size={26} weight="700">
                {formatNaira(s.balance)}
              </AppText>
              <AppText size={11} muted>
                {left > 0 ? `${formatNaira(left)} left today` : "Limit reached today"}
              </AppText>
            </View>
            <Button
              compact
              title="Move to wallet"
              onPress={() => void move()}
              loading={busy === "move"}
              disabled={s.balance <= 0 || left <= 0 || busy !== null}
            />
          </View>

          {history.length ? (
            <Section title="History" action={<AppText size={12} muted>{`${formatNaira(s.total_earned)} earned`}</AppText>}>
              <Group>
                {history.map((e) => {
                  const meta = ENTRY[e.kind] ?? ENTRY.adjust;
                  const amt = Number(e.amount);
                  return (
                    <ListRow
                      key={e.id}
                      icon={meta.icon}
                      title={meta.label(e)}
                      subtitle={timeAgo(e.created_at)}
                      value={amt === 0 ? "—" : `${amt > 0 ? "+" : "-"}${formatNaira(Math.abs(amt))}`}
                      valueTone={amt > 0 ? "success" : "neutral"}
                      onPress={e.kind === "convert" ? () => router.push("/wallet") : undefined}
                    />
                  );
                })}
              </Group>
            </Section>
          ) : null}
        </>
      ) : null}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: 28, paddingVertical: 22, paddingHorizontal: 20, alignItems: "center", gap: 6 },
  flameWrap: { width: 150, height: 150, alignItems: "center", justifyContent: "center" },
  flameCount: { position: "absolute", top: 62, left: 0, right: 0, alignItems: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, marginTop: 4 },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  dots: { flexDirection: "row", justifyContent: "space-between" },
  dotCol: { alignItems: "center", gap: 4 },
  dot: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: 2 },
  balance: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16, borderRadius: 20 },
  bell: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
});
