import { Ionicons } from "@expo/vector-icons";
import { Link, router } from "expo-router";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AuthShell } from "@/src/components/auth-shell";
import type { PickedLocation } from "@/src/components/location-picker";
import { LocationSearch } from "@/src/components/location-search";
import { DropdownField, Select } from "@/src/components/picker-sheet";
import {
  AppText,
  Button,
  Checkbox,
  Field,
  Input,
  PasswordInput,
} from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { EXAMS } from "@/src/lib/exams";
import { normalizePhone } from "@/src/lib/sos";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Kind = "enrolled" | "exam_prep";
type Step = "kind" | "details" | "final";

const KIND_OPTIONS: { value: Kind; label: string; sub: string }[] = [
  { value: "enrolled", label: "Already in school", sub: "University, polytechnic or college" },
  { value: "exam_prep", label: "Preparing for an exam", sub: "JAMB, WAEC, NECO or Post-UTME" },
];

export default function SignupScreen() {
  const { signUp, configured } = useAuth();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>("kind");
  const [kind, setKind] = useState<Kind | null>(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [preferredName, setPreferredName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [location, setLocation] = useState<PickedLocation | null>(null);
  const [exams, setExams] = useState<string[]>([]);
  const [examSheetOpen, setExamSheetOpen] = useState(false);
  const [terms, setTerms] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const longEnough = password.length >= 8;
  const hasNumber = /\d/.test(password);
  const examPrep = kind === "exam_prep";

  function chooseKind() {
    setError(null);
    if (!kind) {
      setError("Select your status to continue.");
      return;
    }
    setStep("details");
  }

  function nextStep() {
    setError(null);
    if (!firstName.trim() || !lastName.trim()) {
      setError("Enter your first and last name.");
      return;
    }
    if (!EMAIL_RE.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (phone.trim() && !normalizePhone(phone)) {
      setError("Check the phone number, or leave it empty.");
      return;
    }
    if (!longEnough || !hasNumber) {
      setError("Use at least 8 characters including a number.");
      return;
    }
    setStep("final");
  }

  function toggleExam(key: string) {
    setError(null);
    setExams((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));
  }

  async function onSubmit() {
    setError(null);
    setMessage(null);
    if (!configured) {
      setError("Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY to .env");
      return;
    }
    if (examPrep && exams.length === 0) {
      setError("Select at least one exam.");
      return;
    }
    if (!examPrep && !location) {
      setError("Select your location.");
      return;
    }
    if (!terms) {
      setError("Accept the Terms and Privacy Policy.");
      return;
    }
    setLoading(true);
    const result = await signUp(email.trim(), password, {
      firstName,
      lastName,
      preferredName,
      phone: normalizePhone(phone),
      marketing,
      location: location ? { label: location.label, lat: location.lat, lng: location.lng } : null,
      studentKind: examPrep ? "exam_prep" : "enrolled",
      exams: examPrep ? exams : [],
    });
    setLoading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.needsConfirm) {
      setMessage("Check your email to confirm your account, then log in.");
      setTimeout(() => router.replace("/(auth)/login"), 2400);
      return;
    }
    router.replace(examPrep ? "/exam-goals?setup=1" : "/onboarding");
  }

  const errorBanner = error ? (
    <View style={[styles.banner, { backgroundColor: colors.surface, borderColor: colors.danger }]}>
      <AppText size={14} style={{ color: colors.danger }}>
        {error}
      </AppText>
    </View>
  ) : null;

  if (step === "kind") {
    return (
      <AuthShell
        title="Get started"
        subtitle="Select your student status."
        step={{ current: 1, total: 3, label: "Your path" }}
      >
        <Select
          label="Status"
          value={kind}
          options={KIND_OPTIONS}
          placeholder="Choose your path"
          onChange={(v) => {
            setKind(v);
            setError(null);
          }}
        />

        {errorBanner}

        <Button title="Continue" onPress={chooseKind} disabled={!kind} />

        <AppText muted size={14} style={{ textAlign: "center" }}>
          Have an account?{" "}
          <Link href="/(auth)/login" style={{ color: colors.fg, fontWeight: "700" }}>
            Log in
          </Link>
        </AppText>
      </AuthShell>
    );
  }

  if (step === "details") {
    return (
      <AuthShell
        title="Create account"
        subtitle={examPrep ? "Exam preparation" : "Campus student"}
        step={{ current: 2, total: 3, label: "Details" }}
      >
        <Pressable onPress={() => setStep("kind")} style={styles.backLink} hitSlop={8}>
          <Ionicons name="arrow-back" size={16} color={colors.muted} />
          <AppText size={13} muted weight="600">
            {examPrep ? "Preparing for an exam" : "Already in school"} · Change
          </AppText>
        </Pressable>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Field label="First name">
              <Input
                autoComplete="given-name"
                placeholder="Ada"
                value={firstName}
                onChangeText={setFirstName}
              />
            </Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Last name">
              <Input
                autoComplete="family-name"
                placeholder="Okonkwo"
                value={lastName}
                onChangeText={setLastName}
              />
            </Field>
          </View>
        </View>
        <Field label="Preferred name">
          <Input
            autoComplete="nickname"
            placeholder="Optional"
            value={preferredName}
            onChangeText={setPreferredName}
          />
        </Field>
        <Field label="Email">
          <Input
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            placeholder={examPrep ? "you@gmail.com" : "you@school.edu.ng"}
            value={email}
            onChangeText={setEmail}
          />
        </Field>
        <Field label="Phone">
          <Input
            autoComplete="tel"
            keyboardType="phone-pad"
            placeholder="Optional · 0803 123 4567"
            value={phone}
            onChangeText={setPhone}
            maxLength={20}
          />
        </Field>
        <Field label="Password">
          <PasswordInput
            autoComplete="new-password"
            placeholder="8+ chars, with a number"
            value={password}
            onChangeText={setPassword}
          />
        </Field>
        <View style={styles.rules}>
          <Rule ok={longEnough} text="8+ characters" />
          <Rule ok={hasNumber} text="Includes a number" />
        </View>

        {errorBanner}

        <Button title="Continue" onPress={nextStep} />
      </AuthShell>
    );
  }

  const selectedExamText = exams.length
    ? exams.map((k) => EXAMS.find((e) => e.key === k)?.label ?? k).join(", ")
    : null;

  return (
    <AuthShell
      title={examPrep ? "Your exams" : "Your location"}
      subtitle={examPrep ? "Pick the exams you're writing." : "Used to find nearby schools and housing."}
      step={{ current: 3, total: 3, label: examPrep ? "Exams" : "Location" }}
    >
      <Pressable onPress={() => setStep("details")} style={styles.backLink} hitSlop={8}>
        <Ionicons name="arrow-back" size={16} color={colors.muted} />
        <AppText size={13} muted weight="600">
          Back
        </AppText>
      </Pressable>

      {examPrep ? (
        <>
          <DropdownField
            label="Exams"
            value={selectedExamText}
            placeholder="Select exams"
            onPress={() => setExamSheetOpen(true)}
          />
          <Modal
            visible={examSheetOpen}
            transparent
            animationType="slide"
            onRequestClose={() => setExamSheetOpen(false)}
          >
            <Pressable style={styles.backdrop} onPress={() => setExamSheetOpen(false)} />
            <View
              style={[
                styles.sheet,
                { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 14) },
              ]}
            >
              <View style={[styles.grab, { backgroundColor: colors.border }]} />
              <View style={styles.sheetHead}>
                <AppText size={18} weight="700" style={{ flex: 1 }}>
                  Select exams
                </AppText>
                <Pressable onPress={() => setExamSheetOpen(false)} hitSlop={8}>
                  <AppText weight="700" style={{ color: colors.accent }}>
                    Done
                  </AppText>
                </Pressable>
              </View>
              <ScrollView contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingBottom: 12 }}>
                {EXAMS.map((e) => {
                  const on = exams.includes(e.key);
                  return (
                    <Pressable
                      key={e.key}
                      onPress={() => toggleExam(e.key)}
                      style={[
                        styles.examRow,
                        {
                          backgroundColor: on ? colors.accentSoft : colors.surface,
                          borderColor: on ? colors.accent : "transparent",
                        },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <AppText weight="600" size={15}>
                          {e.label}
                        </AppText>
                        <AppText muted size={12}>
                          {e.blurb}
                        </AppText>
                      </View>
                      <Ionicons
                        name={on ? "checkbox" : "square-outline"}
                        size={22}
                        color={on ? colors.accent : colors.muted}
                      />
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          </Modal>
        </>
      ) : (
        <Field label="Location">
          <LocationSearch
            value={location}
            onChange={(place) => {
              setLocation(place);
              if (place) setError(null);
            }}
          />
        </Field>
      )}

      <View style={[styles.consent, { borderColor: colors.border }]}>
        <Checkbox checked={terms} onChange={setTerms}>
          <AppText size={14} style={{ lineHeight: 20 }}>
            I agree to the{" "}
            <Text
              style={{ fontWeight: "700", textDecorationLine: "underline" }}
              onPress={() => router.push("/legal/terms")}
            >
              Terms
            </Text>{" "}
            and{" "}
            <Text
              style={{ fontWeight: "700", textDecorationLine: "underline" }}
              onPress={() => router.push("/legal/privacy")}
            >
              Privacy Policy
            </Text>
            .
          </AppText>
        </Checkbox>
        <Checkbox checked={marketing} onChange={setMarketing}>
          <AppText size={14} muted style={{ lineHeight: 20 }}>
            Email updates (optional)
          </AppText>
        </Checkbox>
      </View>

      {errorBanner}
      {message ? (
        <View style={[styles.banner, { backgroundColor: colors.surface, borderColor: colors.success }]}>
          <AppText size={14} style={{ color: colors.success }}>
            {message}
          </AppText>
        </View>
      ) : null}

      <Button
        title="Create account"
        onPress={() => void onSubmit()}
        loading={loading}
        disabled={!terms || (examPrep ? exams.length === 0 : !location)}
      />
    </AuthShell>
  );
}

function Rule({ ok, text }: { ok: boolean; text: string }) {
  const colors = useTheme();
  return (
    <View style={styles.rule}>
      <Ionicons
        name={ok ? "checkmark-circle" : "ellipse-outline"}
        size={16}
        color={ok ? colors.success : colors.muted}
      />
      <AppText size={13} muted={!ok}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 12 },
  rules: { flexDirection: "row", gap: 16, marginTop: -6 },
  rule: { flexDirection: "row", alignItems: "center", gap: 6 },
  banner: { borderRadius: radii.sm, borderWidth: 1, padding: 12 },
  backLink: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
  consent: { borderWidth: 1, borderRadius: radii.md, padding: 16, gap: 12 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { maxHeight: "72%", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8 },
  grab: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 8 },
  sheetHead: { flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingBottom: 12 },
  examRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1.5,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
});
