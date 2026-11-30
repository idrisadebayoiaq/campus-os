import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { PostCard } from "@/src/components/community/post-card";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button } from "@/src/components/ui";
import { errorText, onFeedEvent, rpc, socialContext, type FeedKind, type Post, type SocialContext } from "@/src/lib/community";
import { useAuth } from "@/src/lib/auth";
import { toast } from "@/src/lib/feedback";
import { recall, remember } from "@/src/lib/screen-cache";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

const PAGE = 20;

type FeedSnapshot = { posts: Post[]; done: boolean };

const replaceIn = (list: Post[], next: Post) =>
  list.map((p) => (p.id === next.id ? next : p.inner?.id === next.id ? { ...p, inner: next } : p));

export function FeedList({
  feed,
  tag,
  user,
  header,
  bottomPad = 120,
  emptyTitle = "No posts yet",
  emptyBody,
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
  const [failed, setFailed] = useState<string | null>(null);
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
        setFailed(null);
      } catch (e) {
        if (id !== seq.current) return;
        if (reset && !posts.length) setFailed(errorText(e));
        else toast.error("Couldn't load posts", errorText(e));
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
    } else setPosts([]);
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed, tag, user]);

  useEffect(() => {
    if (!loading) remember<FeedSnapshot>(snapKey, { posts, done });
  }, [posts, done, loading, snapKey]);

  useEffect(
    () =>
      onFeedEvent((e) => {
        if (e.type === "removed") {
          setPosts((prev) => prev.filter((p) => p.id !== e.id && p.inner?.id !== e.id));
        } else if (e.type === "changed") {
          setPosts((prev) =>
            feed === "bookmarks" && !e.post.bookmarked
              ? prev.filter((p) => p.id !== e.post.id)
              : replaceIn(prev, e.post),
          );
        } else if (e.post.kind !== "reply") {
          const mine = feed === "for_you" || feed === "following" || (feed === "user" && user === me?.id);
          const tagged = feed === "hashtag" && !!tag && e.post.hashtags.includes(tag.toLowerCase());
          if (mine || tagged) setPosts((prev) => (prev.some((p) => p.id === e.post.id) ? prev : [e.post, ...prev]));
        }
      }),
    [feed, tag, user, me?.id],
  );

  // Count a view once per post when it scrolls into sight.
  const onViewable = useRef(({ viewableItems }: { viewableItems: { item: Post }[] }) => {
    const fresh = viewableItems.map((v) => v.item.inner?.id ?? v.item.id).filter((id) => !seen.current.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => seen.current.add(id));
    void supabase.rpc("record_post_views", { p_posts: fresh }).then(() => undefined);
  });

  const canCompose = feed !== "bookmarks" && (feed !== "user" || user === me?.id);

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
        if (!loading && !more && !done && !failed && posts.length) void load(false);
      }}
      ListEmptyComponent={
        loading ? (
          <ActivityIndicator color={colors.fg} style={{ marginTop: 30 }} />
        ) : failed ? (
          <View style={styles.empty}>
            <Ionicons name="cloud-offline-outline" size={36} color={colors.muted} />
            <AppText weight="700" size={16}>
              Couldn&apos;t load posts
            </AppText>
            <Button title="Try again" compact variant="secondary" onPress={() => void load(true)} />
          </View>
        ) : (
          <View style={styles.empty}>
            <Ionicons name="chatbubbles-outline" size={36} color={colors.muted} />
            <AppText weight="700" size={16} style={{ textAlign: "center" }}>
              {emptyTitle}
            </AppText>
            {emptyBody ? (
              <AppText muted size={13} style={{ textAlign: "center" }}>
                {emptyBody}
              </AppText>
            ) : null}
            {canCompose ? <Button title="Write a post" compact onPress={() => router.push("/compose" as never)} /> : null}
          </View>
        )
      }
      ListFooterComponent={more ? <ActivityIndicator color={colors.fg} style={{ marginVertical: 16 }} /> : undefined}
      contentContainerStyle={{ paddingBottom: bottomPad }}
    />
  );
}

const EMPTY: Record<FeedKind, string> = {
  for_you: "No posts yet",
  following: "Follow people to see their posts",
  school: "No posts from your school yet",
  official: "No official posts yet",
  bookmarks: "Nothing saved yet",
};

export function FeedsTab({ bottomPad = 130 }: { bottomPad?: number }) {
  const colors = useTheme();
  const { user } = useAuth();
  const [feed, setFeedState] = useState<FeedKind>(() => recall<FeedKind>("feedtab:kind") ?? "for_you");
  const [tags, setTags] = useState<{ tag: string; uses: number }[]>([]);
  const [ctx, setCtx] = useState<SocialContext | null>(null);

  const setFeed = (f: FeedKind) => {
    remember("feedtab:kind", f);
    setFeedState(f);
  };

  useEffect(() => {
    void rpc<{ tag: string; uses: number }[]>("trending_hashtags", { p_limit: 10 })
      .then((d) => setTags(d ?? []))
      .catch(() => setTags([]));
    if (user) void socialContext(user.id).then(setCtx).catch(() => setCtx(null));
  }, [user]);

  const options: { value: FeedKind; label: string }[] = [
    { value: "for_you", label: "For you" },
    { value: "following", label: "Following" },
    ...(ctx?.institution_id ? [{ value: "school" as const, label: ctx.school_name ?? "My school" }] : []),
    { value: "official", label: "Official" },
    { value: "bookmarks", label: "Saved" },
  ];

  const note = ctx?.restricted_until
    ? `You can post again ${new Date(ctx.restricted_until).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}`
    : ctx && !ctx.posting_enabled
      ? "Posting is off for your school"
      : null;

  const header = (
    <View style={{ gap: 10, paddingBottom: 6 }}>
      <View style={styles.bar}>
        <Select compact title="Show" value={feed} options={options} onChange={setFeed} />
        {feed === "for_you" && tags.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 6, paddingRight: 4 }}>
            {tags.map((t) => (
              <Pressable
                key={t.tag}
                onPress={() => router.push(`/hashtag/${t.tag}` as never)}
                style={[styles.tag, { backgroundColor: colors.surface }]}
              >
                <AppText size={12} weight="600" style={{ color: colors.accent }}>
                  #{t.tag}
                </AppText>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
      </View>
      {note ? (
        <AppText size={12} style={{ color: colors.warn }}>
          {note}
        </AppText>
      ) : null}
    </View>
  );

  return <FeedList key={feed} feed={feed} header={header} bottomPad={bottomPad} emptyTitle={EMPTY[feed]} />;
}

const styles = StyleSheet.create({
  empty: { alignItems: "center", gap: 10, paddingVertical: 40, paddingHorizontal: 20 },
  bar: { flexDirection: "row", alignItems: "center", gap: 8 },
  tag: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999 },
});
