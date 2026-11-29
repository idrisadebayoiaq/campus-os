import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { PostCard } from "@/src/components/community/post-card";
import { ScrollChips } from "@/src/components/page";
import { AppText, Button } from "@/src/components/ui";
import { errorText, rpc, type Post } from "@/src/lib/community";
import { useAuth } from "@/src/lib/auth";
import { toast } from "@/src/lib/feedback";
import { recall, remember } from "@/src/lib/screen-cache";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

const FEEDS = [
  { value: "for_you", label: "For you" },
  { value: "following", label: "Following" },
  { value: "official", label: "Official" },
  { value: "bookmarks", label: "Saved" },
];
const PAGE = 20;

type FeedSnapshot = { posts: Post[]; done: boolean };

export function FeedList({
  feed,
  tag,
  user,
  header,
  bottomPad = 120,
  emptyTitle = "Nothing here yet",
  emptyBody = "Be the first to post something.",
}: {
  feed: string;
  tag?: string | null;
  user?: string | null;
  header?: React.ReactElement | null;
  bottomPad?: number;
  emptyTitle?: string;
  emptyBody?: string;
}) {
  const colors = useTheme();
  const { user: me } = useAuth();
  // Remembered per feed, tag and author (memory only) so switching back doesn't show the spinner.
  const snapKey = me ? `feed:${me.id}:${feed}:${tag ?? ""}:${user ?? ""}` : null;
  const snap = recall<FeedSnapshot>(snapKey);
  const [posts, setPosts] = useState<Post[]>(snap?.posts ?? []);
  const [loading, setLoading] = useState(!snap);
  const [refreshing, setRefreshing] = useState(false);
  const [more, setMore] = useState(false);
  const [done, setDone] = useState(snap?.done ?? false);
  const seq = useRef(0);
  const seen = useRef(new Set<string>());

  const load = useCallback(
    async (reset: boolean) => {
      const id = ++seq.current;
      if (reset) {
        if (!recall(snapKey)) setLoading(true);
        seen.current.clear();
      } else setMore(true);
      try {
        const data = await rpc<Post[]>("feed_posts", {
          p_feed: feed,
          p_tag: tag ?? null,
          p_user: user ?? null,
          p_limit: PAGE,
          p_offset: reset ? 0 : posts.length,
        });
        if (id !== seq.current) return;
        setPosts((prev) => (reset ? data : [...prev, ...data.filter((p) => !prev.some((x) => x.id === p.id))]));
        setDone(data.length < PAGE);
        if (reset) remember<FeedSnapshot>(snapKey, { posts: data, done: data.length < PAGE });
      } catch (e) {
        if (id === seq.current) toast.error("Couldn't load posts", errorText(e));
      } finally {
        if (id === seq.current) {
          setLoading(false);
          setMore(false);
          setRefreshing(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feed, tag, user, posts.length, snapKey],
  );

  useEffect(() => {
    // Props can change without a remount (hashtag/profile screens): draw what was seen for them.
    const saved = recall<FeedSnapshot>(snapKey);
    if (saved) {
      setPosts(saved.posts);
      setDone(saved.done);
      setLoading(false);
    }
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed, tag, user]);

  // Count a view once per post when it scrolls into sight.
  const onViewable = useRef(({ viewableItems }: { viewableItems: { item: Post }[] }) => {
    const fresh = viewableItems.map((v) => v.item.id).filter((id) => !seen.current.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => seen.current.add(id));
    void supabase.rpc("record_post_views", { p_posts: fresh });
  });

  return (
    <FlatList
      data={posts}
      keyExtractor={(p) => p.id}
      showsVerticalScrollIndicator={false}
      onViewableItemsChanged={onViewable.current}
      viewabilityConfig={{ itemVisiblePercentThreshold: 60, minimumViewTime: 800 }}
      ListHeaderComponent={header ?? undefined}
      renderItem={({ item }) => (
        <PostCard
          post={item}
          onChange={(next) => setPosts((prev) => prev.map((p) => (p.id === next.id ? next : p)))}
          onRemoved={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
        />
      )}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={colors.fg}
          onRefresh={() => {
            setRefreshing(true);
            void load(true);
          }}
        />
      }
      onEndReachedThreshold={0.6}
      onEndReached={() => {
        if (!loading && !more && !done && posts.length) void load(false);
      }}
      ListEmptyComponent={
        loading ? (
          <ActivityIndicator color={colors.fg} style={{ marginTop: 30 }} />
        ) : (
          <View style={styles.empty}>
            <Ionicons name="chatbubbles-outline" size={40} color={colors.muted} />
            <AppText weight="700" size={17}>
              {emptyTitle}
            </AppText>
            <AppText muted size={13} style={{ textAlign: "center" }}>
              {emptyBody}
            </AppText>
            <Button title="Write a post" compact onPress={() => router.push("/compose" as never)} />
          </View>
        )
      }
      ListFooterComponent={more ? <ActivityIndicator color={colors.fg} style={{ marginVertical: 16 }} /> : undefined}
      contentContainerStyle={{ paddingBottom: bottomPad }}
    />
  );
}

export function FeedsTab({ bottomPad = 130 }: { bottomPad?: number }) {
  const colors = useTheme();
  const [feed, setFeed] = useState("for_you");
  const [tags, setTags] = useState<{ tag: string; uses: number }[]>([]);

  useEffect(() => {
    void rpc<{ tag: string; uses: number }[]>("trending_hashtags", { p_limit: 8 })
      .then((d) => setTags(d ?? []))
      .catch(() => setTags([]));
  }, []);

  const header = (
    <View style={{ gap: 12, paddingBottom: 6 }}>
      <ScrollChips options={FEEDS} value={feed} onChange={setFeed} />
      {feed === "for_you" && tags.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {tags.map((t) => (
            <Pressable
              key={t.tag}
              onPress={() => router.push(`/hashtag/${t.tag}` as never)}
              style={[styles.tag, { backgroundColor: colors.surface }]}
            >
              <AppText size={12} weight="600" style={{ color: colors.accent }}>
                #{t.tag}
              </AppText>
              <AppText size={11} muted>
                {t.uses}
              </AppText>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );

  return (
    <FeedList
      key={feed}
      feed={feed}
      header={header}
      bottomPad={bottomPad}
      emptyTitle={feed === "following" ? "No posts from people you follow" : feed === "bookmarks" ? "Nothing saved yet" : feed === "official" ? "No official posts yet" : "Nothing here yet"}
      emptyBody={feed === "following" ? "Follow people from the People tab to see their posts here." : feed === "bookmarks" ? "Tap the bookmark on a post to keep it here." : "Be the first to post something."}
    />
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: "center", gap: 10, paddingVertical: 40, paddingHorizontal: 20 },
  tag: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
});
