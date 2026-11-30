import { schoolOnly } from "@/src/components/school-only";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Image, Modal, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Empty, PageShell, Pill, Segmented, type Tone } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira } from "@/src/lib/campus";
import { notify, toast } from "@/src/lib/feedback";
import { callPaystack } from "@/src/lib/payments";
import { PAY_RETURN_URL, usePaySheet } from "@/src/lib/pay-sheet";
import { recall, remember } from "@/src/lib/screen-cache";
import { liveChannel, supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Biz = { display_name: string; logo_url: string | null };
type Order = {
  id: string;
  status: string;
  total: number;
  created_at: string;
  prep_minutes: number | null;
  decline_reason: string | null;
  accepted_at: string | null;
  business_id: string;
  fulfilment: string;
  delivery_address: string | null;
  discount: number;
  payment_method: string;
  payment_status: string;
  receipt_no: string | null;
  issue_reported_at: string | null;
  business_profiles: Biz | Biz[] | null;
  food_order_items: { name: string; quantity: number; options: { name: string }[] | null }[] | null;
  refunds: { status: string }[] | null;
};

type Snapshot = { orders: Order[]; codes: Record<string, string>; reviewedIds: string[] };

const LIVE = new Set(["placed", "accepted", "preparing", "ready"]);
const STEPS = [
  { key: "placed", label: "Sent", icon: "paper-plane" },
  { key: "accepted", label: "Accepted", icon: "checkmark" },
  { key: "preparing", label: "Cooking", icon: "flame" },
  { key: "ready", label: "Ready", icon: "bag-check" },
] as const;

const ISSUE_REASONS = [
  { value: "Order not arrived", label: "Order not arrived" },
  { value: "Missing item", label: "Missing item" },
  { value: "Wrong item", label: "Wrong item" },
  { value: "Quality issue", label: "Food quality issue" },
  { value: "Other", label: "Other" },
];

const REFUND_REASONS = [
  { value: "Missing item", label: "Missing item" },
  { value: "Wrong order delivered", label: "Wrong order delivered" },
  { value: "Never arrived", label: "Order never arrived" },
  { value: "Quality issue", label: "Food quality issue" },
  { value: "Other", label: "Other" },
];

function biz(o: Order): Biz {
  const b = Array.isArray(o.business_profiles) ? o.business_profiles[0] : o.business_profiles;
  return b ?? { display_name: "Kitchen", logo_url: null };
}

function status(o: Order): { label: string; tone: Tone } {
  switch (o.status) {
    case "placed":
      return { label: "Waiting", tone: "warn" };
    case "accepted":
      return { label: "Accepted", tone: "warn" };
    case "preparing":
      return { label: "Cooking", tone: "warn" };
    case "ready":
      return { label: o.fulfilment === "delivery" ? "On its way" : "Ready", tone: "success" };
    case "collected":
    case "completed":
      return { label: o.fulfilment === "delivery" ? "Delivered" : "Picked up", tone: "success" };
    case "declined":
      return { label: "Declined", tone: "danger" };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral" };
    case "payment_failed":
      return { label: "Payment failed", tone: "danger" };
    case "expired":
      return { label: "Expired", tone: "neutral" };
    default:
      return { label: o.status, tone: "neutral" };
  }
}

function payment(o: Order) {
  switch (o.payment_status) {
    case "paid":
      return o.payment_method === "wallet" ? "Wallet" : "Card";
    case "pending":
      return "Awaiting payment";
    case "refund_requested":
      return "Refund requested";
    case "refunded":
      return "Refunded";
    case "failed":
      return "Payment failed";
    default:
      return o.payment_method === "cash" ? "Cash" : "Unpaid";
  }
}

function minutesLeft(o: Order) {
  if (!o.accepted_at || !o.prep_minutes) return null;
  return Math.ceil((new Date(o.accepted_at).getTime() + o.prep_minutes * 60000 - Date.now()) / 60000);
}

export default schoolOnly(OrdersScreen);

function OrdersScreen() {
  const { user } = useAuth();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const snapKey = user ? `orders:${user.id}` : null;
  const snap = recall<Snapshot>(snapKey);
  const [orders, setOrders] = useState<Order[]>(snap?.orders ?? []);
  const [codes, setCodes] = useState<Record<string, string>>(snap?.codes ?? {});
  const [reviewedIds, setReviewedIds] = useState<string[]>(snap?.reviewedIds ?? []);
  const [loading, setLoading] = useState(!snap);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<"active" | "past">("active");
  const [modal, setModal] = useState<{ mode: "issue" | "refund"; order: Order } | null>(null);
  const [reason, setReason] = useState("Missing item");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { payByCard } = usePaySheet();

  const load = useCallback(async () => {
    if (!user) return;
    const [{ data }, { data: rev }] = await Promise.all([
      supabase
        .from("food_orders")
        .select(
          "id, status, total, created_at, prep_minutes, decline_reason, accepted_at, business_id, fulfilment, delivery_address, discount, payment_method, payment_status, receipt_no, issue_reported_at, business_profiles(display_name, logo_url), food_order_items(name, quantity, options), refunds(status)",
        )
        .eq("student_id", user.id)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("business_reviews")
        .select("food_order_id")
        .eq("student_id", user.id)
        .not("food_order_id", "is", null),
    ]);
    const rows = (data as unknown as Order[]) ?? [];
    const revIds = ((rev ?? []) as { food_order_id: string }[]).map((r) => r.food_order_id);
    setOrders(rows);
    setReviewedIds(revIds);
    const liveIds = rows.filter((o) => LIVE.has(o.status)).map((o) => o.id);
    let nextCodes: Record<string, string> = {};
    if (liveIds.length) {
      const { data: c } = await supabase.from("food_order_codes").select("order_id, code").in("order_id", liveIds);
      nextCodes = Object.fromEntries(((c ?? []) as { order_id: string; code: string }[]).map((x) => [x.order_id, x.code]));
    }
    setCodes(nextCodes);
    remember<Snapshot>(snapKey, { orders: rows, codes: nextCodes, reviewedIds: revIds });
    setLoading(false);
    setRefreshing(false);
  }, [user, snapKey]);

  useEffect(() => {
    void load();
    if (!user) return;
    const channel = liveChannel(`my-orders-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "food_orders", filter: `student_id=eq.${user.id}` }, () => void load())
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load, user]);

  useEffect(() => {
    const pending = orders.filter((o) => o.payment_method === "card" && o.payment_status === "pending" && LIVE.has(o.status));
    if (!pending.length) return;
    const t = setInterval(async () => {
      for (const o of pending) await callPaystack(supabase, { action: "verify", order_id: o.id });
      void load();
    }, 8000);
    return () => clearInterval(t);
  }, [orders, load]);

  const active = useMemo(() => orders.filter((o) => LIVE.has(o.status)), [orders]);
  const past = useMemo(() => orders.filter((o) => !LIVE.has(o.status)), [orders]);
  const list = tab === "active" ? active : past;

  async function payNow(order: Order) {
    const res = await callPaystack(supabase, { action: "init-order", order_id: order.id, callback_url: PAY_RETURN_URL });
    if (res.ok && typeof res.data.authorization_url === "string" && typeof res.data.reference === "string") {
      const paid = await payByCard({
        url: res.data.authorization_url,
        reference: res.data.reference,
        title: "Pay for order",
        amount: order.total,
        successText: "Payment received.",
      });
      if (paid.status === "failed") notify("Payment failed", "Your card was not charged.", undefined, { tone: "danger" });
      else if (paid.status === "success") router.push({ pathname: "/receipt", params: { kind: "food", id: order.id, fresh: "1" } });
      void load();
      return;
    }
    notify("Couldn't start payment", res.ok ? "Try again." : res.message, undefined, { tone: "danger" });
  }

  function openModal(mode: "issue" | "refund", order: Order) {
    setReason(mode === "issue" ? ISSUE_REASONS[0].value : REFUND_REASONS[0].value);
    setNote("");
    setModal({ mode, order });
  }

  async function submitModal() {
    if (!modal || submitting) return;
    setSubmitting(true);
    const full = [reason, note.trim()].filter(Boolean).join(" — ");
    if (modal.mode === "refund") {
      const { error } = await supabase.rpc("request_refund", { p_order: modal.order.id, p_reason: full });
      setSubmitting(false);
      if (error) notify("Couldn't request refund", error.message, undefined, { tone: "danger" });
      else {
        setModal(null);
        toast.success("Refund requested");
        void load();
      }
    } else {
      const { error } = await supabase.rpc("report_food_issue", { p_order: modal.order.id, p_note: full || null });
      setSubmitting(false);
      if (error) notify("Couldn't report", error.message, undefined, { tone: "danger" });
      else {
        setModal(null);
        toast.success("Kitchen notified");
        void load();
      }
    }
  }

  async function received(order: Order) {
    const { error } = await supabase.rpc("confirm_food_received", { p_order: order.id });
    if (error) notify("Couldn't confirm", error.message, undefined, { tone: "danger" });
    else toast.success(order.fulfilment === "delivery" ? "Delivered" : "Collected");
    void load();
  }

  function cancel(order: Order) {
    notify("Cancel this order?", undefined, [
      { text: "Keep", style: "cancel" },
      {
        text: "Cancel order",
        style: "destructive",
        onPress: async () => {
          const { data, error } = await supabase.from("food_orders").update({ status: "cancelled" }).eq("id", order.id).select("id");
          if (error) notify("Couldn't cancel", error.message, undefined, { tone: "danger" });
          else if (!data?.length) notify("Couldn't cancel", "Refresh and check status.", undefined, { tone: "danger" });
          else toast.success(order.payment_status === "paid" ? "Cancelled and refunded to wallet" : "Cancelled");
          void load();
        },
      },
    ]);
  }

  return (
    <PageShell
      title="My orders"
      loading={loading}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
    >
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "active", label: active.length ? `Active (${active.length})` : "Active" },
          { value: "past", label: "Past" },
        ]}
      />

      {!list.length ? (
        <Empty
          icon="fast-food-outline"
          title={tab === "active" ? "No active orders" : "No past orders"}
          action={<Button title="Order food" compact onPress={() => router.push("/explore/food")} style={{ marginTop: 8 }} />}
        />
      ) : (
        list.map((o) => (
          <OrderCard
            key={o.id}
            order={o}
            code={codes[o.id]}
            reviewed={reviewedIds.includes(o.id)}
            onReceived={() => void received(o)}
            onReport={() => openModal("issue", o)}
            onPay={() => void payNow(o)}
            onCancel={() => cancel(o)}
            onRefund={() => openModal("refund", o)}
          />
        ))
      )}

      <Modal visible={!!modal} transparent animationType="slide" onRequestClose={() => setModal(null)}>
        <Pressable style={styles.backdrop} onPress={() => setModal(null)} />
        <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 16) }]}>
          <AppText size={18} weight="700">
            {modal?.mode === "refund" ? "Request refund" : "Report an issue"}
          </AppText>
          <Select
            label="Reason"
            value={reason}
            options={modal?.mode === "refund" ? REFUND_REASONS : ISSUE_REASONS}
            onChange={setReason}
          />
          <Input
            value={note}
            onChangeText={setNote}
            maxLength={300}
            multiline
            placeholder="Extra details (optional)"
            style={{ minHeight: 80, textAlignVertical: "top" }}
          />
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button compact variant="secondary" title="Cancel" onPress={() => setModal(null)} style={{ flex: 1 }} />
            <Button
              compact
              variant={modal?.mode === "refund" ? "danger" : "primary"}
              title={modal?.mode === "refund" ? "Submit refund" : "Send report"}
              loading={submitting}
              onPress={() => void submitModal()}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </Modal>
    </PageShell>
  );
}

function OrderCard({
  order: o,
  code,
  reviewed,
  onReceived,
  onReport,
  onPay,
  onCancel,
  onRefund,
}: {
  order: Order;
  code?: string;
  reviewed: boolean;
  onReceived: () => void;
  onReport: () => void;
  onPay: () => void;
  onCancel: () => void;
  onRefund: () => void;
}) {
  const colors = useTheme();
  const b = biz(o);
  const s = status(o);
  const live = LIVE.has(o.status);
  const idx = STEPS.findIndex((x) => x.key === o.status);
  const left = minutesLeft(o);
  const items = o.food_order_items ?? [];
  const done = o.status === "completed" || o.status === "collected";
  const refundDeclined = (o.refunds ?? []).some((r) => r.status === "rejected");
  const review = () =>
    router.push({ pathname: "/review", params: { kind: "order", ref: o.id, business: o.business_id, name: b.display_name } });

  return (
    <View style={[styles.card, { backgroundColor: colors.surface }]}>
      <View style={styles.head}>
        {b.logo_url ? (
          <Image source={{ uri: b.logo_url }} style={styles.logo} />
        ) : (
          <View style={[styles.logo, { backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }]}>
            <Ionicons name="restaurant" size={20} color={colors.fg} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <AppText weight="700" size={16} numberOfLines={1}>
            {b.display_name}
          </AppText>
          <AppText muted size={12}>
            {o.receipt_no ?? `#${o.id.slice(0, 6).toUpperCase()}`} ·{" "}
            {new Date(o.created_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
          </AppText>
        </View>
        <Pill label={s.label} tone={s.tone} />
      </View>

      {live ? (
        <View style={{ gap: 8 }}>
          <View style={styles.steps}>
            {STEPS.map((step, i) => {
              const reached = i <= idx;
              return (
                <View key={step.key} style={styles.step}>
                  {i > 0 ? <View style={[styles.line, { backgroundColor: i <= idx ? colors.success : colors.border }]} /> : null}
                  <View style={[styles.dot, { backgroundColor: reached ? colors.success : colors.bg, borderColor: reached ? colors.success : colors.border }]}>
                    <Ionicons name={step.icon} size={13} color={reached ? "#fff" : colors.muted} />
                  </View>
                  <AppText size={10} weight={i === idx ? "700" : "500"} muted={!reached}>
                    {step.key === "ready" && o.fulfilment === "delivery" ? "On its way" : step.label}
                  </AppText>
                </View>
              );
            })}
          </View>
          {(o.status === "accepted" || o.status === "preparing") && left != null ? (
            <AppText size={13} weight="600" style={{ textAlign: "center" }}>
              {left > 0 ? `~${left} min left` : "Almost ready"}
            </AppText>
          ) : null}
        </View>
      ) : null}

      <View style={[styles.items, { borderColor: colors.border }]}>
        {items.slice(0, 4).map((i, n) => (
          <View key={n} style={styles.itemRow}>
            <AppText weight="700" size={13} style={{ width: 28 }}>
              {i.quantity}×
            </AppText>
            <AppText size={13} style={{ flex: 1 }} numberOfLines={1}>
              {i.name}
              {i.options?.length ? <AppText muted size={12}>{`  ${i.options.map((x) => x.name).join(", ")}`}</AppText> : null}
            </AppText>
          </View>
        ))}
        {items.length > 4 ? (
          <AppText muted size={12}>
            +{items.length - 4} more
          </AppText>
        ) : null}
      </View>

      {o.status === "declined" && o.decline_reason ? (
        <AppText size={13} style={{ color: colors.danger }}>
          {o.decline_reason}
        </AppText>
      ) : null}

      <View style={styles.foot}>
        <View style={{ flex: 1 }}>
          <AppText muted size={12}>
            {o.fulfilment === "delivery" ? "Delivery" : "Pickup"} · {payment(o)}
            {Number(o.discount) > 0 ? ` · −${formatNaira(Number(o.discount))}` : ""}
          </AppText>
        </View>
        <AppText weight="700" size={17}>
          {formatNaira(o.total)}
        </AppText>
      </View>

      {live && code && o.status !== "placed" ? (
        <View style={[styles.codeRow, { backgroundColor: colors.accentSoft }]}>
          <View style={{ flex: 1 }}>
            <AppText size={12} weight="700">
              {o.fulfilment === "delivery" ? "DELIVERY CODE" : "PICKUP CODE"}
            </AppText>
            <AppText muted size={12}>
              Share at handover
            </AppText>
          </View>
          <AppText weight="700" size={26} style={{ letterSpacing: 6 }}>
            {code}
          </AppText>
        </View>
      ) : null}
      {o.payment_method === "card" && o.payment_status === "pending" && live ? <Button title="Pay now" compact onPress={onPay} /> : null}
      {o.status === "ready" ? (
        <View style={styles.actions}>
          <Button title={o.fulfilment === "delivery" ? "Received" : "Collected"} compact onPress={onReceived} style={{ flex: 1 }} />
          {o.issue_reported_at ? null : <Button title="Report" compact variant="secondary" onPress={onReport} style={{ flex: 1 }} />}
        </View>
      ) : null}
      {o.status === "ready" && o.issue_reported_at ? (
        <AppText muted size={12} style={{ textAlign: "center" }}>
          Issue reported.
        </AppText>
      ) : null}
      {o.payment_status !== "pending" ? (
        <Button
          title="Receipt"
          compact
          variant="secondary"
          onPress={() => router.push({ pathname: "/receipt", params: { kind: "food", id: o.id } })}
        />
      ) : null}
      {o.status === "placed" ? <Button title="Cancel order" compact variant="danger" onPress={onCancel} /> : null}
      {done ? (
        <View style={styles.actions}>
          {!reviewed ? <Button title="Rate" compact variant="secondary" onPress={review} style={{ flex: 1 }} /> : null}
          {o.payment_status === "paid" && !refundDeclined ? (
            <Button title="Refund" compact variant="danger" onPress={onRefund} style={{ flex: 1 }} />
          ) : null}
        </View>
      ) : null}
      {done && refundDeclined && o.payment_status === "paid" ? (
        <AppText muted size={12} style={{ textAlign: "center" }}>
          Refund declined.
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 14 },
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  logo: { width: 46, height: 46, borderRadius: 14 },
  steps: { flexDirection: "row" },
  step: { flex: 1, alignItems: "center", gap: 6 },
  line: { position: "absolute", top: 13, right: "50%", width: "100%", height: 3, borderRadius: 2 },
  dot: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  items: { gap: 6, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  itemRow: { flexDirection: "row", alignItems: "center" },
  foot: { flexDirection: "row", alignItems: "center", gap: 10 },
  actions: { flexDirection: "row", gap: 10 },
  codeRow: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: radii.md, paddingHorizontal: 14, paddingVertical: 10 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { padding: 20, gap: 12, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
});
