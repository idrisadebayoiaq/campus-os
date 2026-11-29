import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button, Field, Input } from "@/src/components/ui";
import { supabase } from "@/src/lib/supabase";
import { STUDENT_TOPICS, openTicket } from "@/src/lib/support";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

export default function NewTicketScreen() {
  const { category: initialCategory } = useLocalSearchParams<{ category?: string }>();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState(
    STUDENT_TOPICS.some((t) => t.category === initialCategory) ? initialCategory! : "",
  );
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!category) {
      setError("Select a topic.");
      return;
    }
    if (message.trim().length < 5) {
      setError("Add a few more details.");
      return;
    }
    setBusy(true);
    try {
      const ticket = await openTicket(supabase, {
        subject: subject.trim() || message.trim().slice(0, 80),
        message: message.trim(),
        category,
      });
      router.replace({ pathname: "/inbox/[id]", params: { id: ticket.conversation_id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : (e as { message?: string })?.message ?? "Could not send.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={styles.top}>
        <Pressable
          onPress={() => router.back()}
          style={[styles.back, { backgroundColor: colors.surface }]}
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={20} color={colors.fg} />
        </Pressable>
        <AppText size={18} weight="700">
          New support ticket
        </AppText>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: 20,
            gap: 16,
            paddingBottom: Math.max(insets.bottom, 16) + 24,
          }}
        >
          <Select
            label="Topic"
            value={category || null}
            options={STUDENT_TOPICS.map((t) => ({ value: t.category, label: t.title }))}
            placeholder="Select a topic"
            onChange={setCategory}
          />

          <Field label="Subject">
            <Input
              value={subject}
              onChangeText={setSubject}
              maxLength={120}
              placeholder="Short summary (optional)"
            />
          </Field>

          <Field label="Message">
            <Input
              value={message}
              onChangeText={setMessage}
              multiline
              maxLength={4000}
              placeholder="Describe what happened"
            />
          </Field>

          {error ? (
            <View style={[styles.banner, { borderColor: colors.danger, backgroundColor: colors.surface }]}>
              <AppText size={14} style={{ color: colors.danger }}>
                {error}
              </AppText>
            </View>
          ) : null}

          <Button title="Send ticket" onPress={() => void submit()} loading={busy} />

          <Pressable onPress={() => router.replace("/support-assistant")} style={{ alignSelf: "center" }}>
            <AppText size={13} muted>
              Quick question?{" "}
              <AppText size={13} weight="700" style={{ color: colors.accent }}>
                Ask assistant
              </AppText>
            </AppText>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  top: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  back: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  banner: { borderRadius: radii.sm, borderWidth: 1, padding: 12 },
});
