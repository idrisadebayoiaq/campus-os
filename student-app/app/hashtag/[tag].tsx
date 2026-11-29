import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FeedList } from "@/src/components/community/feeds-tab";
import { AppText } from "@/src/components/ui";
import { useTheme } from "@/src/theme/ThemeProvider";

export default function HashtagScreen() {
  const { tag: raw } = useLocalSearchParams<{ tag: string }>();
  const tag = decodeURIComponent(String(raw ?? "")).replace(/^#/, "").toLowerCase();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingHorizontal: 20 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 8 }}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/community"))}
          hitSlop={10}
          accessibilityLabel="Back"
          style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="arrow-back" size={20} color={colors.fg} />
        </Pressable>
        <AppText size={24} weight="700" numberOfLines={1} style={{ flex: 1 }}>
          #{tag}
        </AppText>
      </View>
      <FeedList feed="hashtag" tag={tag} bottomPad={insets.bottom + 40} emptyTitle={`No posts with #${tag} yet`} />
    </View>
  );
}
