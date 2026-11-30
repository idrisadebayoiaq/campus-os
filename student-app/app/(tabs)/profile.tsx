import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ProfileExtras } from "@/src/components/home-extras";
import { Group, ListRow } from "@/src/components/page";
import { RoleBadges, useRoleBadges } from "@/src/components/role-badges";
import { AppText, Avatar, Screen, TAB_BAR_CLEARANCE } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { maskNaira, usePayAuth } from "@/src/lib/pay-auth";
import { formatNaira, getStudentCampus, type StudentCampus } from "@/src/lib/campus";
import { examLabel } from "@/src/lib/exams";
import { notify } from "@/src/lib/feedback";
import { usePremium } from "@/src/lib/premium-state";
import { useStudentKind } from "@/src/lib/student-kind";
import { recall, remember } from "@/src/lib/screen-cache";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type ProfileBits = {
  displayName: string;
  level: string;
  programme: string;
  avatarUrl: string | null;
  verified: boolean;
  pendingVerification: boolean;
};

type ProfileSnapshot = {
  bits: ProfileBits;
  campus: StudentCampus | null;
  balance: number | null;
  activeOrders: number;
  unread: number;
  roleInvites: number;
  hasRoles: boolean;
};

export default function ProfileScreen() {
  const { user, signOut } = useAuth();
  const { hidden: balanceHidden } = usePayAuth();
  const { isExamPrep, goals } = useStudentKind();
  const premium = usePremium();
  const colors = useTheme();
  // The last values shown (memory only), so the screen doesn't pop in from empty placeholders.
  const snapKey = user ? `profile:${user.id}` : null;
  const snap = recall<ProfileSnapshot>(snapKey);
  const [campus, setCampus] = useState<StudentCampus | null>(snap?.campus ?? null);
  const [bits, setBits] = useState<ProfileBits>(
    snap?.bits ?? {
      displayName: "",
      level: "",
      programme: "",
      avatarUrl: null,
      verified: false,
      pendingVerification: false,
    },
  );
  const [balance, setBalance] = useState<number | null>(snap?.balance ?? null);
  const [activeOrders, setActiveOrders] = useState(snap?.activeOrders ?? 0);
  const [unread, setUnread] = useState(snap?.unread ?? 0);
  const [premiumDismissed, setPremiumDismissed] = useState(false);
  const [roleInvites, setRoleInvites] = useState(snap?.roleInvites ?? 0);
  const [hasRoles, setHasRoles] = useState(snap?.hasRoles ?? false);
  const [focusKey, setFocusKey] = useState(0);
  const badges = useRoleBadges(user?.id, focusKey);

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      let cancelled = false;
      setFocusKey((k) => k + 1);
      void (async () => {
        const [offices, reps] = await Promise.all([
          supabase.from("student_offices").select("status").eq("user_id", user.id).in("status", ["invited", "active"]),
          supabase
            .from("class_staff")
            .select("status")
            .eq("user_id", user.id)
            .in("role", ["class_rep", "assistant_rep"])
            .in("status", ["invited", "active"]),
        ]);
        if (cancelled) return;
        const rows = [...(offices.data ?? []), ...(reps.data ?? [])];
        const invites = rows.filter((r) => r.status === "invited").length;
        setRoleInvites(invites);
        setHasRoles(rows.length > 0);
        const cur = recall<ProfileSnapshot>(snapKey);
        if (cur) remember(snapKey, { ...cur, roleInvites: invites, hasRoles: rows.length > 0 });
      })();
      void (async () => {
        const [profileRes, studentRes, campusRow, enrollRes, walletRes, ordersRes, notifRes] = await Promise.all([
          supabase
            .from("profiles")
            .select("first_name, last_name, preferred_name, full_name, avatar_url")
            .eq("id", user.id)
            .maybeSingle(),
          supabase
            .from("student_profiles")
            .select("academic_level, department_name, programme_name, verification_level")
            .eq("user_id", user.id)
            .maybeSingle(),
          getStudentCampus(supabase, user.id),
          supabase
            .from("student_enrollments")
            .select("verification_status")
            .eq("user_id", user.id)
            .eq("is_primary", true)
            .maybeSingle(),
          supabase.from("wallets").select("balance").eq("user_id", user.id).maybeSingle(),
          isExamPrep
            ? supabase
                .from("inspection_requests")
                .select("id", { count: "exact", head: true })
                .eq("student_id", user.id)
                .in("status", ["requested", "accepted", "rescheduled"])
            : supabase
                .from("food_orders")
                .select("id", { count: "exact", head: true })
                .eq("student_id", user.id)
                .in("status", ["placed", "accepted", "preparing", "ready"]),
          supabase
            .from("notifications")
            .select("id", { count: "exact", head: true })
            .eq("user_id", user.id)
            .in("app_audience", ["student", "all"])
            .eq("is_read", false),
        ]);
        if (cancelled) return;
        const p = profileRes.data;
        const s = studentRes.data;
        const name =
          p?.preferred_name?.trim() ||
          [p?.first_name?.trim(), p?.last_name?.trim()].filter(Boolean).join(" ") ||
          p?.full_name?.trim() ||
          "Student";
        const status = enrollRes.data?.verification_status as string | undefined;
        // Each avatar upload gets a new file name, so its URL changes on its own: no cache buster needed.
        const nextBits: ProfileBits = {
          displayName: name,
          level: String(s?.academic_level ?? ""),
          programme: String(s?.programme_name || s?.department_name || ""),
          avatarUrl: p?.avatar_url ?? null,
          verified: status === "verified" || s?.verification_level === "verified",
          pendingVerification: status === "pending",
        };
        const nextBalance = walletRes.data ? Number(walletRes.data.balance ?? 0) : 0;
        setBits(nextBits);
        setCampus(campusRow);
        setBalance(nextBalance);
        setActiveOrders(ordersRes.count ?? 0);
        setUnread(notifRes.count ?? 0);
        const cur = recall<ProfileSnapshot>(snapKey);
        remember<ProfileSnapshot>(snapKey, {
          bits: nextBits,
          campus: campusRow,
          balance: nextBalance,
          activeOrders: ordersRes.count ?? 0,
          unread: notifRes.count ?? 0,
          roleInvites: cur?.roleInvites ?? 0,
          hasRoles: cur?.hasRoles ?? false,
        });
      })();
      return () => {
        cancelled = true;
      };
    }, [user, snapKey, isExamPrep]),
  );

  function onSignOut() {
    notify("Sign out?", undefined, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign out",
        style: "destructive",
        onPress: async () => {
          await signOut();
          router.replace("/(auth)/login");
        },
      },
    ]);
  }

  const cleanLevel = bits.level.replace(/l$/i, "").trim();
  const formattedLevel = cleanLevel ? (/^\d+$/.test(cleanLevel) ? `${cleanLevel}L` : cleanLevel) : null;
  const studyLine = isExamPrep
    ? [goals.exams.map(examLabel).join(" · "), goals.course].filter(Boolean).join(" · ")
    : [formattedLevel, bits.programme || null].filter(Boolean).join(" · ");
  const schoolLine = isExamPrep ? goals.school || campus?.campusName || null : campus?.campusName || null;
  const go = (href: Href) => () => router.push(href);

  return (
    <Screen padded={false} tabClearance>
      <ScrollView
        contentContainerStyle={{ paddingBottom: TAB_BAR_CLEARANCE, paddingHorizontal: 20, gap: 18 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <AppText size={26} weight="700" style={{ flex: 1 }}>
            Profile
          </AppText>
          <Pressable
            onPress={go("/settings")}
            style={[styles.iconBtn, { backgroundColor: colors.surface }]}
            accessibilityLabel="Settings"
          >
            <Ionicons name="settings-outline" size={20} color={colors.fg} />
          </Pressable>
        </View>

        <Pressable
          onPress={go("/profile-edit")}
          style={({ pressed }) => [styles.card, { backgroundColor: colors.heroBg, opacity: pressed ? 0.92 : 1 }]}
        >
          <View>
            <Avatar label={bits.displayName || "?"} size={72} uri={bits.avatarUrl} />
            <View style={[styles.editDot, { backgroundColor: colors.accent, borderColor: colors.heroBg }]}>
              <Ionicons name="pencil" size={12} color={colors.onAccent} />
            </View>
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <AppText size={20} weight="700" numberOfLines={1} style={{ color: colors.heroFg }}>
              {bits.displayName}
            </AppText>
            {studyLine ? (
              <AppText size={13} numberOfLines={1} style={{ color: colors.heroMuted }}>
                {studyLine}
              </AppText>
            ) : null}
            {schoolLine ? (
              <AppText size={13} numberOfLines={1} style={{ color: colors.heroMuted }}>
                {schoolLine}
              </AppText>
            ) : null}
            {isExamPrep ? (
              <View style={[styles.pill, { backgroundColor: "rgba(255,255,255,0.12)" }]}>
                <Ionicons name="flag" size={12} color={colors.heroFg} />
                <AppText size={11} weight="700" style={{ color: colors.heroFg }}>
                  Exam prep
                </AppText>
              </View>
            ) : (
              <View style={[styles.pill, { backgroundColor: bits.verified ? "rgba(22,163,74,0.25)" : "rgba(255,255,255,0.12)" }]}>
                <Ionicons
                  name={bits.verified ? "shield-checkmark" : "shield-outline"}
                  size={12}
                  color={bits.verified ? "#4ade80" : colors.heroFg}
                />
                <AppText size={11} weight="700" style={{ color: bits.verified ? "#4ade80" : colors.heroFg }}>
                  {bits.verified ? "Verified student" : bits.pendingVerification ? "Verification pending" : "Not verified"}
                </AppText>
              </View>
            )}
            <RoleBadges badges={badges} skipVerified fg={colors.heroFg} bg="rgba(255,255,255,0.12)" />
          </View>
        </Pressable>

        <View style={styles.tiles}>
          <Tile icon="wallet-outline" label="Wallet" value={balance == null ? "…" : maskNaira(balance, balanceHidden)} onPress={go("/wallet")} />
          {isExamPrep ? (
            <Tile icon="calendar-outline" label="Viewings" value={activeOrders ? `${activeOrders} active` : "None active"} onPress={go("/viewings")} />
          ) : (
            <Tile icon="bag-handle-outline" label="Orders" value={activeOrders ? `${activeOrders} active` : "None active"} onPress={go("/orders")} />
          )}
          <Tile icon="notifications-outline" label="Alerts" value={unread ? `${unread} new` : "All read"} onPress={go("/notifications")} />
        </View>

        {!premium.loading && !premium.active && !premiumDismissed ? (
          <Pressable onPress={go("/premium")} style={[styles.premium, { backgroundColor: colors.accentSoft }]}>
            <View style={[styles.premiumIcon, { backgroundColor: colors.inverseBg }]}>
              <Ionicons name="diamond" size={18} color={colors.inverseFg} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText weight="700">Go Premium</AppText>
              <AppText muted size={12}>
                {isExamPrep ? "AI tutor and past questions" : "More AI tutor, lower fees"} · {formatNaira(premium.price)}/month
              </AppText>
            </View>
            <Pressable onPress={() => setPremiumDismissed(true)} hitSlop={10} accessibilityLabel="Hide">
              <Ionicons name="close" size={18} color={colors.muted} />
            </Pressable>
          </Pressable>
        ) : null}

        <ProfileExtras />

        <MenuGroup title="Account">
          <ListRow icon="person-outline" title="Edit profile" onPress={go("/profile-edit")} />
          <ListRow icon="sparkles-outline" title="My celebrations" onPress={go("/celebrations")} />
          {isExamPrep ? (
            <>
              <ListRow
                icon="flag-outline"
                title="Exam goals"
                value={goals.subjects.length ? `${goals.subjects.length} subjects` : "Set up"}
                valueTone={goals.subjects.length ? "neutral" : "warn"}
                onPress={go("/exam-goals")}
              />
              <ListRow
                icon="school-outline"
                title="Got admitted?"
                subtitle="Switch to school account"
                onPress={go("/onboarding?mode=admitted")}
              />
            </>
          ) : (
            <ListRow
              icon="shield-checkmark-outline"
              title="Student ID"
              value={bits.verified ? "Verified" : bits.pendingVerification ? "Pending" : "Verify"}
              valueTone={bits.verified ? "success" : bits.pendingVerification ? "warn" : "neutral"}
              onPress={go("/verify")}
            />
          )}
          {!isExamPrep && hasRoles ? (
            <ListRow
              icon="ribbon-outline"
              title="My roles"
              value={roleInvites ? `${roleInvites} new` : undefined}
              valueTone="warn"
              onPress={go("/roles")}
            />
          ) : null}
          <ListRow
            icon="diamond-outline"
            title="Premium"
            value={premium.active ? "Active" : undefined}
            valueTone="success"
            onPress={go("/premium")}
          />
        </MenuGroup>

        <MenuGroup title="Activity">
          <ListRow icon="receipt-outline" title="Transaction history" onPress={go("/transactions")} />
          <ListRow icon="card-outline" title="Payments" onPress={go("/payments")} />
          <ListRow icon="paper-plane-outline" title="Send money" onPress={go("/transfer")} />
          {!isExamPrep ? <ListRow icon="bag-handle-outline" title="Purchases" onPress={go("/market-orders")} /> : null}
          {!isExamPrep ? <ListRow icon="pricetag-outline" title="My listings" onPress={go("/my-listings")} /> : null}
          {!isExamPrep ? <ListRow icon="star-outline" title="Rate & review" onPress={go("/review")} /> : null}
        </MenuGroup>

        <MenuGroup title="More">
          <ListRow icon="sparkles-outline" title="AI tutor" onPress={go("/inbox/ai-profile")} />
          <ListRow icon="headset-outline" title="Help & support" onPress={go("/support")} />
        </MenuGroup>

        <Pressable
          onPress={onSignOut}
          style={({ pressed }) => [styles.signOut, { backgroundColor: colors.surface, opacity: pressed ? 0.8 : 1 }]}
        >
          <Ionicons name="log-out-outline" size={18} color={colors.danger} />
          <AppText weight="700" style={{ color: colors.danger }}>
            Sign out
          </AppText>
        </Pressable>
      </ScrollView>
    </Screen>
  );
}

function MenuGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <AppText muted size={12} weight="700" style={{ marginLeft: 4 }}>
        {title.toUpperCase()}
      </AppText>
      <Group>{children}</Group>
    </View>
  );
}

function Tile({
  icon,
  label,
  value,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  onPress: () => void;
}) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.tile, { backgroundColor: colors.surface, opacity: pressed ? 0.85 : 1 }]}
    >
      <Ionicons name={icon} size={20} color={colors.fg} />
      <AppText size={12} muted weight="600" style={{ marginTop: 8 }}>
        {label}
      </AppText>
      <AppText size={14} weight="700" numberOfLines={1}>
        {value}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", paddingTop: 4 },
  iconBtn: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  card: { borderRadius: radii.xl, padding: 18, flexDirection: "row", alignItems: "center", gap: 16 },
  editDot: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  pill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.pill,
    marginTop: 4,
  },
  tiles: { flexDirection: "row", gap: 10 },
  tile: { flex: 1, borderRadius: radii.md, padding: 14 },
  premium: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: radii.lg, padding: 14 },
  premiumIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  signOut: {
    flexDirection: "row",
    gap: 8,
    height: 52,
    borderRadius: radii.lg,
    alignItems: "center",
    justifyContent: "center",
  },
});
