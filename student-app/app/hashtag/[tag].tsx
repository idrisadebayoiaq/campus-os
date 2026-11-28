import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FeedList } from "@/src/components/community/feeds-tab";
import { AppText } from "@/src/components/ui";
import { useTheme } from "@/src/theme/ThemeProvider";

export default function HashtagScreen() {
  const { tag } = useLocalSearchParams<{ tag: string }>();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingHorizontal: 20 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 8 }}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/community"))}
          hitSlop={10}
          style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="arrow-back" size={20} color={colors.fg} />
        </Pressable>
        <View>
          <AppText size={24} weight="700">
            #{tag}
          </AppText>
          <AppText muted size={13}>
            Posts with this hashtag
          </AppText>
        </View>
      </View>
      <FeedList feed="hashtag" tag={String(tag)} bottomPad={insets.bottom + 40} emptyTitle="No posts yet" emptyBody="Be the first to use this hashtag." />
    </View>
  );
}
