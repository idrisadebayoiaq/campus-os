import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { memo, useState } from "react";
import { Dimensions, Image, Modal, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MediaGallery, type GalleryItem } from "@/src/components/media-gallery";
import { Avatar, AppText } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import {
  REPORT_REASONS,
  canEditPost,
  compactCount,
  emitFeedEvent,
  errorText,
  publicMediaUrl,
  rpc,
  timeAgo,
  type Post,
} from "@/src/lib/community";
import { actionSheet, notify, toast } from "@/src/lib/feedback";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

export const WEB_URL = (process.env.EXPO_PUBLIC_STUDENT_WEB_URL || "https://campusos-stud.vercel.app").replace(/\/$/, "");

const SCREEN_W = Dimensions.get("window").width;
const CONTENT_W = SCREEN_W - 40 - 52;
const TOKEN = /([#@][A-Za-z0-9_]{2,30})/g;

/** Hashtags and @mentions are tappable; everything else is plain text. */
function Body({ text, size = 15, lines }: { text: string; size?: number; lines?: number }) {
  const colors = useTheme();
  if (!text) return null;
  const parts = text.split(TOKEN);
  return (
    <Text numberOfLines={lines} style={{ color: colors.fg, fontSize: size, lineHeight: size * 1.4 }}>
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

function MediaViewer({ items, start, onClose }: { items: GalleryItem[]; start: number; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(start);
  const h = Dimensions.get("window").height;
  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: "#000", justifyContent: "center" }}>
        <MediaGallery items={items} index={index} onIndexChange={setIndex} width={SCREEN_W} height={h * 0.75} placeholderColor="#000" fit="contain" />
        <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close" style={[styles.viewerClose, { top: insets.top + 12 }]}>
          <Ionicons name="close" size={24} color="#fff" />
        </Pressable>
      </View>
    </Modal>
  );
}

function MediaGrid({ media, width = CONTENT_W }: { media: Post["media"]; width?: number }) {
  const colors = useTheme();
  const [open, setOpen] = useState<number | null>(null);
  if (!media.length) return null;
  const items: GalleryItem[] = media
    .map((m) => ({ url: publicMediaUrl("post-media", m.path) ?? "", kind: m.kind }))
    .filter((m) => m.url);
  const one = items.length === 1;
  const first = media[0];
  const ratio = first?.width && first?.height ? Math.min(Math.max(first.height / first.width, 0.56), 1.25) : 0.75;
  return (
    <>
      <View style={[styles.grid, { width }]}>
        {items.map((it, i) => {
          const wide = one || (items.length === 3 && i === 0);
          const w = wide ? width : (width - 4) / 2;
          const h = one ? Math.min(width * ratio, 360) : (width - 4) / 2;
          return (
            <Pressable
              key={it.url}
              onPress={() => setOpen(i)}
              accessibilityLabel={it.kind === "video" ? "Play video" : "Open photo"}
              style={{ width: w, height: wide && !one ? h * 0.75 : h, borderRadius: radii.sm, overflow: "hidden", backgroundColor: colors.soft }}
            >
              {it.kind === "video" ? (
                <View style={[styles.videoPoster]}>
                  <View style={styles.play}>
                    <Ionicons name="play" size={22} color="#fff" />
                  </View>
                </View>
              ) : (
                <Image source={{ uri: it.url }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
              )}
            </Pressable>
          );
        })}
      </View>
      {open !== null ? <MediaViewer items={items} start={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function Quoted({ post }: { post: Post }) {
  const colors = useTheme();
  return (
    <Pressable onPress={() => router.push(`/post/${post.id}` as never)} style={[styles.inner, { borderColor: colors.border }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Avatar label={post.author.name} size={20} uri={post.author.avatar_url} />
        <AppText weight="700" size={13} numberOfLines={1} style={{ flexShrink: 1 }}>
          {post.author.name}
        </AppText>
        <AppText muted size={12}>
          {timeAgo(post.created_at)}
        </AppText>
      </View>
      <Body text={post.body} size={14} lines={6} />
      <MediaGrid media={post.media} width={CONTENT_W - 22} />
    </Pressable>
  );
}

function Unavailable() {
  const colors = useTheme();
  return (
    <View style={[styles.inner, { borderColor: colors.border }]}>
      <AppText muted size={13}>
        This post is unavailable
      </AppText>
    </View>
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
  const isRepost = post.kind === "repost";
  const shown: Post | null = isRepost ? post.inner : post;
  const me = user?.id;

  if (!shown) {
    return (
      <View style={[styles.card, { borderBottomColor: colors.border }]}>
        <View style={styles.repostRow}>
          <Ionicons name="repeat" size={14} color={colors.muted} />
          <AppText muted size={12}>
            {post.author.id === me ? "You reposted" : `${post.author.name} reposted`}
          </AppText>
        </View>
        <View style={{ marginLeft: 52 }}>
          <Unavailable />
        </View>
      </View>
    );
  }

  const target = shown;
  const patchShown = (update: Partial<Post>) => {
    if (isRepost && post.inner) onChange?.({ ...post, inner: { ...post.inner, ...update } });
    else onChange?.({ ...post, ...update });
  };
  const link = `${WEB_URL}/p/${target.id}`;

  async function like() {
    if (busy) return;
    setBusy(true);
    const on = !target.liked;
    patchShown({ liked: on, like_count: Math.max(0, target.like_count + (on ? 1 : -1)) });
    try {
      await rpc("post_toggle_like", { p_post: target.id });
    } catch (e) {
      patchShown({ liked: target.liked, like_count: target.like_count });
      toast.error("Couldn't like that", errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function bookmark() {
    const on = !target.bookmarked;
    patchShown({ bookmarked: on });
    try {
      await rpc("post_toggle_bookmark", { p_post: target.id });
      if (!on) emitFeedEvent({ type: "changed", post: { ...target, bookmarked: false } });
    } catch (e) {
      patchShown({ bookmarked: target.bookmarked });
      toast.error("Couldn't save that", errorText(e));
    }
  }

  function shareIt() {
    void Share.share({ message: `${target.author.name} on CampusOS: ${target.body.slice(0, 120)}\n${link}` });
  }

  async function copyLink() {
    await Clipboard.setStringAsync(link);
    toast.success("Link copied");
  }

  function repostMenu() {
    const shareable = target.audience === "public" || target.is_official;
    if (!shareable && !target.reposted) {
      toast.info("This post can't be reposted");
      return;
    }
    actionSheet("Repost", [
      target.reposted
        ? {
            text: "Undo repost",
            onPress: async () => {
              try {
                await rpc("post_unrepost", { p_post: target.id });
                patchShown({ reposted: false, repost_count: Math.max(0, target.repost_count - 1) });
                if (isRepost && post.author.id === me) onRemoved?.(post.id);
              } catch (e) {
                toast.error("Couldn't undo", errorText(e));
              }
            },
          }
        : {
            text: "Repost",
            onPress: async () => {
              try {
                const created = await rpc<Post>("post_create", { p: { kind: "repost", repost_of: target.id } });
                patchShown({ reposted: true, repost_count: target.repost_count + 1 });
                emitFeedEvent({ type: "created", post: created });
                toast.success("Reposted");
              } catch (e) {
                toast.error("Couldn't repost", errorText(e));
              }
            },
          },
      { text: "Quote", onPress: () => router.push(`/compose?quote=${target.id}` as never) },
    ]);
  }

  function confirmDelete() {
    notify("Delete this post?", "This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await rpc("post_delete", { p_post: target.id });
            onRemoved?.(post.id);
            emitFeedEvent({ type: "removed", id: target.id });
          } catch (e) {
            toast.error("Couldn't delete", errorText(e));
          }
        },
      },
    ]);
  }

  function report() {
    actionSheet(
      "Report post",
      REPORT_REASONS.map((r) => ({
        text: r.label,
        onPress: async () => {
          try {
            await rpc("report_post", { p_post: target.id, p_reason: r.value, p_details: "" });
            toast.success("Report sent", "A moderator will review it.");
          } catch (e) {
            toast.error("Couldn't report", errorText(e));
          }
        },
      })),
    );
  }

  function more() {
    const first = target.author.name.split(" ")[0];
    const mine = target.author.id === me;
    const opts = [
      ...(isRepost && post.author.id === me
        ? [
            {
              text: "Undo repost",
              onPress: async () => {
                try {
                  await rpc("post_unrepost", { p_post: target.id });
                  onRemoved?.(post.id);
                  emitFeedEvent({ type: "removed", id: post.id });
                } catch (e) {
                  toast.error("Couldn't undo", errorText(e));
                }
              },
            },
          ]
        : []),
      ...(canEditPost(target, me) ? [{ text: "Edit", onPress: () => router.push(`/compose?edit=${target.id}` as never) }] : []),
      { text: "Share", onPress: shareIt },
      { text: "Copy link", onPress: () => void copyLink() },
      ...(mine
        ? [{ text: "Delete", style: "destructive" as const, onPress: confirmDelete }]
        : [
            { text: "Report", onPress: report },
            {
              text: `Mute ${first}`,
              onPress: async () => {
                try {
                  await rpc("mute_user", { p_user: target.author.id, p_on: true });
                  onRemoved?.(post.id);
                  toast.success("Muted", `You won't see ${first}'s posts.`);
                } catch (e) {
                  toast.error("Couldn't mute", errorText(e));
                }
              },
            },
            {
              text: `Block ${first}`,
              style: "destructive" as const,
              onPress: () =>
                notify(`Block ${first}?`, "You won't see each other's posts or messages.", [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Block",
                    style: "destructive",
                    onPress: async () => {
                      try {
                        await rpc("block_user", { p_user: target.author.id, p_on: true });
                        onRemoved?.(post.id);
                        toast.success("Blocked");
                      } catch (e) {
                        toast.error("Couldn't block", errorText(e));
                      }
                    },
                  },
                ]),
            },
          ]),
    ];
    actionSheet("Post", opts);
  }

  const author = target.author;
  const openAuthor = () => router.push(`/people/${author.id}` as never);
  return (
    <Pressable
      disabled={detail}
      onPress={() => router.push(`/post/${target.id}` as never)}
      style={[styles.card, { borderBottomColor: colors.border }]}
    >
      {isRepost ? (
        <View style={styles.repostRow}>
          <Ionicons name="repeat" size={14} color={colors.muted} />
          <AppText muted size={12} numberOfLines={1}>
            {post.author.id === me ? "You reposted" : `${post.author.name} reposted`}
          </AppText>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Pressable onPress={openAuthor} accessibilityLabel={author.name}>
          <Avatar label={author.name} size={40} uri={author.avatar_url} />
        </Pressable>
        <View style={{ flex: 1, gap: 6 }}>
          <View style={styles.head}>
            <Pressable onPress={openAuthor} style={{ flexShrink: 1 }}>
              <AppText weight="700" numberOfLines={1}>
                {author.name}
              </AppText>
            </Pressable>
            {target.is_official ? (
              <Ionicons name="checkmark-circle" size={15} color={colors.accent} accessibilityLabel="Official" />
            ) : author.label ? (
              <View style={[styles.badge, { backgroundColor: colors.soft }]}>
                <AppText size={10} weight="700">
                  {author.label}
                </AppText>
              </View>
            ) : null}
            <AppText muted size={12} numberOfLines={1} style={{ flexShrink: 2 }}>
              {author.handle ? `@${author.handle} · ` : ""}
              {timeAgo(target.created_at)}
              {target.edited_at ? " · edited" : ""}
            </AppText>
            <View style={{ flex: 1 }} />
            <Pressable hitSlop={12} onPress={more} accessibilityLabel="More options">
              <Ionicons name="ellipsis-horizontal" size={18} color={colors.muted} />
            </Pressable>
          </View>
          {target.status === "pending" ? (
            <View style={[styles.badge, { backgroundColor: colors.soft, alignSelf: "flex-start" }]}>
              <AppText size={11} weight="600" style={{ color: colors.warn }}>
                Pending review
              </AppText>
            </View>
          ) : null}
          <Body text={target.body} size={detail ? 17 : 15} lines={detail ? undefined : 12} />
          <MediaGrid media={target.media} />
          {target.kind === "quote" ? target.inner ? <Quoted post={target.inner} /> : <Unavailable /> : null}
          <View style={styles.actions}>
            <Action icon="chatbubble-outline" label="Reply" count={target.reply_count} onPress={() => router.push(`/post/${target.id}` as never)} />
            <Action icon="repeat" label="Repost" count={target.repost_count + target.quote_count} active={target.reposted} activeColor={colors.success} onPress={repostMenu} />
            <Action
              icon={target.liked ? "heart" : "heart-outline"}
              label="Like"
              count={target.like_count}
              active={target.liked}
              activeColor="#e11d48"
              onPress={like}
            />
            <Action icon={target.bookmarked ? "bookmark" : "bookmark-outline"} label="Save" active={target.bookmarked} onPress={bookmark} />
            <Action icon="share-social-outline" label="Share" onPress={shareIt} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}

function Action({
  icon,
  label,
  count,
  active,
  activeColor,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  count?: number;
  active?: boolean;
  activeColor?: string;
  onPress: () => void;
}) {
  const colors = useTheme();
  const tint = active ? (activeColor ?? colors.accent) : colors.muted;
  return (
    <Pressable onPress={onPress} hitSlop={8} style={styles.action} accessibilityLabel={label}>
      <Ionicons name={icon} size={18} color={tint} />
      {count !== undefined ? (
        <AppText size={12} style={{ color: tint, minWidth: 14 }}>
          {count ? compactCount(count) : ""}
        </AppText>
      ) : null}
    </Pressable>
  );
}

export const PostCard = memo(PostCardBase);

const styles = StyleSheet.create({
  card: { paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  repostRow: { flexDirection: "row", alignItems: "center", gap: 6, marginLeft: 52 },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  videoPoster: { flex: 1, backgroundColor: "#1a1428", alignItems: "center", justifyContent: "center" },
  play: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 3,
  },
  inner: { borderWidth: 1, borderRadius: radii.sm, padding: 10, gap: 6 },
  actions: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingRight: 8, marginTop: 4 },
  action: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 40, paddingVertical: 2 },
  viewerClose: {
    position: "absolute",
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
});
