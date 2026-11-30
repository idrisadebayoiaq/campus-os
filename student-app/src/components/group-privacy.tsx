import { Pressable, View } from "react-native";
import { Select } from "@/src/components/picker-sheet";
import { AppText } from "@/src/components/ui";
import { GROUP_LEVELS, type GroupJoinMode, type GroupVisibility } from "@/src/lib/group";
import { useTheme } from "@/src/theme/ThemeProvider";

export type PrivacyValue = { visibility: GroupVisibility; joinMode: GroupJoinMode; levels: string[] };

export const DEFAULT_PRIVACY: PrivacyValue = { visibility: "private", joinMode: "request", levels: [] };

/** Who can find the group, how people join, and which levels may join. */
export function GroupPrivacyFields({
  value,
  onChange,
}: {
  value: PrivacyValue;
  onChange: (next: Partial<PrivacyValue>) => void;
}) {
  const colors = useTheme();
  const isPublic = value.visibility === "public";

  function toggle(level: string) {
    const next = value.levels.includes(level) ? value.levels.filter((l) => l !== level) : [...value.levels, level];
    onChange({ levels: next });
  }

  return (
    <View style={{ gap: 12 }}>
      <Select<GroupVisibility>
        label="Who can find this group"
        title="Who can find this group"
        value={value.visibility}
        options={[
          { value: "private", label: "Private", sub: "Only people you add" },
          { value: "public", label: "Public", sub: "Anyone in the app can find it" },
        ]}
        onChange={(v) => onChange({ visibility: v })}
      />
      {isPublic ? (
        <Select<GroupJoinMode>
          label="How people join"
          title="How people join"
          value={value.joinMode}
          options={[
            { value: "request", label: "Admin approves requests" },
            { value: "open", label: "Anyone can join" },
          ]}
          onChange={(v) => onChange({ joinMode: v })}
        />
      ) : null}
      {isPublic ? (
        <View style={{ gap: 6 }}>
          <AppText size={13} weight="600" muted>
            Levels
          </AppText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {[{ id: "", label: "Any" }, ...GROUP_LEVELS.map((l) => ({ id: l, label: l }))].map((o) => {
              const on = o.id === "" ? value.levels.length === 0 : value.levels.includes(o.id);
              return (
                <Pressable
                  key={o.id || "any"}
                  onPress={() => (o.id === "" ? onChange({ levels: [] }) : toggle(o.id))}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 999,
                    backgroundColor: on ? colors.accent : colors.surface,
                  }}
                >
                  <AppText size={13} weight="600" style={{ color: on ? colors.onAccent : colors.fg }}>
                    {o.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}
