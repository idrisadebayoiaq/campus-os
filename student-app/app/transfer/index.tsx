import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { ChipRow, Notice, PageShell, Section } from "@/src/components/page";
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
      subtitle="To another student's OS Wallet"
      loading={loading}
      footer={<Button title="Confirm" onPress={next} disabled={tried && !!problem} />}
    >
      <View style={[styles.balance, { backgroundColor: colors.surface }]}>
        <Ionicons name="wallet-outline" size={20} color={colors.fg} />
        <AppText size={14} style={{ flex: 1 }}>
          Wallet balance
        </AppText>
        <AppText weight="700">{maskNaira(balance, hidden)}</AppText>
      </View>

      <Section title="Beneficiary">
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
        <Input
          value={account}
          onChangeText={(t) => setAccount(t.replace(/\D/g, "").slice(0, 10))}
          keyboardType="number-pad"
          maxLength={10}
          placeholder="Account number (10 digits)"
        />
        {recent.length ? (
          <View style={{ gap: 6 }}>
            <AppText size={12} muted weight="600">
              Recent
            </AppText>
            {recent.map((r) => (
              <Pressable
                key={r.account_number}
                onPress={() => setAccount(r.account_number)}
                style={[styles.recent, { backgroundColor: digits === r.account_number ? colors.accentSoft : colors.surface }]}
              >
                <View style={[styles.avatar, { backgroundColor: colors.accentSoft }]}>
                  <AppText weight="700">{r.account_name.slice(0, 1)}</AppText>
                </View>
                <View style={{ flex: 1 }}>
                  <AppText weight="600" numberOfLines={1}>
                    {titleName(r.account_name)}
                  </AppText>
                  <AppText size={12} muted>
                    {formatAccount(r.account_number)}
                  </AppText>
                </View>
                {digits === r.account_number ? <Ionicons name="checkmark-circle" size={20} color={colors.fg} /> : null}
              </Pressable>
            ))}
          </View>
        ) : null}
      </Section>

      <Section title="Amount">
        <Input value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="₦0.00" />
        <ChipRow options={PRESETS.map((p) => ({ value: String(p), label: formatNaira(p) }))} value={amount} onChange={setAmount} />
        <Input value={note} onChangeText={setNote} maxLength={120} placeholder="Note (optional), e.g. Lunch money" />
        {value > 0 && value <= balance ? (
          <AppText size={13} muted>
            You'll have {maskNaira(balance - value, hidden)} left after this transfer.
          </AppText>
        ) : null}
      </Section>

      {tried && problem ? <Notice tone="danger">{problem}</Notice> : null}
      {me ? (
        <AppText size={12} muted>
          Free · arrives instantly · limit {formatNaira(me.max)} per transfer and {formatNaira(me.daily_max)} a day. OS Wallet money can't be sent to other banks.
        </AppText>
      ) : null}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  balance: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: radii.md, padding: 14 },
  bank: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1.5, borderRadius: radii.sm, paddingHorizontal: 14, height: 60 },
  bankIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  recent: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: radii.md, padding: 12 },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
});
