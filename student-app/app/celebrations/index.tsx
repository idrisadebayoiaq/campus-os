import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { DateTimeField, toPickerString } from "@/src/components/date-time-picker";
import { Empty, Group, Notice, PageShell, Pill, Section } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button, Input } from "@/src/components/ui";
import {
  daysLabel,
  fetchMyCelebrations,
  KINDS,
  kindMeta,
  PREP_KINDS,
  type CelebrationKind,
  type MyCelebration,
} from "@/src/lib/celebrations";
import { errorText, rpc } from "@/src/lib/community";
import { notify } from "@/src/lib/feedback";
import { useStudentKind } from "@/src/lib/student-kind";
import { useTheme } from "@/src/theme/ThemeProvider";

const SCHOOL_KINDS = KINDS.filter((k) => !["exam_day", "results_day", "admission"].includes(k.value));

export default function CelebrationsScreen() {
  const colors = useTheme();
  const { isExamPrep } = useStudentKind();
  const kinds = useMemo(() => (isExamPrep ? KINDS.filter((k) => PREP_KINDS.includes(k.value)) : SCHOOL_KINDS), [isExamPrep]);
  const [items, setItems] = useState<MyCelebration[]>([]);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState<CelebrationKind>(isExamPrep ? "results_day" : "graduation");
  useEffect(() => {
    setKind((k) => (kinds.some((x) => x.value === k) ? k : kinds[0].value));
  }, [kinds]);
  const [date, setDate] = useState<Date | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await fetchMyCelebrations());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function save() {
    if (!date) {
      setError("Pick a date.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await rpc("set_my_celebration", {
        p_kind: kind,
        p_date: toPickerString(date, "date"),
        p_title: null,
        p_message: message.trim() || null,
      });
      setDate(null);
      setMessage("");
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  function remove(item: MyCelebration) {
    notify("Remove this day?", item.title, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          rpc("delete_my_celebration", { p_id: item.id })
            .then(load)
            .catch((e) => notify("Couldn't remove", errorText(e)));
        },
      },
    ]);
  }

  return (
    <PageShell title="Celebrations" subtitle="Your big days, with a little party" loading={loading}>
      <Section title="Add a day">
        <View style={{ gap: 12 }}>
          <Select
            label="What are you celebrating?"
            value={kind}
            options={kinds.map((k) => ({ value: k.value, label: `${k.emoji}  ${k.label}` }))}
            onChange={setKind}
            title="Celebration"
          />
          <DateTimeField label="Date" value={date} onChange={setDate} mode="date" clearable={false} />
          <Input placeholder="A note to yourself (optional)" value={message} onChangeText={setMessage} maxLength={160} />
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <Button title="Save" onPress={save} loading={saving} />
        </View>
      </Section>

      <Section title="Coming up">
        {items.length ? (
          <Group>
            {items.map((item) => {
              const meta = kindMeta(item.kind);
              return (
                <View key={item.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14 }}>
                  <AppText size={26}>{meta.emoji}</AppText>
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText weight="600" numberOfLines={1}>
                      {item.title}
                    </AppText>
                    <AppText muted size={12}>
                      {daysLabel(item.days_until)} {"\u00B7"} {new Date(item.event_date).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}
                    </AppText>
                  </View>
                  {item.from_school ? <Pill label={item.school_name || "School"} /> : null}
                  {item.mine ? (
                    <Pressable onPress={() => remove(item)} hitSlop={10} accessibilityLabel="Remove">
                      <Ionicons name="trash-outline" size={18} color={colors.muted} />
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </Group>
        ) : (
          <Empty
            icon="sparkles-outline"
            title="Nothing yet"
            body={
              isExamPrep
                ? "Set your exam date in Exam goals, or add your results day, admission or birthday. We will cheer you on when the day comes."
                : "Add your matriculation, graduation or birthday. We will celebrate when the day comes."
            }
          />
        )}
      </Section>
    </PageShell>
  );
}
