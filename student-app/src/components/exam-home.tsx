import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { PREMIUM_GREEN } from "@/src/components/premium-badge";
import { HomeExtras } from "@/src/components/home-extras";
import { StudyFeedCard } from "@/src/components/study-feed-card";
import { AppText, Avatar, Screen, TAB_BAR_CLEARANCE } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira } from "@/src/lib/campus";
import { daysUntil, examLabel } from "@/src/lib/exams";
import { notify } from "@/src/lib/feedback";
import { usePremium } from "@/src/lib/premium-state";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Tool = {
  key: string;
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  href: Href;
  premium?: boolean;
};

const TOOLS: Tool[] = [
  { key: "ai", title: "AI tutor", icon: "sparkles-outline", href: "/study/ai", premium: true },
  { key: "pq", title: "Past questions", icon: "document-text-outline", href: "/study/past-questions", premium: true },
  { key: "cbt", title: "CBT practice", icon: "clipboard-outline", href: "/study/cbt" },
  { key: "ai-notes", title: "AI notes", icon: "reader-outline", href: "/study/notes" },
  { key: "cards", title: "Flashcards", icon: "albums-outline", href: "/study/flashcards" },
  { key: "plan", title: "Study plan", icon: "list-outline", href: "/study/planner" },
  { key: "tasks", title: "Tasks", icon: "checkbox-outline", href: "/study/assignments" },
  { key: "exams", title: "Exam dates", icon: "alarm-outline", href: "/study/exams" },
  { key: "focus", title: "Focus timer", icon: "timer-outline", href: "/study/focus" },
  { key: "library", title: "Library", icon: "library-outline", href: "/study/books" as never },
  { key: "notes", title: "Saved notes", icon: "create-outline", href: "/study/library" },
  { key: "rooms", title: "Prep rooms", icon: "people-outline", href: "/(tabs)/community" },
  { key: "insights", title: "Insights", icon: "analytics-outline", href: "/study/insights" },
];

type NextPlan = { title: string; starts_at: string };

/** Home screen for students who are preparing for JAMB, WAEC, NECO or a similar exam. */
export function ExamHome() {
  const { user } = useAuth();
  const colors = useTheme();
  const { goals, refresh: refreshKind } = useStudentKind();
  const premium = usePremium();
  const [name, setName] = useState("Student");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [wallet, setWallet] = useState<number | null>(null);
  const [unread, setUnread] = useState(0);
  const [openTasks, setOpenTasks] = useState(0);
  const [cbtAvg, setCbtAvg] = useState<number | null>(null);
  const [cbtCount, setCbtCount] = useState(0);
  const [nextPlan, setNextPlan] = useState<NextPlan | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    const nowIso = new Date().toISOString();
    const [p, w, n, t, cbtRes, planRes] = await Promise.all([
      supabase.from("profiles").select("preferred_name, first_name, full_name, avatar_url").eq("id", user.id).maybeSingle(),
      supabase.from("wallets").select("balance").eq("user_id", user.id).maybeSingle(),
      supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", user.id).in("app_audience", ["student", "all"]).eq("is_read", false),
      supabase.from("academic_tasks").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("is_done", false),
      supabase.from("cbt_attempts").select("total, correct").eq("user_id", user.id).order("created_at", { ascending: false }).limit(20),
      supabase.from("study_plan_blocks").select("title, starts_at").eq("user_id", user.id).gt("ends_at", nowIso).order("starts_at", { ascending: true }).limit(1).maybeSingle(),
    ]);
    setName(p.data?.preferred_name || p.data?.first_name || p.data?.full_name || user.email?.split("@")[0] || "Student");
    setAvatarUrl(p.data?.avatar_url ?? null);
    setWallet(Number(w.data?.balance ?? 0));
    setUnread(n.count ?? 0);
    setOpenTasks(t.count ?? 0);
    const attempts = (cbtRes.data as { total: number | null; correct: number | null }[] | null) ?? [];
    const scored = attempts.filter((a) => a.total && a.correct != null);
    setCbtCount(scored.length);
    setCbtAvg(
      scored.length
        ? Math.round((scored.reduce((s, a) => s + Number(a.correct) / Number(a.total), 0) / scored.length) * 100)
        : null,
    );
    setNextPlan((planRes.data as NextPlan | null) ?? null);
    setRefreshing(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      void refreshKind();
      void load();
      void premium.refresh();
    }, [refreshKind, load, premium.refresh]),
  );

  const days = daysUntil(goals.date);
  const examNames = goals.exams.map(examLabel).join(" · ");
  const targetLine = [goals.school, goals.course].filter(Boolean).join(" · ");
  const needsSetup = goals.subjects.length === 0 || !goals.date;

  function confirmAdmitted() {
    notify(
      "Got admitted?",
      "Switch to a school account to unlock courses, timetable, classes, and campus services.",
      [
        { text: "Not yet", style: "cancel" },
        { text: "Continue", onPress: () => router.push({ pathname: "/onboarding", params: { mode: "admitted" } }) },
      ],
    );
  }

  return (
    <Screen padded={false} tabClearance>
      <ScrollView
        contentContainerStyle={{ gap: 12, paddingTop: 4, paddingBottom: TAB_BAR_CLEARANCE + 24 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
              void premium.refresh();
              void refreshKind();
            }}
            tintColor={colors.fg}
          />
        }
      >
        <View style={styles.header}>
          <Pressable onPress={() => router.push("/(tabs)/profile")} style={styles.greeting} accessibilityLabel="Open profile">
            <Avatar uri={avatarUrl} label={name} size={40} />
            <View style={{ flex: 1, gap: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <AppText size={18} weight="700" numberOfLines={1} style={{ flexShrink: 1 }}>
                  Hi, {name}
                </AppText>
              </View>
              <AppText muted size={12} numberOfLines={1}>
                {targetLine || "Exam prep"}
              </AppText>
            </View>
          </Pressable>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              onPress={() => router.push("/support")}
              style={[styles.iconBtn, { backgroundColor: colors.surface }]}
              accessibilityLabel="Help"
            >
              <Ionicons name="headset-outline" size={18} color={colors.fg} />
            </Pressable>
            <Pressable
              onPress={() => router.push("/notifications")}
              style={[styles.iconBtn, { backgroundColor: colors.surface }]}
              accessibilityLabel={unread ? `Notifications, ${unread} unread` : "Notifications"}
            >
              <Ionicons name="notifications-outline" size={18} color={colors.fg} />
              {unread ? (
                <View style={[styles.badge, { backgroundColor: colors.danger, borderColor: colors.bg }]}>
                  <AppText size={10} weight="700" style={{ color: "#fff", lineHeight: 12 }}>
                    {unread > 9 ? "9+" : unread}
                  </AppText>
                </View>
              ) : null}
            </Pressable>
          </View>
        </View>

        {/* Countdown */}
        <Pressable
          onPress={() => router.push("/exam-goals")}
          style={[styles.hero, { backgroundColor: colors.accent }]}
          accessibilityLabel="Edit exam goals"
        >
          <View style={styles.heroTop}>
            <View style={[styles.heroBadge, { backgroundColor: "rgba(60,49,91,0.14)" }]}>
              <Ionicons name="flag" size={14} color={colors.onAccent} />
              <AppText size={11} weight="700" style={{ color: colors.onAccent }}>
                {examNames ? examNames.toUpperCase() : "YOUR EXAM"}
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.onAccent} />
          </View>
          {days != null ? (
            days >= 0 ? (
              <AppText size={44} weight="700" style={{ color: colors.onAccent }}>
                {days}
                <AppText size={16} weight="600" style={{ color: colors.onAccent }}>
                  {days === 1 ? " day to go" : " days to go"}
                </AppText>
              </AppText>
            ) : (
              <>
                <AppText size={22} weight="700" style={{ color: colors.onAccent }}>
                  Exam date passed
                </AppText>
                <AppText size={13} style={{ color: colors.onAccent, opacity: 0.85 }}>
                  Tap to update
                </AppText>
              </>
            )
          ) : (
            <AppText size={22} weight="700" style={{ color: colors.onAccent }}>
              Set exam date
            </AppText>
          )}
          <AppText size={12} weight="600" style={{ color: colors.onAccent, opacity: 0.9, marginTop: "auto" }} numberOfLines={1}>
            {goals.subjects.length
              ? `${goals.subjects.length} subject${goals.subjects.length === 1 ? "" : "s"}`
              : "No subjects yet"}
            {goals.targetScore ? ` · target ${goals.targetScore}` : ""}
            {openTasks ? ` · ${openTasks} open task${openTasks === 1 ? "" : "s"}` : ""}
          </AppText>
        </Pressable>

        {needsSetup ? (
          <Pressable
            onPress={() => router.push("/exam-goals")}
            style={[styles.slim, { backgroundColor: colors.surface }]}
          >
            <View style={[styles.slimIcon, { backgroundColor: colors.soft }]}>
              <Ionicons name="create-outline" size={18} color={colors.fg} />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <AppText weight="700" size={14}>
                Set exam goals
              </AppText>
              <AppText muted size={12}>
                Pick subjects & exam date
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        ) : null}

        {!premium.active && !premium.loading ? (
          <Pressable
            onPress={() => router.push("/premium")}
            style={[styles.slim, { backgroundColor: colors.heroBg }]}
            accessibilityLabel="Get Premium"
          >
            <View style={[styles.slimIcon, { backgroundColor: PREMIUM_GREEN }]}>
              <Ionicons name="lock-open-outline" size={18} color="#fff" />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <AppText weight="700" size={14} style={{ color: colors.heroFg }}>
                Unlock AI tutor & past questions
              </AppText>
              <AppText size={12} style={{ color: colors.heroMuted }}>
                {formatNaira(premium.price)}/month
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.heroMuted} />
          </Pressable>
        ) : null}

        <Pressable onPress={() => router.push("/study/past-questions")} style={[styles.slim, { backgroundColor: colors.accentSoft }]}>
          <View style={[styles.slimIcon, { backgroundColor: colors.accent }]}>
            <Ionicons name="document-text" size={18} color={colors.onAccent} />
          </View>
          <View style={{ flex: 1, gap: 1 }}>
            <AppText weight="700" size={14}>
              Past questions
            </AppText>
            <AppText muted size={12}>
              Real JAMB & WAEC papers by year
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <View style={styles.glanceRow}>
          <Pressable onPress={() => router.push("/wallet")} style={[styles.glanceCard, { backgroundColor: colors.surface }]}>
            <View style={[styles.slimIcon, { backgroundColor: colors.soft }]}>
              <Ionicons name="wallet-outline" size={18} color={colors.fg} />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <AppText muted size={11} weight="600">
                WALLET
              </AppText>
              <AppText weight="700" size={16} numberOfLines={1}>
                {wallet == null ? "—" : formatNaira(wallet)}
              </AppText>
            </View>
          </Pressable>
          <Pressable onPress={() => router.push("/study/cbt")} style={[styles.glanceCard, { backgroundColor: colors.surface }]}>
            <View style={[styles.slimIcon, { backgroundColor: colors.accentSoft }]}>
              <Ionicons name="clipboard-outline" size={18} color={colors.accent} />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <AppText muted size={11} weight="600">
                CBT AVG
              </AppText>
              <AppText weight="700" size={16} numberOfLines={1}>
                {cbtAvg != null ? `${cbtAvg}% (${cbtCount})` : "Take test"}
              </AppText>
            </View>
          </Pressable>
        </View>

        {nextPlan ? (
          <Pressable onPress={() => router.push("/study/planner")} style={[styles.slim, { backgroundColor: colors.surface }]}>
            <View style={[styles.slimIcon, { backgroundColor: colors.accentSoft }]}>
              <Ionicons name="time-outline" size={18} color={colors.accent} />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <AppText muted size={11} weight="600">
                NEXT STUDY SESSION
              </AppText>
              <AppText weight="700" size={14} numberOfLines={1}>
                {nextPlan.title} · {new Date(nextPlan.starts_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        ) : null}

        <HomeExtras />

        <StudyFeedCard title="Today for your subjects" showScope />

        <AppText weight="700" size={16} style={{ paddingHorizontal: 20, marginTop: 4 }}>
          Study tools
        </AppText>
        <View style={styles.grid}>
          {TOOLS.map((t) => {
            const locked = Boolean(t.premium) && !premium.active && !premium.loading;
            return (
              <Pressable
                key={t.key}
                onPress={() => router.push(t.href)}
                style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.75 : 1 }]}
              >
                <View style={[styles.tileIcon, { backgroundColor: colors.surface }]}>
                  <Ionicons name={t.icon} size={22} color={colors.fg} />
                  {locked ? (
                    <View style={[styles.lock, { backgroundColor: PREMIUM_GREEN, borderColor: colors.bg }]}>
                      <Ionicons name="lock-closed" size={9} color="#fff" />
                    </View>
                  ) : null}
                </View>
                <AppText size={11} weight="500" numberOfLines={1}>
                  {t.title}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        <Pressable
          onPress={confirmAdmitted}
          style={[styles.slim, { backgroundColor: colors.surface }]}
        >
          <View style={[styles.slimIcon, { backgroundColor: colors.soft }]}>
            <Ionicons name="school-outline" size={18} color={colors.fg} />
          </View>
          <View style={{ flex: 1, gap: 1 }}>
            <AppText weight="700" size={14}>
              Got admitted?
            </AppText>
            <AppText muted size={12}>
              Switch to school account
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 20, flexDirection: "row", alignItems: "center", gap: 10 },
  greeting: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  badge: {
    position: "absolute",
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  hero: { marginHorizontal: 20, borderRadius: radii.lg, padding: 18, gap: 6, minHeight: 168 },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 },
  heroBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    maxWidth: "85%",
  },
  slim: {
    marginHorizontal: 20,
    borderRadius: radii.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 64,
  },
  slimIcon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  glanceRow: { flexDirection: "row", gap: 10, paddingHorizontal: 20 },
  glanceCard: {
    flex: 1,
    borderRadius: radii.md,
    paddingVertical: 12,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  grid: { paddingHorizontal: 16, flexDirection: "row", flexWrap: "wrap" },
  tile: { width: "25%", alignItems: "center", gap: 6, paddingVertical: 10, paddingHorizontal: 4 },
  tileIcon: { width: 52, height: 52, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  lock: {
    position: "absolute",
    top: -3,
    right: -3,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
