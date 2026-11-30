import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira } from "@/src/lib/campus";
import { loadStreak, type StreakStatus } from "@/src/lib/streak";
import { useTheme } from "@/src/theme/ThemeProvider";

const FLAME = "#F97316";

/** Home card: flame + streak count, with a dot while today's reward is unclaimed. Opens /streak. */
export function StreakEntry({ style }: { style?: object }) {
  const { user } = useAuth();
  const colors = useTheme();
  const [s, setS] = useState<StreakStatus | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      let alive = true;
      void loadStreak().then((r) => {
        if (alive) setS(r);
      });
      return () => {
        alive = false;
      };
    }, [user]),
  );

  if (!s?.eligible) return null;
  const claim = s.claimable;

  return (
    <Pressable
      onPress={() => router.push("/streak")}
      accessibilityLabel={claim ? `Streak ${s.streak} days, claim today's reward` : `Streak ${s.streak} days`}
      style={({ pressed }) => [styles.card, { backgroundColor: colors.surface }, pressed && { opacity: 0.8 }, style]}
    >
      <View style={[styles.icon, { backgroundColor: claim ? FLAME : colors.soft }]}>
        <Ionicons name="flame" size={20} color={claim ? "#FFFFFF" : FLAME} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText weight="700" size={15}>
          {s.streak} day{s.streak === 1 ? "" : "s"}
        </AppText>
        <AppText size={12} muted numberOfLines={1}>
          {claim ? `Claim ${formatNaira(s.next_reward)}` : formatNaira(s.balance)}
        </AppText>
      </View>
      {claim ? <View style={styles.dot} /> : <Ionicons name="chevron-forward" size={16} color={colors.muted} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 20 },
  icon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: FLAME },
});
