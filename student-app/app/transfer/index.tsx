import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Notice, PageShell, Section } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira } from "@/src/lib/campus";
import { maskNaira, usePayAuth } from "@/src/lib/pay-auth";
import { supabase } from "@/src/lib/supabase";
import { formatAccount, loadWalletAccount, OS_BANK, titleName, walletBalance, type Beneficiary, type WalletAccount } from "@/src/lib/wallet";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const PRESETS = [500, 1000, 2000, 5000];

export default function TransferScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const { hidden } = usePayAuth();
  const params = useLocalSearchParams<{ account?: string; amount?: string; note?: string }>();
  const [me, setMe] = useState<WalletAccount | null>(null);
  const [balance, setBalance] = useState(0);
  const [recent, setRecent] = useState<Beneficiary[]>([]);
  const [account, setAccount] = useState(params.account ?? "");
  const [amount, setAmount] = useState(params.amount ?? "");
  const [note, setNote] = useState(params.note ?? "");
  const [loading, setLoading] = useState(true);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const [a, b, r] = await Promise.all([loadWalletAccount(), walletBalance(user.id), supabase.rpc("wallet_recent_recipients")]);
      setMe(a);
      setBalance(b);
      setRecent(((r.data ?? []) as Beneficiary[]).map((x) => ({ account_number: x.account_number, account_name: x.account_name })));
      setLoading(false);
      if (a && !a.account_number) router.replace("/wallet-account");
    })();
  }, [user]);

  const digits = account.replace(/\D/g, "").slice(0, 10);
  const value = Math.round((Number(amount.replace(/[^0-9.]/g, "")) || 0) * 100) / 100;
  const leftToday = me ? Math.max(0, me.daily_max - me.sent_today) : 0;

  const problem = !me
    ? null
    : digits.length !== 10
      ? "Enter the 10-digit OS Wallet account number."
      : digits === me.account_number
        ? "That's your own account number."
        : value <= 0
          ? "Enter the amount to send."
          : value < me.min
            ? `The smallest transfer is ${formatNaira(me.min)}.`
            : value > me.max
              ? `The largest single transfer is ${formatNaira(me.max)}.`
              : value > leftToday
                ? `You can send ${formatNaira(leftToday)} more today.`
                : value > balance
                  ? "Not enough money in your wallet."
                  : null;

  function next() {
    setTried(true);
    if (problem) return;
    router.push({ pathname: "/transfer/confirm", params: { account: digits, amount: String(value), note: note.trim() } });
  }

  return (
    <PageShell
      title="Send money"
      loading={loading}
      footer={<Button title="Continue" onPress={next} disabled={tried && !!problem} />}
    >
      <View style={[styles.balance, { backgroundColor: colors.surface }]}>
        <Ionicons name="wallet-outline" size={20} color={colors.fg} />
        <AppText size={14} style={{ flex: 1 }}>
          Balance
        </AppText>
        <AppText weight="700">{maskNaira(balance, hidden)}</AppText>
      </View>

      <Section title="Recipient">
        <View style={[styles.bank, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder }]}>
          <View style={[styles.bankIcon, { backgroundColor: colors.heroBg }]}>
            <AppText size={12} weight="700" style={{ color: colors.heroFg }}>
              OS
            </AppText>
          </View>
          <View style={{ flex: 1 }}>
            <AppText size={11} muted>
              Bank
            </AppText>
            <AppText weight="700">{OS_BANK}</AppText>
          </View>
          <Ionicons name="lock-closed-outline" size={16} color={colors.muted} />
        </View>
        {recent.length ? (
          <Select
            label="Recent recipient"
            value={recent.some((r) => r.account_number === digits) ? digits : null}
            options={recent.map((r) => ({
              value: r.account_number,
              label: titleName(r.account_name),
              sub: formatAccount(r.account_number),
            }))}
            placeholder="Pick recent or type below"
            onChange={setAccount}
          />
        ) : null}
        <Input
          value={account}
          onChangeText={(t) => setAccount(t.replace(/\D/g, "").slice(0, 10))}
          keyboardType="number-pad"
          maxLength={10}
          placeholder="10-digit account number"
        />
      </Section>

      <Section title="Amount">
        <Select
          label="Quick amount"
          value={PRESETS.includes(value) ? String(value) : null}
          options={PRESETS.map((p) => ({ value: String(p), label: formatNaira(p) }))}
          placeholder="Select preset"
          onChange={setAmount}
        />
        <Input value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="₦0.00" />
        <Input value={note} onChangeText={setNote} maxLength={120} placeholder="Note (optional)" />
        {value > 0 && value <= balance ? (
          <AppText size={13} muted>
            After transfer: {maskNaira(balance - value, hidden)}
          </AppText>
        ) : null}
      </Section>

      {tried && problem ? <Notice tone="danger">{problem}</Notice> : null}
      {me ? (
        <AppText size={12} muted>
          Free · Instant · Limit {formatNaira(me.max)}/transfer · {formatNaira(me.daily_max)}/day
        </AppText>
      ) : null}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  balance: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: radii.md, padding: 14 },
  bank: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1.5, borderRadius: radii.sm, paddingHorizontal: 14, height: 60 },
  bankIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
});
