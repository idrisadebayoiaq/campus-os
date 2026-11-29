import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Share, StyleSheet, Vibration, View } from "react-native";
import { KeyValue, Notice, PageShell, Panel } from "@/src/components/page";
import { AppText, Button } from "@/src/components/ui";
import { notify, toast } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { formatAccount, loadWalletAccount, OS_BANK, titleName, type WalletAccount } from "@/src/lib/wallet";
import { formatNaira } from "@/src/lib/campus";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const randomDigits = () => Array.from({ length: 10 }, (_, i) => (i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10))).join("");

export default function WalletAccountScreen() {
  const colors = useTheme();
  const [acc, setAcc] = useState<WalletAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [rolling, setRolling] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(false);
  const pop = useRef(new Animated.Value(0)).current;

  const load = useCallback(async () => {
    const a = await loadWalletAccount();
    setAcc(a);
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!rolling) return;
    const t = setInterval(() => setRolling(randomDigits()), 70);
    return () => clearInterval(t);
  }, [rolling]);

  async function generate() {
    if (busy) return;
    setBusy(true);
    setRolling(randomDigits());
    const started = Date.now();
    const { data, error } = await supabase.rpc("wallet_generate_account");
    const wait = Math.max(0, 1600 - (Date.now() - started));
    setTimeout(() => {
      setRolling(null);
      setBusy(false);
      if (error) {
        notify("Couldn't create your account number", error.message, undefined, { tone: "danger" });
        return;
      }
      const d = data as { account_number?: string } | null;
      setAcc((a) => (a ? { ...a, account_number: d?.account_number ?? a.account_number } : a));
      setFresh(true);
      Vibration.vibrate(40);
      pop.setValue(0);
      Animated.spring(pop, { toValue: 1, friction: 5, tension: 80, useNativeDriver: true }).start();
    }, wait);
  }

  async function copy() {
    if (!acc?.account_number) return;
    await Clipboard.setStringAsync(acc.account_number);
    toast.success("Account number copied");
  }

  function share() {
    if (!acc?.account_number) return;
    void Share.share({
      message: `Send me money on CampusOS\nBank: ${OS_BANK}\nAccount number: ${acc.account_number}\nName: ${titleName(acc.account_name)}`,
    });
  }

  const number = rolling ?? acc?.account_number ?? null;

  return (
    <PageShell
      title="Account number"
      subtitle="Your OS Wallet account for sending and receiving money"
      loading={loading}
      footer={
        acc?.account_number && !rolling ? (
          <View style={{ gap: 8 }}>
            <Button title="Send money" onPress={() => router.replace("/transfer")} />
            <Button variant="secondary" title="Back to wallet" onPress={() => router.back()} />
          </View>
        ) : acc?.verified ? (
          <Button title={busy ? "Generating…" : "Generate my account number"} onPress={() => void generate()} loading={busy} />
        ) : acc ? (
          <Button title="Verify my student ID" onPress={() => router.push("/verify")} />
        ) : undefined
      }
    >
      {acc && !acc.verified ? (
        <>
          <View style={[styles.hero, { backgroundColor: colors.heroBg }]}>
            <Ionicons name="shield-checkmark-outline" size={40} color={colors.heroFg} />
            <AppText size={20} weight="700" style={{ color: colors.heroFg, textAlign: "center" }}>
              For verified students
            </AppText>
            <AppText size={14} style={{ color: colors.heroMuted, textAlign: "center" }}>
              Account numbers keep transfers safe. Verify your student ID, then come back to generate yours.
            </AppText>
          </View>
          <Notice>Verification usually takes a short while. We'll notify you once it's approved.</Notice>
        </>
      ) : null}

      {acc?.verified ? (
        <Animated.View
          style={[
            styles.card,
            { backgroundColor: colors.heroBg },
            fresh ? { transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] } : null,
          ]}
        >
          <View style={[styles.circle, { backgroundColor: "rgba(171,159,242,0.28)" }]} />
          <AppText size={11} weight="700" style={{ color: colors.heroMuted, letterSpacing: 1 }}>
            {OS_BANK.toUpperCase()}
          </AppText>
          {number ? (
            <AppText size={30} weight="700" style={{ color: colors.heroFg, letterSpacing: 3, opacity: rolling ? 0.7 : 1 }}>
              {formatAccount(number)}
            </AppText>
          ) : (
            <AppText size={30} weight="700" style={{ color: colors.heroMuted, letterSpacing: 3 }}>
              ••• ••• ••••
            </AppText>
          )}
          <AppText size={14} weight="700" style={{ color: colors.heroFg }}>
            {acc.account_name}
          </AppText>
          {rolling ? (
            <AppText size={12} style={{ color: colors.heroMuted }}>
              Creating your account number…
            </AppText>
          ) : fresh ? (
            <View style={styles.ready}>
              <Ionicons name="checkmark-circle" size={16} color={colors.success} />
              <AppText size={12} weight="700" style={{ color: colors.heroFg }}>
                Your account number is ready
              </AppText>
            </View>
          ) : null}
        </Animated.View>
      ) : null}

      {acc?.verified && acc.account_number && !rolling ? (
        <>
          <View style={styles.row}>
            <Button compact variant="secondary" title="Copy number" onPress={() => void copy()} style={{ flex: 1 }} />
            <Button compact variant="secondary" title="Share details" onPress={share} style={{ flex: 1 }} />
          </View>
          <Panel>
            <KeyValue label="Bank" value={OS_BANK} />
            <KeyValue label="Account name" value={titleName(acc.account_name)} />
            <KeyValue label="Account number" value={acc.account_number} />
            <KeyValue label="Single transfer limit" value={formatNaira(acc.max)} />
            <KeyValue label="Daily limit" value={`${formatNaira(acc.daily_max)} (${formatNaira(Math.max(0, acc.daily_max - acc.sent_today))} left today)`} />
          </Panel>
          <AppText size={12} muted>
            Anyone on CampusOS can send money to this number. Money arrives instantly and can be spent on anything in the app. OS Wallet money can't be sent to other banks.
          </AppText>
        </>
      ) : null}

      {acc?.verified && !acc.account_number && !rolling ? (
        <Panel>
          {[
            ["paper-plane-outline", "Send money to any verified student instantly"],
            ["download-outline", "Receive money from friends, classmates and family on CampusOS"],
            ["lock-closed-outline", "Every transfer needs your 4-digit transfer PIN or fingerprint"],
          ].map(([icon, text]) => (
            <View key={text} style={styles.point}>
              <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={18} color={colors.fg} />
              <AppText size={14} style={{ flex: 1 }}>
                {text}
              </AppText>
            </View>
          ))}
        </Panel>
      ) : null}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radii.xl, padding: 24, gap: 10, alignItems: "center" },
  card: { borderRadius: 24, padding: 22, gap: 8, overflow: "hidden", minHeight: 180, justifyContent: "center" },
  circle: { position: "absolute", width: 220, height: 220, borderRadius: 110, right: -70, top: -90 },
  ready: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  row: { flexDirection: "row", gap: 10 },
  point: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 4 },
});
