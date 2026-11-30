import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { roommateSummary, type RoommateSummary } from "@/src/lib/roommates";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

/** Compact Home card: "Room-mates" with a badge for requests waiting (or posts nearby). Opens /roommates. */
export function RoommateEntry() {
  const { user } = useAuth();
  const colors = useTheme();
  const [s, setS] = useState<RoommateSummary | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      roommateSummary()
        .then(setS)
        .catch(() => undefined);
    }, [user]),
  );

  const badge = s ? (s.pending > 0 ? s.pending : 0) : 0;
  const sub = s?.has_post ? "Your post is live" : s && s.nearby > 0 ? `${s.nearby} looking` : "Find a room-mate";

  return (
    <Pressable
      onPress={() => router.push("/roommates" as Href)}
      accessibilityLabel="Room-mates"
      style={({ pressed }) => [styles.card, { backgroundColor: colors.surface, opacity: pressed ? 0.9 : 1 }]}
    >
      <View style={[styles.icon, { backgroundColor: colors.accentSoft }]}>
        <Ionicons name="people-outline" size={22} color={colors.fg} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText weight="700" size={15}>
          Room-mates
        </AppText>
        <AppText muted size={12} numberOfLines={1}>
          {sub}
        </AppText>
      </View>
      {badge > 0 ? (
        <View style={[styles.badge, { backgroundColor: colors.accent }]}>
          <AppText size={12} weight="700" style={{ color: colors.onAccent }}>
            {badge}
          </AppText>
        </View>
      ) : (
        <Ionicons name="chevron-forward" size={16} color={colors.muted} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: radii.md },
  icon: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  badge: { minWidth: 24, height: 24, paddingHorizontal: 6, borderRadius: 12, alignItems: "center", justifyContent: "center" },
});
