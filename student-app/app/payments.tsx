import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { AppText, Button } from "@/src/components/ui";
import { Empty, Hero, Notice, PageShell, Panel, Pill, Section, type Tone } from "@/src/components/page";
import { useAuth } from "@/src/lib/auth";
import { usePayAuth } from "@/src/lib/pay-auth";
import { formatNaira } from "@/src/lib/campus";
import { recall, remember } from "@/src/lib/screen-cache";
import { liveChannel, supabase } from "@/src/lib/supabase";
import { notify, toast } from "@/src/lib/feedback";
import { streakBalance } from "@/src/lib/streak";

type Request = {
  id: string;
  kind: string;
  title: string;
  amount: number;
  due_on: string | null;
  status: string;
  created_at: string;
  inspection_id: string | null;
  business_profiles: { display_name: string } | { display_name: string }[] | null;
};

type Snapshot = { rows: Request[]; balance: number; streak?: number };

const KIND: Record<string, string> = {
  rent: "Rent",
  deposit: "Deposit",
  agent_fee: "Agent fee",
  agreement_fee: "Agreement fee",
  service_fee: "Service fee",
  other: "Payment",
};

const STATUS: Record<string, { label: string; tone: Tone }> = {
  paid: { label: "Paid", tone: "success" },
  refunded: { label: "Refunded", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  declined: { label: "Declined", tone: "neutral" },
};

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Room offers close on their due date; ordinary bills can still be paid late. */
const isExpired = (r: Request) => r.status === "pending" && !!r.inspection_id && !!r.due_on && r.due_on < localToday();

export default function PaymentRequestsScreen() {
  const { user } = useAuth();
  const { confirm } = usePayAuth();
  const cacheKey = user ? `payments:${user.id}` : null;
  const cached = recall<Snapshot>(cacheKey);
  const [rows, setRows] = useState<Request[]>(cached?.rows ?? []);
  const [balance, setBalance] = useState(cached?.balance ?? 0);
  const [streak, setStreak] = useState(cached?.streak ?? 0);
  const [loading, setLoading] = useState(!cached);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    const [r, w, s] = await Promise.all([
      supabase
        .from("payment_requests")
        .select("id, kind, title, amount, due_on, status, created_at, inspection_id, business_profiles(display_name)")
        .eq("student_id", user.id)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase.from("wallets").select("balance").eq("user_id", user.id).maybeSingle(),
      streakBalance(user.id).catch(() => 0),
    ]);
    if (r.error) {
      if (!recall(`payments:${user.id}`)) notify("Couldn't load payment requests", r.error.message, undefined, { tone: "danger" });
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const next: Snapshot = { rows: (r.data as unknown as Request[]) ?? [], balance: Number(w.data?.balance ?? 0), streak: s };
    remember(`payments:${user.id}`, next);
    setRows(next.rows);
    setBalance(next.balance);
    setStreak(s);
    setLoading(false);
    setRefreshing(false);
  }, [user]);

  useEffect(() => {
    void load();
    if (!user) return;
    const channel = liveChannel(`payments-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "payment_requests", filter: `student_id=eq.${user.id}` }, () => void load())
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load, user]);

  function pay(r: Request) {
    const amount = Number(r.amount);
    if (balance + streak < amount) {
      notify("Not enough in your wallet", `You need ${formatNaira(r.amount)} and have ${formatNaira(balance + streak)}.`, [
        { text: "Later", style: "cancel" },
        { text: "Add money", onPress: () => router.push("/wallet") },
      ]);
      return;
    }
    const fromStreak = Math.max(0, amount - balance);
    const split = fromStreak > 0 ? `\nFrom streak: ${formatNaira(fromStreak)}` : "";
    notify("Pay from wallet?", `${formatNaira(r.amount)} for ${r.title} will be taken from your wallet.\n\nBalance now: ${formatNaira(balance)}${split}\nBalance after: ${formatNaira(Math.max(0, balance - amount))}`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Pay",
        onPress: async () => {
          if (!(await confirm(`Pay ${formatNaira(r.amount)} for ${r.title}`))) return;
          setBusy(r.id);
          const { error } = await supabase.rpc("pay_payment_request", { p_request: r.id });
          setBusy(null);
          if (error) notify("Couldn't pay", error.message, undefined, { tone: "danger" });
          else router.push({ pathname: "/receipt", params: { kind: "request", id: r.id, fresh: "1" } });
          void load();
        },
      },
    ]);
  }

  function decline(r: Request) {
    notify(
      r.inspection_id ? "Not for me?" : "Decline this request?",
      r.inspection_id
        ? "The agent will be told and the room is released. You have not paid anything."
        : "The business will be told you declined. You have not paid anything.",
      [
        { text: "Go back", style: "cancel" },
        {
          text: "Decline",
          style: "destructive",
          onPress: async () => {
            setBusy(r.id);
            const { error } = await supabase.rpc("decline_payment_request", { p_request: r.id });
            setBusy(null);
            if (error) notify("Couldn't update", error.message, undefined, { tone: "danger" });
            else toast.success("Declined");
            void load();
          },
        },
      ],
    );
  }

  const pending = rows.filter((r) => r.status === "pending" && !isExpired(r));
  const done = rows.filter((r) => r.status !== "pending" || isExpired(r));
  const owed = pending.reduce((sum, r) => sum + Number(r.amount), 0);

  function card(r: Request) {
    const biz = Array.isArray(r.business_profiles) ? r.business_profiles[0] : r.business_profiles;
    const st = isExpired(r) ? { label: "Expired", tone: "neutral" as Tone } : STATUS[r.status];
    return (
      <Panel key={r.id}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText weight="700">{r.title}</AppText>
            <AppText muted size={13}>
              {biz?.display_name ?? "Provider"} · {KIND[r.kind] ?? "Payment"}
            </AppText>
            {r.due_on ? (
              <AppText muted size={12}>
                {r.inspection_id ? "Open until" : "Due"} {new Date(r.due_on).toLocaleDateString()}
              </AppText>
            ) : null}
          </View>
          <AppText weight="700" size={17}>
            {formatNaira(r.amount)}
          </AppText>
        </View>
        {r.status === "pending" && !isExpired(r) ? (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button compact title="Pay from wallet" onPress={() => pay(r)} loading={busy === r.id} style={{ flex: 1 }} />
            <Button compact variant="secondary" title="Decline" onPress={() => decline(r)} disabled={busy === r.id} style={{ flex: 1 }} />
          </View>
        ) : st ? (
          <Pill label={st.label} tone={st.tone} />
        ) : null}
      </Panel>
    );
  }

  return (
    <PageShell
      title="Payment requests"
      loading={loading}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
    >
      <Hero
        label="Waiting for you"
        value={formatNaira(owed)}
        note={`Wallet balance ${formatNaira(balance)}${pending.length ? ` · ${pending.length} to pay` : ""}`}
      />

      {!rows.length ? (
        <Empty icon="document-text-outline" title="No payment requests" />
      ) : null}

      {pending.length ? (
        <Section title="To pay">
          {owed > balance + streak ? (
            <Notice tone="warn">{`Your wallet is short by ${formatNaira(owed - balance - streak)} for everything below.`}</Notice>
          ) : null}
          {pending.map(card)}
        </Section>
      ) : null}

      {done.length ? <Section title="Earlier">{done.map(card)}</Section> : null}
    </PageShell>
  );
}
