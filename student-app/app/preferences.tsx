import { useCallback, useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Switch, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Group, ListRow, Notice, PageShell, Section, Segmented } from "@/src/components/page";
import { DropdownField } from "@/src/components/picker-sheet";
import { AppText, Button, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { notify, toast } from "@/src/lib/feedback";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const INTERESTS = [
  { value: "housing", label: "Housing" },
  { value: "study", label: "Study tools" },
  { value: "food", label: "Food" },
  { value: "marketplace", label: "Shopping" },
  { value: "guides", label: "Guides" },
];

const AI_STYLES = [
  { value: "simple", label: "Simple" },
  { value: "balanced", label: "Balanced" },
  { value: "detailed", label: "Detailed" },
];

type NotifKey =
  | "channel_push"
  | "academic_reminders"
  | "lecture_alerts"
  | "examination_alerts"
  | "study_group_messages"
  | "study_tips"
  | "housing_alerts"
  | "campus_announcements"
  | "marketing_email";
type NotifState = Record<NotifKey, boolean>;

const DEFAULT_NOTIFS: NotifState = {
  channel_push: true,
  academic_reminders: true,
  lecture_alerts: true,
  examination_alerts: true,
  study_group_messages: true,
  study_tips: true,
  housing_alerts: true,
  campus_announcements: true,
  marketing_email: false,
};

const NOTIF_ROWS: { key: NotifKey; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: "academic_reminders", label: "Deadlines", icon: "alarm-outline" },
  { key: "lecture_alerts", label: "Classes", icon: "school-outline" },
  { key: "examination_alerts", label: "Exams", icon: "document-text-outline" },
  { key: "study_group_messages", label: "Study groups", icon: "people-outline" },
  { key: "study_tips", label: "Study tips", icon: "bulb-outline" },
  { key: "housing_alerts", label: "Room matches", icon: "home-outline" },
  { key: "campus_announcements", label: "Announcements", icon: "megaphone-outline" },
  { key: "marketing_email", label: "Offers by email", icon: "mail-outline" },
];

const SCHOOL_ONLY_INTERESTS = ["food", "marketplace"];
const SCHOOL_ONLY_ALERTS: NotifKey[] = ["lecture_alerts", "campus_announcements"];

async function saveRow(table: "student_preferences" | "notification_preferences", userId: string, payload: Record<string, unknown>) {
  const row = { user_id: userId, ...payload, updated_at: new Date().toISOString() };
  const { data, error } = await supabase.from(table).update(row).eq("user_id", userId).select("user_id");
  if (!error && data?.length) return null;
  const ins = await supabase.from(table).insert(row);
  return ins.error;
}

export default function PreferencesScreen() {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { isExamPrep } = useStudentKind();
  const interestOptions = isExamPrep ? INTERESTS.filter((o) => !SCHOOL_ONLY_INTERESTS.includes(o.value)) : INTERESTS;
  const alertRows = isExamPrep ? NOTIF_ROWS.filter((r) => !SCHOOL_ONLY_ALERTS.includes(r.key)) : NOTIF_ROWS;
  const [loading, setLoading] = useState(true);
  const [interests, setInterests] = useState<string[]>([]);
  const [interestsOpen, setInterestsOpen] = useState(false);
  const [goal, setGoal] = useState("");
  const [aiStyle, setAiStyle] = useState("balanced");
  const [notifs, setNotifs] = useState<NotifState>(DEFAULT_NOTIFS);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    const [prefsRes, notifRes] = await Promise.all([
      supabase.from("student_preferences").select("interests, primary_academic_goal, ai_explanation_style").eq("user_id", user.id).maybeSingle(),
      supabase.from("notification_preferences").select("*").eq("user_id", user.id).maybeSingle(),
    ]);
    const p = prefsRes.data;
    if (p) {
      setInterests(Array.isArray(p.interests) ? (p.interests as string[]) : []);
      setGoal(String(p.primary_academic_goal ?? ""));
      setAiStyle(String(p.ai_explanation_style ?? "balanced"));
    }
    const n = notifRes.data as Partial<NotifState> | null;
    if (n) {
      const next = { ...DEFAULT_NOTIFS };
      for (const k of Object.keys(DEFAULT_NOTIFS) as NotifKey[]) if (typeof n[k] === "boolean") next[k] = n[k] as boolean;
      setNotifs(next);
    }
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  async function flip(key: NotifKey, value: boolean) {
    if (!user) return;
    const next = { ...notifs, [key]: value };
    setNotifs(next);
    const err = await saveRow("notification_preferences", user.id, next);
    if (err) {
      setNotifs(notifs);
      notify("Couldn't update", err.message, undefined, { tone: "danger" });
    }
  }

  async function saveStudy() {
    if (!user) return;
    setSaving(true);
    const err = await saveRow("student_preferences", user.id, {
      interests,
      primary_academic_goal: goal.trim() || null,
      ai_explanation_style: aiStyle,
    });
    setSaving(false);
    if (err) notify("Couldn't save", err.message, undefined, { tone: "danger" });
    else toast.success("Saved");
  }

  const interestSummary = interests.length
    ? interests.map((v) => INTERESTS.find((o) => o.value === v)?.label ?? v).join(", ")
    : null;

  return (
    <PageShell title="Study & alerts" loading={loading}>
      <Notice icon="shield-checkmark-outline">
        Money, orders and school updates always send.
      </Notice>

      <Section title="Alert me about">
        <Group>
          <ListRow
            icon="chatbubble-ellipses-outline"
            title="Chat messages"
            chevron={false}
            right={<Switch value={notifs.channel_push} onValueChange={(v) => void flip("channel_push", v)} trackColor={{ true: colors.accent, false: colors.border }} />}
          />
          {alertRows.map((r) => (
            <ListRow
              key={r.key}
              icon={r.icon}
              title={r.label}
              chevron={false}
              right={<Switch value={notifs[r.key]} onValueChange={(v) => void flip(r.key, v)} trackColor={{ true: colors.accent, false: colors.border }} />}
            />
          ))}
        </Group>
      </Section>

      <Section title="Tutor explanations">
        <Segmented value={aiStyle} onChange={setAiStyle} options={AI_STYLES} />
      </Section>

      <Section title="Main goal">
        <Input value={goal} onChangeText={setGoal} placeholder={isExamPrep ? "e.g. 280+ in JAMB" : "e.g. 4.0 CGPA this session"} maxLength={120} />
      </Section>

      <Section title="Interests">
        <DropdownField
          label=""
          value={interestSummary}
          placeholder="Select interests"
          onPress={() => setInterestsOpen(true)}
        />
      </Section>

      <Button title="Save study settings" variant="secondary" onPress={() => void saveStudy()} loading={saving} />

      <Modal visible={interestsOpen} transparent animationType="slide" onRequestClose={() => setInterestsOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setInterestsOpen(false)} />
        <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 14) }]}>
          <View style={[styles.grab, { backgroundColor: colors.border }]} />
          <View style={styles.sheetHead}>
            <AppText size={18} weight="700" style={{ flex: 1 }}>
              Interests
            </AppText>
            <Pressable onPress={() => setInterestsOpen(false)} hitSlop={8}>
              <AppText weight="700" style={{ color: colors.accent }}>
                Done
              </AppText>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingBottom: 12 }}>
            {interestOptions.map((o) => {
              const on = interests.includes(o.value);
              return (
                <Pressable
                  key={o.value}
                  onPress={() => setInterests((prev) => (on ? prev.filter((v) => v !== o.value) : [...prev, o.value]))}
                  style={[
                    styles.row,
                    {
                      backgroundColor: on ? colors.accentSoft : colors.surface,
                      borderColor: on ? colors.accent : "transparent",
                    },
                  ]}
                >
                  <AppText size={15} weight="600" style={{ flex: 1 }}>
                    {o.label}
                  </AppText>
                  <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? colors.accent : colors.muted} />
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </Modal>
    </PageShell>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { maxHeight: "70%", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8 },
  grab: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 8 },
  sheetHead: { flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingBottom: 12 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1.5,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
});
