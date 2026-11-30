import { router, type Href } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ChipRow, PageShell, Section } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { getStudentCampus } from "@/src/lib/campus";
import { errorText } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import { GENDER_PREFS, GENDERS, saveRoommatePost, TRAITS, type Traits } from "@/src/lib/roommates";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** "Flexible", then this month and the next 8 (first of the month; today for this month). */
function monthOptions(extra?: string | null) {
  const now = new Date();
  const list = [{ value: "", label: "Flexible" }];
  for (let i = 0; i < 9; i++) {
    const d = i === 0 ? now : new Date(now.getFullYear(), now.getMonth() + i, 1);
    list.push({ value: iso(d), label: i === 0 ? "Now" : d.toLocaleDateString("en-NG", { month: "short", year: "numeric" }) });
  }
  if (extra && !list.some((o) => o.value === extra)) {
    list.splice(1, 0, { value: extra, label: new Date(extra).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" }) });
  }
  return list;
}

const digits = (s: string) => s.replace(/[^0-9]/g, "");

export default function NewRoommatePost() {
  const { user } = useAuth();
  const { isExamPrep } = useStudentKind();
  const colors = useTheme();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [gender, setGender] = useState("");
  const [genderPref, setGenderPref] = useState("any");
  const [area, setArea] = useState("");
  const [areas, setAreas] = useState<{ value: string; label: string }[]>([]);
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [moveIn, setMoveIn] = useState("");
  const [sameLevel, setSameLevel] = useState(false);
  const [sameDept, setSameDept] = useState(false);
  const [traits, setTraits] = useState<Traits>({});
  const [criteria, setCriteria] = useState<Traits>({});
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!user) return;
    let off = false;
    void (async () => {
      const [{ data: post }, campus] = await Promise.all([
        supabase.from("roommate_posts").select("*").eq("user_id", user.id).eq("status", "open").maybeSingle(),
        getStudentCampus(supabase, user.id).catch(() => null),
      ]);
      if (campus?.campusId) {
        const { data } = await supabase.from("campus_areas").select("name").eq("campus_id", campus.campusId).order("name");
        if (!off && data) setAreas((data as { name: string }[]).map((a) => ({ value: a.name, label: a.name })));
      }
      if (off) return;
      if (post) {
        setEditing(true);
        setGender(post.gender ?? "");
        setGenderPref(post.gender_pref ?? "any");
        setArea(post.area ?? "");
        setMin(post.budget_min != null ? String(post.budget_min) : "");
        setMax(post.budget_max != null ? String(post.budget_max) : "");
        setMoveIn(post.move_in ?? "");
        setSameLevel(post.level_pref === "same");
        setSameDept(post.dept_pref === "same");
        setTraits((post.traits as Traits) ?? {});
        setCriteria((post.criteria as Traits) ?? {});
        setNote(post.note ?? "");
      }
      setLoading(false);
    })();
    return () => {
      off = true;
    };
  }, [user]);

  const areaOptions = useMemo(() => {
    const list = [{ value: "", label: "Anywhere" }, ...areas];
    if (area && !list.some((o) => o.value === area)) list.push({ value: area, label: area });
    return list;
  }, [areas, area]);
  const months = useMemo(() => monthOptions(moveIn), [moveIn]);

  async function save() {
    if (!gender) {
      notify("Pick your gender", undefined, undefined, { tone: "warn" });
      return;
    }
    const lo = min ? Number(min) : null;
    const hi = max ? Number(max) : null;
    setSaving(true);
    try {
      await saveRoommatePost({
        area: area || null,
        budget_min: lo,
        budget_max: hi,
        move_in: moveIn || null,
        gender,
        gender_pref: genderPref,
        level_pref: sameLevel ? "same" : "any",
        dept_pref: sameDept ? "same" : "any",
        traits,
        criteria,
        note: note.trim() || null,
      });
      toast.success(editing ? "Updated" : "Posted");
      router.replace("/roommates" as Href);
    } catch (e) {
      notify("Couldn't save", errorText(e), undefined, { tone: "danger" });
    } finally {
      setSaving(false);
    }
  }

  const pick = (set: (fn: (t: Traits) => Traits) => void, key: string, value: string) =>
    set((t) => {
      const next = { ...t };
      if (next[key] === value) delete next[key];
      else next[key] = value;
      return next;
    });

  return (
    <PageShell
      title={editing ? "Edit post" : "Find a room-mate"}
      loading={loading}
      footer={<Button title={editing ? "Save" : "Post"} onPress={() => void save()} loading={saving} />}
    >
      <Section title="Basics">
        <View style={styles.two}>
          <View style={{ flex: 1 }}>
            <Select label="I am" value={gender} options={GENDERS} onChange={setGender} />
          </View>
          <View style={{ flex: 1 }}>
            <Select label="Looking for" value={genderPref} options={GENDER_PREFS} onChange={setGenderPref} />
          </View>
        </View>
        {areas.length ? (
          <Select label="Area" value={area} options={areaOptions} onChange={setArea} />
        ) : (
          <View style={{ gap: 6 }}>
            <AppText size={13} weight="600">
              Area
            </AppText>
            <TextInput
              value={area}
              onChangeText={(t) => setArea(t.slice(0, 60))}
              placeholder="e.g. Ago, Sabo"
              placeholderTextColor={colors.muted}
              style={[styles.input, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.fg }]}
            />
          </View>
        )}
        <Select label="Move in" value={moveIn} options={months} onChange={setMoveIn} />
      </Section>

      <Section title="Budget" hint="Your share, per year">
        <View style={styles.two}>
          <Money value={min} onChange={setMin} placeholder="Min" />
          <Money value={max} onChange={setMax} placeholder="Max" />
        </View>
      </Section>

      <Section title="About me">
        {TRAITS.map((t) => (
          <View key={t.key} style={{ gap: 6 }}>
            <Label icon={t.icon} text={t.label} />
            <ChipRow options={t.own} value={traits[t.key] ?? ""} onChange={(v) => pick(setTraits, t.key, v)} />
          </View>
        ))}
      </Section>

      <Section title="I want" hint="Any = don't mind">
        {isExamPrep ? null : (
          <View style={styles.chipsRow}>
            <Toggle label="Same level" on={sameLevel} onPress={() => setSameLevel((v) => !v)} />
            <Toggle label="Same course" on={sameDept} onPress={() => setSameDept((v) => !v)} />
          </View>
        )}
        {TRAITS.map((t) => (
          <View key={t.key} style={{ gap: 6 }}>
            <Label icon={t.icon} text={t.label} />
            <ChipRow options={t.want} value={criteria[t.key] ?? "any"} onChange={(v) => pick(setCriteria, t.key, v)} />
          </View>
        ))}
      </Section>

      <Section title="Note">
        <TextInput
          value={note}
          onChangeText={(t) => setNote(t.slice(0, 240))}
          placeholder="One line about you (optional)"
          placeholderTextColor={colors.muted}
          multiline
          maxLength={240}
          style={[styles.input, styles.note, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.fg }]}
        />
        <AppText muted size={11} style={{ textAlign: "right" }}>
          {note.length}/240
        </AppText>
      </Section>
    </PageShell>
  );
}

function Label({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  const colors = useTheme();
  return (
    <View style={styles.label}>
      <Ionicons name={icon} size={14} color={colors.muted} />
      <AppText size={13} weight="600">
        {text}
      </AppText>
    </View>
  );
}

function Toggle({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const colors = useTheme();
  return (
    <Pressable onPress={onPress} style={[styles.toggle, { backgroundColor: on ? colors.accent : colors.surface }]}>
      <Ionicons name={on ? "checkmark-circle" : "ellipse-outline"} size={16} color={on ? colors.onAccent : colors.muted} />
      <AppText size={13} weight="600" style={{ color: on ? colors.onAccent : colors.fg }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function Money({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const colors = useTheme();
  return (
    <View style={[styles.money, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder }]}>
      <AppText weight="700" muted>
        ₦
      </AppText>
      <TextInput
        value={value ? Number(value).toLocaleString() : ""}
        onChangeText={(t) => onChange(digits(t).slice(0, 9))}
        keyboardType="number-pad"
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        style={{ flex: 1, color: colors.fg, fontSize: 16, fontWeight: "600", paddingVertical: 10 }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  two: { flexDirection: "row", gap: 12 },
  input: { borderWidth: 1.5, borderRadius: radii.md, paddingHorizontal: 14, minHeight: 50, fontSize: 15 },
  note: { minHeight: 80, paddingTop: 12, textAlignVertical: "top" },
  label: { flexDirection: "row", alignItems: "center", gap: 6 },
  chipsRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  toggle: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: radii.pill },
  money: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1.5, borderRadius: radii.md, paddingHorizontal: 14, minHeight: 50 },
});
