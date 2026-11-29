import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Group, ListRow, PageShell, Section } from "@/src/components/page";
import { DropdownField, Select } from "@/src/components/picker-sheet";
import { AppText, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { getStudentCampus } from "@/src/lib/campus";
import { notify, toast } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const STATUSES = [
  { value: "", label: "Not set" },
  { value: "need_room", label: "Need a room" },
  { value: "moving_soon", label: "Moving soon" },
  { value: "housed", label: "Housed" },
  { value: "exploring", label: "Exploring" },
];

const PERIODS = [
  { value: "year", label: "Per year" },
  { value: "session", label: "Per session" },
  { value: "semester", label: "Per semester" },
  { value: "term", label: "Per term" },
  { value: "month", label: "Per month" },
];

const TYPES = [
  { value: "single_room", label: "Single room" },
  { value: "self_contain", label: "Self contain" },
  { value: "room_and_parlour", label: "Room & parlour" },
  { value: "shared_room", label: "Shared room" },
  { value: "flat", label: "Flat" },
  { value: "hostel", label: "Hostel" },
];

const FACILITIES = [
  { value: "water", label: "Water" },
  { value: "electricity", label: "Steady light" },
  { value: "prepaid_meter", label: "Prepaid meter" },
  { value: "security", label: "Security" },
  { value: "wifi", label: "Wi-Fi" },
  { value: "kitchen", label: "Kitchen" },
  { value: "furnished", label: "Furnished" },
  { value: "parking", label: "Parking" },
];

export default function HousingPreferencesScreen() {
  const { user } = useAuth();
  const colors = useTheme();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [areaId, setAreaId] = useState("");
  const [areas, setAreas] = useState<{ value: string; label: string }[]>([{ value: "", label: "Any area" }]);
  const [budget, setBudget] = useState("");
  const [period, setPeriod] = useState("year");
  const [types, setTypes] = useState<string[]>([]);
  const [facilities, setFacilities] = useState<string[]>([]);
  const [alerts, setAlerts] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const [{ data }, campus] = await Promise.all([
        supabase
          .from("housing_preferences")
          .select("housing_status, preferred_area_id, max_budget, budget_period, accommodation_types, facilities, alerts_enabled")
          .eq("user_id", user.id)
          .maybeSingle(),
        getStudentCampus(supabase, user.id),
      ]);
      if (cancelled) return;
      if (campus?.campusId) {
        const { data: areaRows } = await supabase
          .from("campus_areas")
          .select("id, name")
          .eq("campus_id", campus.campusId)
          .order("name");
        if (!cancelled && areaRows) {
          setAreas([
            { value: "", label: "Any area" },
            ...(areaRows as { id: string; name: string }[]).map((a) => ({ value: a.id, label: a.name })),
          ]);
        }
      }
      if (data) {
        setStatus(data.housing_status ?? "");
        setAreaId((data.preferred_area_id as string | null) ?? "");
        setBudget(data.max_budget ? String(Math.round(Number(data.max_budget))) : "");
        setPeriod(data.budget_period ?? "year");
        setTypes((data.accommodation_types as string[] | null) ?? []);
        setFacilities((data.facilities as string[] | null) ?? []);
        setAlerts(Boolean(data.alerts_enabled));
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  async function save() {
    if (!user) return;
    setSaving(true);
    const amount = Number(budget.replace(/[^0-9]/g, ""));
    const { error } = await supabase.from("housing_preferences").upsert(
      {
        user_id: user.id,
        housing_status: status || null,
        preferred_area_id: areaId || null,
        max_budget: amount > 0 ? amount : null,
        budget_period: period,
        accommodation_types: types,
        facilities,
        alerts_enabled: alerts,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    setSaving(false);
    if (error) notify("Couldn't save", error.message, undefined, { tone: "danger" });
    else toast.success("Preferences saved");
  }

  const formatted = budget ? Number(budget).toLocaleString() : "";

  return (
    <PageShell
      title="Housing preferences"
      loading={loading}
      footer={<Button title="Save" onPress={() => void save()} loading={saving} />}
    >
      <Section title="Details">
        <Select label="Status" value={status} options={STATUSES} onChange={setStatus} />
        <Select label="Preferred area" value={areaId} options={areas} onChange={setAreaId} />
      </Section>

      <Section title="Max budget">
        <View style={[styles.money, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder }]}>
          <AppText size={18} weight="700" muted>
            ₦
          </AppText>
          <TextInput
            value={formatted}
            onChangeText={(t) => setBudget(t.replace(/[^0-9]/g, ""))}
            keyboardType="number-pad"
            placeholder="250,000"
            placeholderTextColor={colors.muted}
            style={[styles.moneyInput, { color: colors.fg }]}
          />
        </View>
        <Select label="Budget period" value={period} options={PERIODS} onChange={setPeriod} />
      </Section>

      <Section title="Preferences">
        <MultiSelectDropdown
          label="Room types"
          placeholder="Any room type"
          options={TYPES}
          selected={types}
          onChange={setTypes}
        />
        <MultiSelectDropdown
          label="Must-have facilities"
          placeholder="Any facilities"
          options={FACILITIES}
          selected={facilities}
          onChange={setFacilities}
        />
      </Section>

      <Group>
        <ListRow
          icon="notifications-outline"
          title="Alert me on new matches"
          chevron={false}
          right={<Switch value={alerts} onValueChange={setAlerts} trackColor={{ true: colors.accent, false: colors.border }} />}
        />
      </Group>
    </PageShell>
  );
}

function MultiSelectDropdown({
  label,
  placeholder,
  options,
  selected,
  onChange,
}: {
  label: string;
  placeholder: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (v: string[]) => void;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);

  const summary = selected.length
    ? options
        .filter((o) => selected.includes(o.value))
        .map((o) => o.label)
        .join(", ")
    : "";

  return (
    <>
      <DropdownField label={label} value={summary || null} placeholder={placeholder} onPress={() => setOpen(true)} />
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
        <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={[styles.grab, { backgroundColor: colors.border }]} />
          <View style={styles.sheetHead}>
            <AppText size={18} weight="700" style={{ flex: 1 }}>
              {label}
            </AppText>
            <Pressable onPress={() => setOpen(false)} hitSlop={10}>
              <Ionicons name="close" size={22} color={colors.fg} />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 12 }}>
            {options.map((o) => {
              const on = selected.includes(o.value);
              return (
                <Pressable
                  key={o.value}
                  onPress={() => onChange(on ? selected.filter((v) => v !== o.value) : [...selected, o.value])}
                  style={[
                    styles.optRow,
                    {
                      backgroundColor: on ? colors.accentSoft : colors.surface,
                      borderColor: on ? colors.accent : "transparent",
                    },
                  ]}
                >
                  <AppText weight="600" style={{ flex: 1 }}>
                    {o.label}
                  </AppText>
                  <Ionicons name={on ? "checkbox" : "square-outline"} size={20} color={on ? colors.accent : colors.muted} />
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={{ paddingHorizontal: 16 }}>
            <Button title="Done" onPress={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  money: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 14, borderWidth: 1.5, paddingHorizontal: 14, minHeight: 56 },
  moneyInput: { flex: 1, fontSize: 22, fontWeight: "700", paddingVertical: 10 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { maxHeight: "80%", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8 },
  grab: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 8 },
  sheetHead: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingBottom: 12 },
  optRow: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1.5, borderRadius: radii.md, paddingHorizontal: 14, paddingVertical: 12 },
});
