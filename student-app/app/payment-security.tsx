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
    <PageShell title="Payment security" loading={!ready}>
      {!hasPin || !hasTransferPin ? (
        <Notice tone="warn" icon="lock-open-outline">
          {!hasPin
            ? "Set a 6-digit passcode and 4-digit transfer PIN."
            : "Set your 4-digit transfer PIN to approve payments."}
        </Notice>
      ) : null}

      <Section title="Unlock">
        <Group>
          <ListRow
            icon="keypad-outline"
            title="Wallet passcode"
            subtitle={hasPin ? "6 digits · opens wallet" : "Not set"}
            value={hasPin ? "Change" : "Set up"}
            onPress={() => void passcode()}
          />
          <ListRow
            icon="swap-horizontal-outline"
            title="Transfer PIN"
            subtitle={hasTransferPin ? "4 digits · approves payments" : "Not set"}
            value={hasTransferPin ? "Change" : "Set up"}
            onPress={() => void transferPin()}
          />
          <ListRow
            icon="finger-print-outline"
            title="Fingerprint"
            subtitle={!bioAvailable ? "Enable biometrics on your phone first" : "Use instead of typing PIN"}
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
            subtitle="Masks balance on home and wallet"
            chevron={false}
            right={<Switch value={hidden} onValueChange={setHidden} trackColor={{ true: colors.accent, false: colors.border }} />}
          />
        </Group>
      </Section>

      <Notice icon="shield-checkmark-outline">
        5 wrong tries locks for 15 mins. Tap Forgot on the keypad to reset with your account password.
      </Notice>
    </PageShell>
  );
}
