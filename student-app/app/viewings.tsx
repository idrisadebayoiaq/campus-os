import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Empty, Notice, PageShell, Panel, Pill, type Tone } from "@/src/components/page";
import { AppText, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { usePayAuth } from "@/src/lib/pay-auth";
import { formatNaira } from "@/src/lib/campus";
import { notify, toast } from "@/src/lib/feedback";
import { recall, remember } from "@/src/lib/screen-cache";
import { streakBalance } from "@/src/lib/streak";
import { liveChannel, supabase } from "@/src/lib/supabase";

type Prop = { title: string; business_id: string | null; address_public: string | null };
type Unit = { title: string; properties: Prop | Prop[] | null };
type Viewing = {
  id: string;
  status: string;
  preferred_at: string | null;
  provider_note: string | null;
  unit_id: string;
  created_at: string;
  property_units: Unit | Unit[] | null;
};
type Offer = {
  id: string;
  inspection_id: string;
  amount: number;
  rent_period: string | null;
  status: string;
  due_on: string | null;
};

const STATUS: Record<string, { label: string; tone: Tone }> = {
  requested: { label: "Requested", tone: "warn" },
  accepted: { label: "Confirmed", tone: "success" },
  rescheduled: { label: "New time", tone: "warn" },
  declined: { label: "Declined", tone: "danger" },
  completed: { label: "Viewed", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  no_show: { label: "Missed", tone: "danger" },
};

type Snapshot = { rows: Viewing[]; offers: Offer[]; balance: number; streak?: number; reviewedIds: string[]; addresses?: Record<string, string> };

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function ViewingsScreen() {
  const { user } = useAuth();
  const { confirm } = usePayAuth();
  const cacheKey = user ? `viewings:${user.id}` : null;
  const cached = recall<Snapshot>(cacheKey);
  const [rows, setRows] = useState<Viewing[]>(cached?.rows ?? []);
  const [offers, setOffers] = useState<Offer[]>(cached?.offers ?? []);
  const [balance, setBalance] = useState(cached?.balance ?? 0);
  const [streak, setStreak] = useState(cached?.streak ?? 0);
  const [reviewedIds, setReviewedIds] = useState<string[]>(cached?.reviewedIds ?? []);
  const [addresses, setAddresses] = useState<Record<string, string>>(cached?.addresses ?? {});
  const [loading, setLoading] = useState(!cached);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    const [v, o, w, rev, addr, s] = await Promise.all([
      supabase
        .from("inspection_requests")
        .select(
          "id, status, preferred_at, provider_note, unit_id, created_at, property_units(title, properties(title, business_id, address_public))",
        )
        .eq("student_id", user.id)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("payment_requests")
        .select("id, inspection_id, amount, rent_period, status, due_on")
        .eq("student_id", user.id)
        .not("inspection_id", "is", null)
        .order("created_at", { ascending: false }),
      supabase.from("wallets").select("balance").eq("user_id", user.id).maybeSingle(),
      supabase
        .from("business_reviews")
        .select("inspection_request_id")
        .eq("student_id", user.id)
        .not("inspection_request_id", "is", null),
      supabase.rpc("my_viewing_addresses"),
      streakBalance(user.id).catch(() => 0),
    ]);
    if (v.error || o.error) {
      if (!recall(`viewings:${user.id}`)) notify("Couldn't load viewings", (v.error ?? o.error)?.message, undefined, { tone: "danger" });
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const next: Snapshot = {
      rows: (v.data as unknown as Viewing[]) ?? [],
      offers: (o.data as unknown as Offer[]) ?? [],
      balance: Number(w.data?.balance ?? 0),
      streak: s,
      reviewedIds: ((rev.data ?? []) as { inspection_request_id: string }[]).map((r) => r.inspection_request_id),
      addresses: Object.fromEntries(
        ((addr.data ?? []) as { inspection_id: string; address: string }[]).map((a) => [a.inspection_id, a.address]),
      ),
    };
    remember(`viewings:${user.id}`, next);
    setRows(next.rows);
    setAddresses(next.addresses ?? {});
    setOffers(next.offers);
    setBalance(next.balance);
    setStreak(s);
    setReviewedIds(next.reviewedIds);
    setLoading(false);
    setRefreshing(false);
  }, [user]);

  useEffect(() => {
    void load();
    if (!user) return;
    const channel = liveChannel(`viewings-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "inspection_requests", filter: `student_id=eq.${user.id}` }, () => void load())
      .on("postgres_changes", { event: "*", schema: "public", table: "payment_requests", filter: `student_id=eq.${user.id}` }, () => void load())
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load, user]);

  function cancelBooking(v: Viewing) {
    notify("Cancel viewing?", undefined, [
      { text: "Keep", style: "cancel" },
      {
        text: "Cancel",
        style: "destructive",
        onPress: async () => {
          const { error } = await supabase.from("inspection_requests").update({ status: "cancelled" }).eq("id", v.id);
          if (error) notify("Couldn't cancel", error.message, undefined, { tone: "danger" });
          else toast.success("Cancelled");
          void load();
        },
      },
    ]);
  }

  async function acceptNewTime(v: Viewing) {
    setBusy(v.id);
    const { error } = await supabase.from("inspection_requests").update({ status: "accepted" }).eq("id", v.id);
    setBusy(null);
    if (error) notify("Couldn't confirm", error.message, undefined, { tone: "danger" });
    else toast.success("Confirmed");
    void load();
  }

  function pay(o: Offer, unitTitle: string) {
    const amount = Number(o.amount);
    if (balance + streak < amount) {
      notify("Not enough in wallet", `Need ${formatNaira(o.amount)} · Balance ${formatNaira(balance + streak)}.`, [
        { text: "Later", style: "cancel" },
        { text: "Add money", onPress: () => router.push("/wallet") },
      ]);
      return;
    }
    const fromStreak = Math.max(0, amount - balance);
    notify(
      "Pay and move in?",
      `${formatNaira(o.amount)}${o.rent_period ? ` / ${o.rent_period}` : ""} for ${unitTitle}.${fromStreak > 0 ? `\nFrom streak: ${formatNaira(fromStreak)}` : ""}\nWallet after: ${formatNaira(Math.max(0, balance - amount))}`,
      [
        { text: "Not yet", style: "cancel" },
        {
          text: "Pay & move in",
          onPress: async () => {
            if (!(await confirm(`Pay ${formatNaira(o.amount)} and move in`))) return;
            setBusy(o.id);
            const { error } = await supabase.rpc("pay_payment_request", { p_request: o.id });
            setBusy(null);
            if (error) {
              notify("Couldn't pay", error.message, undefined, { tone: "danger" });
              void load();
              return;
            }
            void load();
            router.push({ pathname: "/receipt", params: { kind: "request", id: o.id, fresh: "1" } });
          },
        },
      ],
    );
  }

  function decline(o: Offer) {
    notify("Decline offer?", "The room will be released.", [
      { text: "Back", style: "cancel" },
      {
        text: "Decline",
        style: "destructive",
        onPress: async () => {
          setBusy(o.id);
          const { error } = await supabase.rpc("decline_payment_request", { p_request: o.id });
          setBusy(null);
          if (error) notify("Couldn't update", error.message, undefined, { tone: "danger" });
          else toast.success("Declined");
          void load();
        },
      },
    ]);
  }

  return (
    <PageShell
      title="My viewings"
      loading={loading}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
    >
      {!rows.length ? (
        <Empty
          icon="calendar-outline"
          title="No viewings yet"
          action={<Button compact title="Find a room" onPress={() => router.navigate("/(tabs)/housing")} style={{ marginTop: 8 }} />}
        />
      ) : null}

      {rows.map((v) => {
        const unit = Array.isArray(v.property_units) ? v.property_units[0] : v.property_units;
        const property = Array.isArray(unit?.properties) ? unit?.properties[0] : unit?.properties;
        const st = STATUS[v.status] ?? { label: v.status, tone: "neutral" as Tone };
        const offer = offers.find((o) => o.inspection_id === v.id);
        const open = v.status === "requested" || v.status === "accepted" || v.status === "rescheduled";
        const confirmed = v.status === "accepted" || v.status === "rescheduled" || v.status === "completed";
        const canReview =
          Boolean(property?.business_id) &&
          !reviewedIds.includes(v.id) &&
          (v.status === "completed" || (v.status === "accepted" && v.preferred_at != null && new Date(v.preferred_at) < new Date()));
        const title = unit?.title ?? "Room";
        const exact = confirmed ? addresses[v.id] : undefined;
        const address = exact || property?.address_public;
        return (
          <Panel key={v.id}>
            <Pressable
              onPress={() => router.push(`/housing/${v.unit_id}`)}
              style={{ flexDirection: "row", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <AppText weight="700" size={16}>
                  {title}
                </AppText>
                <AppText muted size={13}>
                  {property?.title ?? "Property"}
                  {v.preferred_at ? ` · ${when(v.preferred_at)}` : ""}
                </AppText>
                {address ? (
                  <AppText muted size={12}>
                    {exact ? `Address: ${address}` : address}
                  </AppText>
                ) : null}
              </View>
              <Pill label={st.label} tone={st.tone} />
            </Pressable>

            {v.provider_note ? (
              <AppText size={13}>
                <AppText weight="700" size={13}>
                  Agent:{" "}
                </AppText>
                {v.provider_note}
              </AppText>
            ) : null}

            {v.status === "rescheduled" ? (
              <View style={{ gap: 8 }}>
                <Notice icon="calendar-outline">
                  {v.preferred_at ? `Suggested: ${when(v.preferred_at)}` : "New time suggested."}
                </Notice>
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Button compact title="Accept time" onPress={() => void acceptNewTime(v)} loading={busy === v.id} style={{ flex: 1 }} />
                  <Button compact variant="secondary" title="Cancel" onPress={() => cancelBooking(v)} disabled={busy === v.id} style={{ flex: 1 }} />
                </View>
              </View>
            ) : open ? (
              <Button compact variant="secondary" title="Cancel viewing" onPress={() => cancelBooking(v)} />
            ) : null}

            {v.status === "completed" ? (
              !offer ? (
                <Notice icon="time-outline">Waiting for agent offer.</Notice>
              ) : offer.status === "pending" && offer.due_on && offer.due_on < localToday() ? (
                <AppText muted size={13}>
                  Offer expired.
                </AppText>
              ) : offer.status === "pending" ? (
                <View style={{ gap: 10 }}>
                  <View style={{ gap: 2 }}>
                    <AppText weight="700" size={22}>
                      {formatNaira(offer.amount)}
                      {offer.rent_period ? <AppText muted size={14}>{` / ${offer.rent_period}`}</AppText> : null}
                    </AppText>
                    {offer.due_on ? (
                      <AppText muted size={12}>
                        Expires {new Date(offer.due_on).toLocaleDateString()}
                      </AppText>
                    ) : null}
                  </View>
                  <Button title="Pay & move in" onPress={() => pay(offer, title)} loading={busy === offer.id} />
                  <Button variant="secondary" title="Decline offer" onPress={() => decline(offer)} disabled={busy === offer.id} />
                </View>
              ) : offer.status === "paid" ? (
                <View style={{ gap: 8 }}>
                  <Pill label="Moved in" tone="success" />
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    <Button compact title="My apartment" onPress={() => router.push("/apartment")} style={{ flex: 1 }} />
                    <Button
                      compact
                      variant="secondary"
                      title="Receipt"
                      onPress={() => router.push({ pathname: "/receipt", params: { kind: "request", id: offer.id } })}
                      style={{ flex: 1 }}
                    />
                  </View>
                </View>
              ) : (
                <AppText muted size={13}>
                  {offer.status === "declined" ? "Offer declined." : "Offer closed."}
                </AppText>
              )
            ) : null}

            {canReview && property?.business_id ? (
              <Button
                compact
                variant="secondary"
                title="Rate viewing"
                onPress={() =>
                  router.push({
                    pathname: "/review",
                    params: { kind: "inspection", ref: v.id, business: property.business_id!, name: title },
                  })
                }
              />
            ) : null}
          </Panel>
        );
      })}
    </PageShell>
  );
}
