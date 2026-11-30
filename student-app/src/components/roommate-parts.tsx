import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";
import { AppText } from "@/src/components/ui";
import type { Icon } from "@/src/lib/roommates";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

/** Circular match badge: the ring colour follows how good the match is. */
export function MatchRing({ pct, size = 46 }: { pct: number | null | undefined; size?: number }) {
  const colors = useTheme();
  if (pct == null) return null;
  const tone = pct >= 80 ? colors.success : pct >= 60 ? colors.accent : colors.muted;
  return (
    <View
      style={[styles.ring, { width: size, height: size, borderRadius: size / 2, borderColor: tone, backgroundColor: colors.surface }]}
      accessibilityLabel={`${pct} percent match`}
    >
      <AppText weight="700" size={size > 50 ? 17 : 13}>
        {pct}%
      </AppText>
    </View>
  );
}

/** Small pill: icon + short label, optionally with a check (fits me) or cross (doesn't). */
export function TraitChip({ icon, label, ok }: { icon?: Icon; label: string; ok?: boolean | null }) {
  const colors = useTheme();
  const tone = ok === true ? colors.success : ok === false ? colors.danger : colors.fg;
  return (
    <View style={[styles.chip, { backgroundColor: colors.surface }]}>
      {icon ? <Ionicons name={icon} size={13} color={colors.muted} /> : null}
      <AppText size={12} weight="600" style={{ color: tone }}>
        {label}
      </AppText>
      {ok === true ? <Ionicons name="checkmark-circle" size={14} color={colors.success} /> : null}
      {ok === false ? <Ionicons name="close-circle" size={14} color={colors.danger} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { borderWidth: 3, alignItems: "center", justifyContent: "center" },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radii.pill },
});
