import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { daysLabel, fetchMyCelebrations, kindMeta, type MyCelebration } from "@/src/lib/celebrations";
import { useStudentKind } from "@/src/lib/student-kind";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

/** Small Home card: the next celebration, or an invitation to add one. Opens /celebrations. */
export function CelebrationEntry() {
  const { user } = useAuth();
  const colors = useTheme();
  const { isExamPrep } = useStudentKind();
  const [next, setNext] = useState<MyCelebration | null | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      fetchMyCelebrations()
        .then((rows) => setNext(rows.find((r) => r.days_until >= 0) ?? null))
        .catch(() => setNext(null));
    }, [user]),
  );

  if (next === undefined) return null;
  const meta = next ? kindMeta(next.kind) : null;
  const today = next?.days_until === 0;

  return (
    <Pressable
      onPress={() => router.push("/celebrations" as Href)}
      accessibilityLabel="Celebrations"
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: today ? colors.heroBg : colors.surface, opacity: pressed ? 0.9 : 1 },
      ]}
    >
      <AppText size={26}>{meta ? meta.emoji : "\u{1F389}"}</AppText>
      <View style={{ flex: 1 }}>
        <AppText weight="700" numberOfLines={1} style={today ? { color: colors.heroFg } : undefined}>
          {next ? next.title : "Add your big day"}
        </AppText>
        <AppText size={12} muted={!today} numberOfLines={1} style={today ? { color: colors.heroMuted } : undefined}>
          {next ? daysLabel(next.days_until) : isExamPrep ? "Exam day, results or birthday" : "Matric, graduation or birthday"}
        </AppText>
      </View>
      <Ionicons name="chevron-forward" size={16} color={today ? colors.heroMuted : colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: radii.md,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
});
