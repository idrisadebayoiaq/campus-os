import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { KeyValue, Notice, PageShell, Panel } from "@/src/components/page";
import { SuccessBurst } from "@/src/components/receipt";
import { AppText, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira } from "@/src/lib/campus";
import { usePayAuth } from "@/src/lib/pay-auth";
import { supabase } from "@/src/lib/supabase";
import { formatAccount, OS_BANK, titleName, walletBalance } from "@/src/lib/wallet";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Lookup = { account_number: string; account_name: string; bank_name: string };
type Result = { ok: true; entryId: string; balanceAfter: number } | { ok: false; message: string };

const newRef = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export default function TransferConfirmScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const { confirm } = usePayAuth();
  const params = useLocalSearchParams<{ account: string; amount: string; note?: string }>();
  const amount = Number(params.amount ?? 0);
  const note = (params.note ?? "").trim();
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [balance, setBalance] = useState(0);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [burst, setBurst] = useState(false);
  const clientRef = useRef(newRef());

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const [res, bal] = await Promise.all([supabase.rpc("wallet_lookup_account", { p_account: params.account }), walletBalance(user.id)]);
      setBalance(bal);
      if (res.error) setLookupError(res.error.message);
      else setLookup(res.data as Lookup);
    })();
  }, [user, params.account]);

  function edit() {
    router.back();
  }

  async function send() {
    if (!lookup || sending) return;
    if (!(await confirm(`Send ${formatNaira(amount)} to ${titleName(lookup.account_name)}`))) return;
    setSending(true);
    const { data, error } = await supabase.rpc("wallet_transfer", {
      p_account: lookup.account_number,
      p_amount: amount,
      p_note: note || null,
      p_client_ref: clientRef.current,
    });
    setSending(false);
    if (error) {
      setResult({ ok: false, message: error.message });
      // A failed attempt didn't move money, so a retry gets a fresh reference.
      clientRef.current = newRef();
    } else {
      const d = data as { entry_id: string; balance_after: number };
      setResult({ ok: true, entryId: d.entry_id, balanceAfter: Number(d.balance_after) });
    }
    setBurst(true);
  }

  function afterBurst() {
    setBurst(false);
    if (result?.ok) router.replace({ pathname: "/receipt", params: { kind: "tx", id: `w_${result.entryId}` } });
  }

  const after = balance - amount;
  const failed = result && !result.ok ? result : null;

  return (
    <View style={{ flex: 1 }}>
      <PageShell
        title="Confirm transfer"
        subtitle="Check the name before you send"
        footer={
          lookup && !failed ? (
            <View style={styles.row}>
              <Button variant="secondary" title="Edit" onPress={edit} style={{ flex: 1 }} disabled={sending} />
              <Button title="Confirm and send" onPress={() => void send()} loading={sending} disabled={after < 0} style={{ flex: 2 }} />
            </View>
          ) : failed ? (
            <View style={styles.row}>
              <Button variant="secondary" title="Edit details" onPress={edit} style={{ flex: 1 }} />
              <Button title="Try again" onPress={() => setResult(null)} style={{ flex: 1 }} />
            </View>
          ) : lookupError ? (
            <Button title="Edit details" onPress={edit} />
          ) : undefined
        }
      >
        {!lookup && !lookupError ? (
          <View style={[styles.loading, { backgroundColor: colors.surface }]}>
            <ActivityIndicator color={colors.fg} />
            <AppText muted>Checking the account…</AppText>
          </View>
        ) : null}

        {lookupError ? (
          <View style={[styles.who, { backgroundColor: colors.surface }]}>
            <View style={[styles.avatar, { backgroundColor: colors.danger }]}>
              <Ionicons name="alert" size={28} color="#fff" />
            </View>
            <AppText weight="700" size={17} style={{ textAlign: "center" }}>
              We couldn't find this account
            </AppText>
            <AppText muted style={{ textAlign: "center" }}>
              {lookupError}
            </AppText>
            <AppText size={13} muted>
              {OS_BANK} · {formatAccount(params.account)}
            </AppText>
          </View>
        ) : null}

        {lookup ? (
          <>
            <View style={[styles.who, { backgroundColor: colors.heroBg }]}>
              <View style={[styles.avatar, { backgroundColor: colors.accent }]}>
                <AppText size={24} weight="700" style={{ color: colors.onAccent }}>
                  {lookup.account_name.slice(0, 1)}
                </AppText>
              </View>
              <AppText size={13} style={{ color: colors.heroMuted }}>
                You're sending
              </AppText>
              <AppText size={34} weight="700" style={{ color: colors.heroFg, lineHeight: 42 }}>
                {formatNaira(amount)}
              </AppText>
              <AppText size={13} style={{ color: colors.heroMuted }}>
                to
              </AppText>
              <AppText size={18} weight="700" style={{ color: colors.heroFg, textAlign: "center" }}>
                {lookup.account_name}
              </AppText>
              <AppText size={13} style={{ color: colors.heroMuted }}>
                {lookup.bank_name} · {formatAccount(lookup.account_number)}
              </AppText>
            </View>

            <Panel>
              <KeyValue label="Account name" value={titleName(lookup.account_name)} />
              <KeyValue label="Account number" value={lookup.account_number} />
              <KeyValue label="Bank" value={lookup.bank_name} />
              {note ? <KeyValue label="Note" value={note} /> : null}
              <KeyValue label="Amount" value={formatNaira(amount)} />
              <KeyValue label="Fee" value={formatNaira(0)} />
              <KeyValue label="Total" value={formatNaira(amount)} strong />
            </Panel>
            <Panel>
              <KeyValue label="Wallet balance now" value={formatNaira(balance)} />
              <KeyValue label="Balance after transfer" value={after >= 0 ? formatNaira(after) : "Not enough money"} strong />
            </Panel>

            {failed ? (
              <Notice tone="danger">{failed.message}</Notice>
            ) : (
              <Notice icon="alert-circle-outline">
                Make sure the name is right. If it isn't, tap Edit and check the account number. Transfers arrive instantly and can't be reversed.
              </Notice>
            )}
          </>
        ) : null}
      </PageShell>

      {sending ? (
        <View style={[StyleSheet.absoluteFill, styles.overlay, { backgroundColor: colors.bg }]}>
          <ActivityIndicator size="large" color={colors.fg} />
          <AppText weight="700" size={18}>
            Sending {formatNaira(amount)}…
          </AppText>
          <AppText muted>Please don't close the app.</AppText>
        </View>
      ) : null}

      {burst && result ? (
        <SuccessBurst
          failed={!result.ok}
          title={result.ok ? "Transfer successful" : "Transfer failed"}
          amount={amount}
          subtitle={
            result.ok
              ? `Sent to ${lookup ? titleName(lookup.account_name) : "the receiver"}. Balance ${formatNaira(result.balanceAfter)}.`
              : "No money left your wallet."
          }
          onDone={afterBurst}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 10 },
  loading: { borderRadius: radii.xl, padding: 32, alignItems: "center", gap: 12 },
  who: { borderRadius: radii.xl, padding: 24, alignItems: "center", gap: 4 },
  avatar: { width: 60, height: 60, borderRadius: 30, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  overlay: { alignItems: "center", justifyContent: "center", gap: 12, zIndex: 9 },
});
