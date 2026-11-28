import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FeedsTab } from "@/src/components/community/feeds-tab";
import { PeopleTab } from "@/src/components/community/people-tab";
import { RoomsTab } from "@/src/components/community/rooms-tab";
import { Segmented } from "@/src/components/page";
import { AppText, TAB_BAR_CLEARANCE } from "@/src/components/ui";
import { useTheme } from "@/src/theme/ThemeProvider";

type Tab = "rooms" | "feeds" | "people";

export default function CommunityScreen() {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>("rooms");

  useEffect(() => {
    if (params.tab === "feeds" || params.tab === "people" || params.tab === "rooms") setTab(params.tab);
  }, [params.tab]);

  const bottom = TAB_BAR_CLEARANCE + Math.max(insets.bottom, 8) + 24;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingHorizontal: 20, gap: 14 }}>
      <View style={styles.head}>
        <View style={{ flex: 1 }}>
          <AppText size={28} weight="700">
            Community
          </AppText>
          <AppText muted size={13}>
            Rooms to learn in, posts and people on campus
          </AppText>
        </View>
        <Pressable
          onPress={() => router.push("/notifications" as never)}
          hitSlop={10}
          style={[styles.iconBtn, { backgroundColor: colors.surface }]}
          accessibilityLabel="Notifications"
        >
          <Ionicons name="notifications-outline" size={20} color={colors.fg} />
        </Pressable>
      </View>

      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: "rooms", label: "Rooms" },
          { value: "feeds", label: "Feeds" },
          { value: "people", label: "People" },
        ]}
      />

      <View style={{ flex: 1 }}>
        {tab === "rooms" ? <RoomsTab bottomPad={bottom} /> : tab === "feeds" ? <FeedsTab bottomPad={bottom} /> : <PeopleTab bottomPad={bottom} />}
      </View>

      {tab === "feeds" ? (
        <Pressable
          onPress={() => router.push("/compose" as never)}
          accessibilityLabel="Write a post"
          style={[styles.fab, { backgroundColor: colors.accent, bottom: bottom - 8 }]}
        >
          <Ionicons name="create-outline" size={24} color={colors.onAccent} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  fab: {
    position: "absolute",
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
});
