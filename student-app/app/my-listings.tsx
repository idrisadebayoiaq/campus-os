import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { Empty, Group, ListRow, PageShell, Pill, Section, Segmented, type Tone } from "@/src/components/page";
import { AppText, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira } from "@/src/lib/campus";
import { notify, toast } from "@/src/lib/feedback";
import { maskNaira, usePayAuth } from "@/src/lib/pay-auth";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Listing = { id: string; title: string; price: number | null; image_url: string | null; status: string; created_at: string; expires_at: string | null };
type Summary = { available: number; on_hold: number; sold: number };

const STATUS: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Live", tone: "success" },
  sold: { label: "Sold", tone: "neutral" },
  expired: { label: "Expired", tone: "warn" },
  removed: { label: "Hidden", tone: "neutral" },
};

export default function MyListingsScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const { hidden } = usePayAuth();
  const [rows, setRows] = useState<Listing[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tab, setTab] = useState<"live" | "past">("live");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    const [l, s] = await Promise.all([
      supabase
        .from("marketplace_listings")
        .select("id, title, price, image_url, status, created_at, expires_at")
        .eq("seller_user_id", user.id)
        .is("business_id", null)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase.rpc("my_seller_summary"),
    ]);
    setRows((l.data as Listing[]) ?? []);
    const d = s.data as Record<string, unknown> | null;
    setSummary(d ? { available: Number(d.available ?? 0), on_hold: Number(d.on_hold ?? 0), sold: Number(d.sold ?? 0) } : null);
    setLoading(false);
    setRefreshing(false);
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function setStatus(l: Listing, status: "active" | "removed" | "sold", done: string) {
    const patch: Record<string, unknown> = { status };
    if (status === "active") patch.expires_at = new Date(Date.now() + 60 * 86400000).toISOString();
    const { error } = await supabase.from("marketplace_listings").update(patch).eq("id", l.id);
    if (error) notify("Couldn't update", error.message, undefined, { tone: "danger" });
    else toast.success(done);
    void load();
  }

  function manage(l: Listing) {
    const live = l.status === "active";
    notify(l.title, undefined, [
      { text: "Edit", onPress: () => router.push({ pathname: "/sell", params: { id: l.id } }) },
      live
        ? { text: "Mark as sold elsewhere", onPress: () => void setStatus(l, "sold", "Marked as sold") }
        : { text: "Put it back on sale", onPress: () => void setStatus(l, "active", "Your item is live again") },
      ...(live ? [{ text: "Hide listing", style: "destructive" as const, onPress: () => void setStatus(l, "removed", "Listing hidden") }] : []),
      { text: "Close", style: "cancel" as const },
    ]);
  }

  const shown = rows.filter((r) => (tab === "live" ? r.status === "active" : r.status !== "active"));

  return (
    <PageShell
      title="My listings"
      subtitle="Sell things you no longer use"
      loading={loading}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
      footer={<Button title="Sell an item" onPress={() => router.push("/sell")} />}
    >
      {summary ? (
        <View style={[styles.earn, { backgroundColor: colors.accent }]}>
          <AppText size={12} style={{ color: colors.onAccent, opacity: 0.8 }}>
            Sales money available
          </AppText>
          <AppText size={28} weight="700" style={{ color: colors.onAccent }}>
            {maskNaira(summary.available, hidden)}
          </AppText>
          <AppText size={12} style={{ color: colors.onAccent, opacity: 0.8 }}>
            {summary.on_hold > 0 ? `${maskNaira(summary.on_hold, hidden)} waiting for handover · ` : ""}
            {summary.sold} sold
          </AppText>
          <View style={styles.earnActions}>
            <Pressable onPress={() => router.push({ pathname: "/payout", params: { to: "wallet" } })} style={[styles.earnBtn, { backgroundColor: colors.onAccent }]}>
              <Ionicons name="wallet-outline" size={16} color={colors.accent} />
              <AppText size={13} weight="700" style={{ color: colors.accent }}>
                To wallet
              </AppText>
            </Pressable>
            <Pressable onPress={() => router.push({ pathname: "/payout", params: { to: "bank" } })} style={[styles.earnBtn, { backgroundColor: "rgba(60,49,91,0.14)" }]}>
              <Ionicons name="business-outline" size={16} color={colors.onAccent} />
              <AppText size={13} weight="700" style={{ color: colors.onAccent }}>
                To my bank
              </AppText>
            </Pressable>
          </View>
        </View>
      ) : null}

      <Group>
        <ListRow icon="pricetag-outline" title="Sales and handovers" subtitle="Accept orders and enter buyers' codes" onPress={() => router.push("/market-orders")} />
      </Group>

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "live", label: `On sale (${rows.filter((r) => r.status === "active").length})` },
          { value: "past", label: "Sold & hidden" },
        ]}
      />

      {!shown.length ? (
        <Empty
          icon="pricetag-outline"
          title={tab === "live" ? "Nothing on sale yet" : "Nothing here yet"}
          body={tab === "live" ? "Old phone, textbooks, a fan you don't need? Post it and get paid into CampusOS." : undefined}
        />
      ) : (
        <Section>
          {shown.map((l) => {
            const st = STATUS[l.status] ?? { label: l.status, tone: "neutral" as Tone };
            return (
              <Pressable key={l.id} onPress={() => manage(l)} style={[styles.row, { backgroundColor: colors.surface }]}>
                {l.image_url ? (
                  <Image source={{ uri: l.image_url }} style={styles.thumb} />
                ) : (
                  <View style={[styles.thumb, { backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }]}>
                    <Ionicons name="image-outline" size={20} color={colors.fg} />
                  </View>
                )}
                <View style={{ flex: 1, gap: 4 }}>
                  <AppText weight="700" numberOfLines={1}>
                    {l.title}
                  </AppText>
                  <AppText weight="600">{l.price ? formatNaira(Number(l.price)) : "No price"}</AppText>
                  <Pill label={st.label} tone={st.tone} />
                </View>
                <Ionicons name="ellipsis-horizontal" size={18} color={colors.muted} />
              </Pressable>
            );
          })}
        </Section>
      )}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  earn: { borderRadius: 24, padding: 18, gap: 4 },
  earnActions: { flexDirection: "row", gap: 10, marginTop: 10 },
  earnBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 40, borderRadius: 999 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: radii.lg },
  thumb: { width: 64, height: 64, borderRadius: radii.md },
});
