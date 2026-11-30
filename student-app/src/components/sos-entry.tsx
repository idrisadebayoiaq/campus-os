import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { loadSosInbox, loadSosOverview, SOS_RED } from "@/src/lib/sos";
import { radii } from "@/src/theme/tokens";

/**
 * Compact SOS card for Home. Red icon, two words, and a badge when someone needs help
 * (or a contact request is waiting). Opens /sos.
 */
export function SosEntry() {
  const { user } = useAuth();
  const [badge, setBadge] = useState(0);
  const [live, setLive] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      let off = false;
      void (async () => {
        try {
          const [o, inbox] = await Promise.all([loadSosOverview(), loadSosInbox()]);
          if (off) return;
          setBadge(inbox.length + o.requests.length);
          setLive(inbox.length > 0 || !!o.active_alert);
        } catch {
          // The card still works without the badge.
        }
      })();
      return () => {
        off = true;
      };
    }, [user]),
  );

  return (
    <Pressable
      onPress={() => router.push("/sos" as never)}
      accessibilityRole="button"
      accessibilityLabel="SOS emergency"
      style={({ pressed }) => [styles.card, { opacity: pressed ? 0.85 : 1, borderColor: live ? SOS_RED : "rgba(220,38,38,0.35)" }]}
    >
      <View style={styles.icon}>
        <Ionicons name="alert" size={20} color="#fff" />
      </View>
      <View style={{ flex: 1 }}>
        <AppText weight="700" size={15} style={{ color: SOS_RED }}>
          SOS
        </AppText>
        <AppText size={12} muted numberOfLines={1}>
          {live ? "Alert on" : "Emergency help"}
        </AppText>
      </View>
      {badge > 0 ? (
        <View style={styles.badge}>
          <AppText size={11} weight="700" style={{ color: "#fff" }}>
            {badge}
          </AppText>
        </View>
      ) : (
        <Ionicons name="chevron-forward" size={16} color={SOS_RED} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    borderWidth: 1.5,
    backgroundColor: "rgba(220,38,38,0.08)",
  },
  icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: SOS_RED, alignItems: "center", justifyContent: "center" },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    backgroundColor: SOS_RED,
    alignItems: "center",
    justifyContent: "center",
  },
});
