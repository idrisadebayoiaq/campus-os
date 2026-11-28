import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { memo, useState } from "react";
import { Dimensions, Image, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { Avatar, AppText } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { errorText, publicMediaUrl, rpc, timeAgo, type Post } from "@/src/lib/community";
import { actionSheet, notify, toast } from "@/src/lib/feedback";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

export const WEB_URL = (process.env.EXPO_PUBLIC_STUDENT_WEB_URL || "https://campusos-app.vercel.app").replace(/\/$/, "");

const SCREEN_W = Dimensions.get("window").width;

/** Hashtags and @mentions are tinted; everything else is plain text. */
function Body({ text, size = 15 }: { text: string; size?: number }) {
  const colors = useTheme();
  if (!text) return null;
  const parts = text.split(/([#@][A-Za-z0-9_]{2,30})/g);
  return (
    <Text style={{ color: colors.fg, fontSize: size, lineHeight: size * 1.4 }}>
      {parts.map((p, i) =>
        /^[#@][A-Za-z0-9_]{2,30}$/.test(p) ? (
          <Text
            key={i}
            style={{ color: colors.accent, fontWeight: "600" }}
            onPress={() => router.push((p.startsWith("#") ? `/hashtag/${p.slice(1).toLowerCase()}` : `/people/handle/${p.slice(1).toLowerCase()}`) as never)}
          >
            {p}
          </Text>
        ) : (
          p
        ),
      )}
    </Text>
  );
}

function MediaGrid({ media }: { media: Post["media"] }) {
  const colors = useTheme();
  if (!media.length) return null;
  const w = SCREEN_W - 40 - 52;
  const urls = media.map((m) => publicMediaUrl("post-media", m.path)).filter(Boolean) as string[];
  const one = urls.length === 1;
  return (
    <View style={[styles.grid, { width: w }]}>
      {urls.map((u, i) => (
        <View
          key={u}
          style={{
            width: one ? w : (w - 4) / 2,
            height: one ? Math.min(w * 0.75, 320) : (w - 4) / 2,
            borderRadius: radii.sm,
            overflow: "hidden",
            backgroundColor: colors.soft,
          }}
        >
          <Image source={{ uri: u }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
          {media[i]?.kind === "video" ? (
            <View style={styles.play}>
              <Ionicons name="play" size={22} color="#fff" />
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function Inner({ post }: { post: Post }) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={() => router.push(`/post/${post.id}` as never)}
      style={[styles.inner, { borderColor: colors.border }]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Avatar label={post.author.name} size={20} uri={post.author.avatar_url} />
        <AppText weight="700" size={13}>
          {post.author.name}
        </AppText>
        <AppText muted size={12}>
          {post.author.handle ? `@${post.author.handle}` : ""} · {timeAgo(post.created_at)}
        </AppText>
      </View>
      <Body text={post.body} size={14} />
      <MediaGrid media={post.media} />
    </Pressable>
  );
}

function PostCardBase({
  post,
  onChange,
  onRemoved,
  detail,
}: {
  post: Post;
  onChange?: (p: Post) => void;
  onRemoved?: (id: string) => void;
  detail?: boolean;
}) {
  const colors = useTheme();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const isRepost = post.kind === "repost" && post.inner;
  const shown = isRepost ? (post.inner as Post) : post;

  const patch = (next: Partial<Post>) => onChange?.({ ...post, ...next });

  async function like() {
    if (busy) return;
    setBusy(true);
    const on = !shown.liked;
    const base = isRepost ? (post.inner as Post) : post;
    const update = { liked: on, like_count: Math.max(0, base.like_count + (on ? 1 : -1)) };
    if (isRepost) patch({ inner: { ...base, ...update } });
    else patch(update);
    try {
      await rpc("post_toggle_like", { p_post: shown.id });
    } catch (e) {
      toast.error("Couldn't like that", errorText(e));
      if (isRepost) patch({ inner: base });
      else patch({ liked: !on, like_count: base.like_count });
    } finally {
      setBusy(false);
    }
  }

  async function bookmark() {
    const on = !shown.bookmarked;
    if (isRepost) patch({ inner: { ...(post.inner as Post), bookmarked: on } });
    else patch({ bookmarked: on });
    try {
      await rpc("post_toggle_bookmark", { p_post: shown.id });
      toast.success(on ? "Saved" : "Removed from saved");
    } catch (e) {
      toast.error("Couldn't save that", errorText(e));
    }
  }

  function shareIt() {
    void Share.share({ message: `${shown.author.name} on CampusOS: ${shown.body.slice(0, 120)}\n${WEB_URL}/p/${shown.id}` });
  }

  function repostMenu() {
    actionSheet("Share this post", [
      shown.reposted
        ? {
            text: "Undo repost",
            onPress: async () => {
              try {
                await rpc("post_unrepost", { p_post: shown.id });
                patch({ reposted: false, repost_count: Math.max(0, shown.repost_count - 1) });
              } catch (e) {
                toast.error("Couldn't undo", errorText(e));
              }
            },
          }
        : {
            text: "Repost",
            onPress: async () => {
              try {
                await rpc("post_create", { p: { kind: "repost", repost_of: shown.id } });
                patch({ reposted: true, repost_count: shown.repost_count + 1 });
                toast.success("Reposted");
              } catch (e) {
                toast.error("Couldn't repost", errorText(e));
              }
            },
          },
      { text: "Quote", onPress: () => router.push(`/compose?quote=${shown.id}` as never) },
      { text: "Copy link", onPress: shareIt },
    ]);
  }

  function more() {
    const mine = shown.author.id === user?.id || post.author.id === user?.id;
    const opts = [
      { text: "Share", onPress: shareIt },
      ...(mine
        ? [
            {
              text: "Delete",
              style: "destructive" as const,
              onPress: () =>
                notify("Delete this post?", "This cannot be undone.", [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Delete",
                    style: "destructive",
                    onPress: async () => {
                      try {
                        await rpc("post_delete", { p_post: shown.id });
                        onRemoved?.(post.id);
                      } catch (e) {
                        toast.error("Couldn't delete", errorText(e));
                      }
                    },
                  },
                ]),
            },
          ]
        : [
            {
              text: "Report",
              onPress: () =>
                actionSheet(
                  "Why are you reporting this?",
                  ["Spam", "Abuse or bullying", "Fake or scam", "Inappropriate", "Other"].map((r) => ({
                    text: r,
                    onPress: async () => {
                      try {
                        await rpc("report_post", { p_post: shown.id, p_reason: r.toLowerCase() });
                        toast.success("Thanks", "Our team will take a look.");
                      } catch (e) {
                        toast.error("Couldn't report", errorText(e));
                      }
                    },
                  })),
                ),
            },
            {
              text: `Mute ${shown.author.name.split(" ")[0]}`,
              onPress: async () => {
                try {
                  await rpc("mute_user", { p_user: shown.author.id, p_on: true });
                  onRemoved?.(post.id);
                  toast.success("Muted", "You won't see their posts.");
                } catch (e) {
                  toast.error("Couldn't mute", errorText(e));
                }
              },
            },
            {
              text: `Block ${shown.author.name.split(" ")[0]}`,
              style: "destructive" as const,
              onPress: async () => {
                try {
                  await rpc("block_user", { p_user: shown.author.id, p_on: true });
                  onRemoved?.(post.id);
                  toast.success("Blocked");
                } catch (e) {
                  toast.error("Couldn't block", errorText(e));
                }
              },
            },
          ]),
    ];
    actionSheet("Post", opts);
  }

  const author = shown.author;
  return (
    <Pressable
      disabled={detail}
      onPress={() => router.push(`/post/${shown.id}` as never)}
      style={[styles.card, { borderBottomColor: colors.border }]}
    >
      {isRepost ? (
        <View style={styles.repostRow}>
          <Ionicons name="repeat" size={14} color={colors.muted} />
          <AppText muted size={12}>
            {post.author.name} reposted
          </AppText>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Pressable onPress={() => router.push(`/people/${author.id}` as never)}>
          <Avatar label={author.name} size={40} uri={author.avatar_url} />
        </Pressable>
        <View style={{ flex: 1, gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Pressable onPress={() => router.push(`/people/${author.id}` as never)} style={{ flexShrink: 1 }}>
              <AppText weight="700" numberOfLines={1}>
                {author.name}
              </AppText>
            </Pressable>
            {shown.is_official ? (
              <View style={[styles.official, { backgroundColor: colors.accentSoft }]}>
                <Ionicons name="checkmark-circle" size={12} color={colors.fg} />
                <AppText size={10} weight="700">
                  Official
                </AppText>
              </View>
            ) : author.label ? (
              <AppText size={11} muted numberOfLines={1} style={{ flexShrink: 1 }}>
                {author.label}
              </AppText>
            ) : null}
            <AppText muted size={12} numberOfLines={1}>
              {author.handle ? `@${author.handle} · ` : ""}
              {timeAgo(shown.created_at)}
            </AppText>
            <View style={{ flex: 1 }} />
            <Pressable hitSlop={10} onPress={more}>
              <Ionicons name="ellipsis-horizontal" size={18} color={colors.muted} />
            </Pressable>
          </View>
          {shown.status === "pending" ? (
            <AppText size={12} style={{ color: colors.warn }}>
              Waiting for a moderator to approve this post
            </AppText>
          ) : null}
          <Body text={shown.body} size={detail ? 17 : 15} />
          <MediaGrid media={shown.media} />
          {shown.inner && shown.kind === "quote" ? <Inner post={shown.inner} /> : null}
          <View style={styles.actions}>
            <Action icon="chatbubble-outline" count={shown.reply_count} onPress={() => router.push(`/post/${shown.id}` as never)} />
            <Action
              icon="repeat"
              count={shown.repost_count + shown.quote_count}
              active={shown.reposted}
              onPress={repostMenu}
            />
            <Action icon={shown.liked ? "heart" : "heart-outline"} count={shown.like_count} active={shown.liked} activeColor="#e11d48" onPress={like} />
            <Action icon={shown.bookmarked ? "bookmark" : "bookmark-outline"} active={shown.bookmarked} onPress={bookmark} />
            <Action icon="share-outline" onPress={shareIt} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}

function Action({
  icon,
  count,
  active,
  activeColor,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  count?: number;
  active?: boolean;
  activeColor?: string;
  onPress: () => void;
}) {
  const colors = useTheme();
  const tint = active ? (activeColor ?? colors.accent) : colors.muted;
  return (
    <Pressable onPress={onPress} hitSlop={8} style={styles.action}>
      <Ionicons name={icon} size={18} color={tint} />
      {count ? (
        <AppText size={12} style={{ color: tint }}>
          {count}
        </AppText>
      ) : null}
    </Pressable>
  );
}

export const PostCard = memo(PostCardBase);

const styles = StyleSheet.create({
  card: { paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  repostRow: { flexDirection: "row", alignItems: "center", gap: 6, marginLeft: 52 },
  official: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  play: {
    position: "absolute",
    top: "50%",
    left: "50%",
    marginLeft: -20,
    marginTop: -20,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
  },
  inner: { borderWidth: 1, borderRadius: radii.sm, padding: 10, gap: 6 },
  actions: { flexDirection: "row", justifyContent: "space-between", paddingRight: 24, marginTop: 2 },
  action: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 36 },
});
