import { Switch } from "react-native";
import { Group, ListRow, Notice, PageShell, Section } from "@/src/components/page";
import { toast } from "@/src/lib/feedback";
import { usePayAuth } from "@/src/lib/pay-auth";
import { useTheme } from "@/src/theme/ThemeProvider";

/** Wallet passcode, transfer PIN, fingerprint and the hide-balance switch. */
export default function PaymentSecurityScreen() {
  const colors = useTheme();
  const {
    ready,
    hasPin,
    hasTransferPin,
    biometric,
    bioAvailable,
    hidden,
    setHidden,
    openSetup,
    changePin,
    setupTransferPin,
    changeTransferPin,
    setBiometric,
  } = usePayAuth();

  async function passcode() {
    if (!hasPin) {
      if (await openSetup()) toast.success("Wallet passcode and transfer PIN set");
    } else if (await changePin()) toast.success("Wallet passcode changed");
  }

  async function transferPin() {
    if (!hasPin) return passcode();
    if (!hasTransferPin) {
      if (await setupTransferPin()) toast.success("Transfer PIN set");
    } else if (await changeTransferPin()) toast.success("Transfer PIN changed");
  }

  async function flipBio(on: boolean) {
    const ok = await setBiometric(on);
    if (ok) toast.success(on ? "Fingerprint is on" : "Fingerprint is off");
  }

  return (
    <PageShell title="Payment security" subtitle="Protect your wallet and every payment" loading={!ready}>
      {!hasPin || !hasTransferPin ? (
        <Notice tone="warn" icon="lock-open-outline">
          {!hasPin
            ? "Set a wallet passcode and a transfer PIN to open your wallet and pay for things. It takes a few seconds."
            : "Set a 4-digit transfer PIN to approve payments and transfers."}
        </Notice>
      ) : null}

      <Section title="Unlock">
        <Group>
          <ListRow
            icon="keypad-outline"
            title="Wallet passcode"
            subtitle={hasPin ? "6 digits, asked when you open the wallet" : "Not set yet"}
            value={hasPin ? "Change" : "Set up"}
            onPress={() => void passcode()}
          />
          <ListRow
            icon="swap-horizontal-outline"
            title="Transfer PIN"
            subtitle={hasTransferPin ? "4 digits, asked for every transfer and payment" : "Not set yet"}
            value={hasTransferPin ? "Change" : "Set up"}
            onPress={() => void transferPin()}
          />
          <ListRow
            icon="finger-print-outline"
            title="Fingerprint"
            subtitle={
              !bioAvailable
                ? "Add a fingerprint in your phone's settings first"
                : "Use your fingerprint instead of typing the passcode or PIN"
            }
            chevron={false}
            right={
              <Switch
                value={biometric}
                disabled={!bioAvailable}
                onValueChange={(v) => void flipBio(v)}
                trackColor={{ true: colors.accent, false: colors.border }}
              />
            }
          />
        </Group>
      </Section>

      <Section title="Privacy">
        <Group>
          <ListRow
            icon={hidden ? "eye-off-outline" : "eye-outline"}
            title="Hide wallet balance"
            subtitle="Shows ₦ •••• on the wallet, home and profile. Tap the eye on your wallet card to switch quickly."
            chevron={false}
            numberOfLines={3}
            right={<Switch value={hidden} onValueChange={setHidden} trackColor={{ true: colors.accent, false: colors.border }} />}
          />
        </Group>
      </Section>

      <Notice icon="shield-checkmark-outline">
        The wallet passcode opens your wallet. The transfer PIN approves transfers, food, marketplace items, rent, top-ups and withdrawals. Premium is the only payment that doesn&apos;t ask.
      </Notice>
      <Notice icon="alert-circle-outline">
        Five wrong tries lock it for 15 minutes. Forgot one? Tap &quot;Forgot&quot; on the keypad and confirm your account password.
      </Notice>
    </PageShell>
  );
}
