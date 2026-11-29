import { schoolOnly } from "@/src/components/school-only";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { AppText, Button, Input } from "@/src/components/ui";
import { Group, Hero, ListRow, Notice, PageShell, Panel, Section, type Tone } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { useAuth } from "@/src/lib/auth";
import { usePayAuth } from "@/src/lib/pay-auth";
import { formatNaira } from "@/src/lib/campus";
import { callPaystack } from "@/src/lib/payments";
import { supabase } from "@/src/lib/supabase";
import { notify } from "@/src/lib/feedback";

type Account = { account_name: string; bank_name: string | null; account_number: string };
type Payout = { id: string; amount: number; status: string; failure_reason: string | null; created_at: string };
type Entry = { id: string; kind: string; amount: number; note: string | null; created_at: string };
type Bank = { name: string; code: string };

const KIND: Record<string, string> = {
  sale: "Sale",
  commission: "CampusOS commission",
  refund: "Refund",
  payout: "Withdrawal",
  payout_reversal: "Withdrawal returned",
  to_wallet: "Moved to wallet",
  adjust: "Adjustment",
};

export default schoolOnly(EarningsScreen, { redirect: "/(tabs)" });

function EarningsScreen() {
  const { user } = useAuth();
  const { confirm: confirmPay } = usePayAuth();
  const [balance, setBalance] = useState(0);
  const [pending, setPending] = useState(0);
  const [minimum, setMinimum] = useState(5000);
  const [account, setAccount] = useState<Account | null>(null);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);

  const [editing, setEditing] = useState(false);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [bank, setBank] = useState<Bank | null>(null);
  const [number, setNumber] = useState("");
  const [found, setFound] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    const [bal, acc, pay, ent, min, pend] = await Promise.all([
      supabase.rpc("my_earnings"),
      supabase.from("user_payout_accounts").select("account_name, bank_name, account_number").eq("user_id", user.id).maybeSingle(),
      supabase.from("payouts").select("id, amount, status, failure_reason, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(20),
      supabase.from("user_entries").select("id, kind, amount, note, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(40),
      supabase.rpc("setting_num", { p_key: "payout_min", p_default: 5000 }),
      supabase.rpc("my_pending_earnings"),
    ]);
    setPending(Number(pend.data ?? 0));
    setBalance(Number(bal.data ?? 0));
    setAccount((acc.data as Account | null) ?? null);
    setPayouts((pay.data as Payout[]) ?? []);
    setEntries((ent.data as Entry[]) ?? []);
    setMinimum(Number(min.data ?? 5000));
    setLoading(false);
    setRefreshing(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  async function startEditing() {
    setEditing(true);
    setFound(null);
    if (!banks.length) {
      const res = await callPaystack(supabase, { action: "banks" });
      if (res.ok) setBanks((res.data.banks as Bank[]) ?? []);
      else notify("Banks unavailable", res.message);
    }
  }

  async function check() {
    if (!bank || number.replace(/\D/g, "").length !== 10) {
      notify("Check your details", "Choose your bank and enter your 10-digit account number.");
      return;
    }
    setBusy(true);
    const res = await callPaystack(supabase, { action: "resolve-bank", bank_code: bank.code, account_number: number });
    setBusy(false);
    if (!res.ok) {
      notify("Couldn't check this account", res.message);
      return;
    }
    setFound(String(res.data.account_name));
  }

  async function confirm() {
    if (!bank) return;
    setBusy(true);
    const res = await callPaystack(supabase, { action: "verify-bank", bank_code: bank.code, account_number: number });
    setBusy(false);
    if (!res.ok) {
      notify("Couldn't save", res.message);
      return;
    }
    setEditing(false);
    setFound(null);
    setNumber("");
    void load();
  }

  function withdraw() {
    notify("Withdraw to your bank?", `${formatNaira(balance)} will be sent to ${account?.account_name} (${account?.bank_name}).`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Withdraw",
        onPress: async () => {
          if (!(await confirmPay(`Withdraw ${formatNaira(balance)} to your bank`))) return;
          setBusy(true);
          const res = await callPaystack(supabase, { action: "payout" });
          setBusy(false);
          notify(res.ok ? "Withdrawal started" : "Couldn't withdraw", res.ok ? "It usually reaches your bank within minutes." : res.message);
          void load();
        },
      },
    ]);
  }

  const open = payouts.some((p) => p.status === "requested" || p.status === "processing");
  const canWithdraw = !!account && !open && balance >= minimum;

  const payoutTone = (s: string): Tone => (s === "paid" ? "success" : s === "failed" ? "danger" : "neutral");
  const payoutLabel = (s: string) => (s === "paid" ? "Paid" : s === "failed" ? "Failed, returned" : "On its way");

  return (
    <PageShell
      title="My earnings"
      loading={loading}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
      footer={
        <>
          <Button
            title={open ? "Withdrawal on its way" : `Withdraw ${formatNaira(balance)}`}
            onPress={withdraw}
            disabled={!canWithdraw}
            loading={busy && !editing}
          />
          {!account || balance < minimum ? (
            <AppText size={12} muted style={{ textAlign: "center", marginTop: 8 }}>
              {!account ? "Add a bank account to withdraw." : `Minimum withdrawal ${formatNaira(minimum)}.`}
            </AppText>
          ) : null}
          {balance > 0 ? (
            <Button variant="secondary" title="Move to wallet instead" onPress={() => router.push("/payout")} style={{ marginTop: 8 }} />
          ) : null}
        </>
      }
    >
      <Hero
        label="Available"
        value={formatNaira(balance)}
        note={pending > 0 ? `${formatNaira(pending)} pending handover` : undefined}
      />

      <Section title="Bank account">
        {account && !editing ? (
          <Group>
            <ListRow
              icon="business-outline"
              title={account.account_name}
              subtitle={`${account.bank_name ?? "Bank"} · ••••${account.account_number.slice(-4)}`}
              onPress={() => void startEditing()}
              right={
                <AppText size={13} weight="700">
                  Change
                </AppText>
              }
              chevron={false}
            />
          </Group>
        ) : null}
        {!account && !editing ? <Button title="Add bank account" onPress={() => void startEditing()} /> : null}
        {editing ? (
          <Panel>
            <Select
              label="Bank"
              searchable
              value={bank?.code ?? null}
              options={banks.map((b) => ({ value: b.code, label: b.name }))}
              placeholder={banks.length ? "Select bank" : "Loading banks…"}
              disabled={!banks.length}
              onChange={(code) => {
                setBank(banks.find((b) => b.code === code) ?? null);
                setFound(null);
              }}
            />
            <Input
              value={number}
              onChangeText={(t) => {
                setNumber(t);
                setFound(null);
              }}
              keyboardType="number-pad"
              maxLength={10}
              placeholder="10-digit account number"
            />
            {found ? (
              <>
                <Notice tone="success" icon="person-circle-outline">
                  {`This account belongs to ${found}. Is it yours?`}
                </Notice>
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Button compact title="Yes, save it" onPress={() => void confirm()} loading={busy} style={{ flex: 1 }} />
                  <Button compact variant="secondary" title="No" onPress={() => setFound(null)} style={{ flex: 1 }} />
                </View>
              </>
            ) : (
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button compact title="Check account" onPress={() => void check()} loading={busy} style={{ flex: 1 }} />
                <Button compact variant="secondary" title="Cancel" onPress={() => setEditing(false)} style={{ flex: 1 }} />
              </View>
            )}
          </Panel>
        ) : null}
      </Section>

      {payouts.length ? (
        <Section title="Withdrawals">
          <Group>
            {payouts.map((p) => (
              <ListRow
                key={p.id}
                title={formatNaira(p.amount)}
                subtitle={new Date(p.created_at).toLocaleDateString()}
                value={payoutLabel(p.status)}
                valueTone={payoutTone(p.status)}
              />
            ))}
          </Group>
        </Section>
      ) : null}

      {entries.length ? (
        <Section title="History">
          <Group>
            {entries.map((e) => (
              <ListRow
                key={e.id}
                title={KIND[e.kind] ?? "Earnings"}
                subtitle={`${e.note ? `${e.note} · ` : ""}${new Date(e.created_at).toLocaleDateString()}`}
                value={`${Number(e.amount) > 0 ? "+" : "-"}${formatNaira(Math.abs(Number(e.amount)))}`}
                valueTone={Number(e.amount) > 0 ? "success" : "neutral"}
                onPress={() => router.push({ pathname: "/receipt", params: { kind: "tx", id: `u_${e.id}` } })}
              />
            ))}
          </Group>
        </Section>
      ) : null}
    </PageShell>
  );
}
