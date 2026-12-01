import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { AppText } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { KIND_META, listStudyFeed, type FeedCard } from "@/src/lib/study-feed";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

/** Home carousel of the latest AI tips, topics and questions for the student's course or exams. */
export function StudyFeedCard({ title = "For your course", showScope = false }: { title?: string; showScope?: boolean }) {
  const { user } = useAuth();
  const colors = useTheme();
  const [items, setItems] = useState<FeedCard[]>([]);

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      listStudyFeed(4)
        .then(setItems)
        .catch(() => undefined);
    }, [user]),
  );

  if (!items.length) return null;

  return (
    <View style={{ gap: 8 }}>
      <View style={styles.head}>
        <AppText weight="700" size={15} style={{ flex: 1 }}>
          {title}
        </AppText>
        <Pressable onPress={() => router.push("/study/feed" as Href)} hitSlop={8} accessibilityLabel="See all tips">
          <AppText size={13} weight="600" muted>
            See all
          </AppText>
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}
      >
        {items.map((item) => {
          const meta = KIND_META[item.kind] ?? KIND_META.tip;
          const open = () => router.push(`/study/feed/${item.id}` as Href);
          return (
            <Pressable
              key={item.id}
              onPress={open}
              style={({ pressed }) => [styles.card, { backgroundColor: colors.surface, opacity: pressed ? 0.9 : 1 }]}
            >
              <View style={styles.badgeRow}>
                <View style={[styles.badge, { backgroundColor: colors.accentSoft }]}>
                  <Ionicons name={meta.icon} size={12} color={colors.fg} />
                  <AppText size={11} weight="700">
                    {meta.label}
                  </AppText>
                </View>
                {showScope ? (
                  <AppText muted size={11} weight="600" numberOfLines={1} style={{ flex: 1, textAlign: "right" }}>
                    {item.scope_label}
                  </AppText>
                ) : null}
                {item.saved ? <Ionicons name="bookmark" size={14} color={colors.muted} /> : null}
              </View>
              <AppText weight="700" size={14} numberOfLines={2}>
                {item.title}
              </AppText>
              <AppText muted size={12} numberOfLines={2} style={{ flex: 1 }}>
                {item.summary}
              </AppText>
              <Pressable onPress={open} style={[styles.more, { backgroundColor: colors.accent }]} accessibilityLabel="Learn more">
                <AppText size={12} weight="700" style={{ color: colors.onAccent }}>
                  Learn more
                </AppText>
              </Pressable>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", paddingHorizontal: 20 },
  card: { width: 250, minHeight: 170, borderRadius: radii.md, padding: 14, gap: 6 },
  badgeRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  more: { alignSelf: "flex-start", paddingHorizontal: 14, paddingVertical: 7, borderRadius: radii.pill, marginTop: 4 },
});
