import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Image, Pressable, TextInput, View } from "react-native";
import { Notice, PageShell, Panel } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { Avatar, AppText, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { MediaError, pickFromCamera, pickFromLibrary, type PickedFile } from "@/src/lib/chat-media";
import {
  AUDIENCES,
  REPLY_POLICIES,
  canEditPost,
  emitFeedEvent,
  errorText,
  publicMediaUrl,
  rpc,
  socialContext,
  uploadPicked,
  type Person,
  type Post,
  type SocialContext,
} from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const MAX = 500;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

export default function ComposeScreen() {
  const { quote, edit } = useLocalSearchParams<{ quote?: string; edit?: string }>();
  const colors = useTheme();
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [media, setMedia] = useState<PickedFile[]>([]);
  const [audience, setAudience] = useState("public");
  const [policy, setPolicy] = useState("everyone");
  const [as, setAs] = useState<"me" | "official">("me");
  const [quoted, setQuoted] = useState<Post | null>(null);
  const [editing, setEditing] = useState<Post | null>(null);
  const [me, setMe] = useState<Pick<Person, "name" | "avatar_url"> | null>(null);
  const [ctx, setCtx] = useState<SocialContext | null>(null);
  const [loading, setLoading] = useState(!!edit);
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    if (!user) return;
    void socialContext(user.id, true).then(setCtx).catch(() => setCtx(null));
    void rpc<Person>("my_social_profile")
      .then((p) => setMe({ name: p.name, avatar_url: p.avatar_url }))
      .catch(() => setMe(null));
  }, [user]);

  useEffect(() => {
    if (!quote) return;
    void rpc<{ post: Post }>("post_thread", { p_post: quote })
      .then((r) => setQuoted(r.post))
      .catch((e) => toast.error("Couldn't load that post", errorText(e)));
  }, [quote]);

  useEffect(() => {
    if (!edit) return;
    void rpc<{ post: Post }>("post_thread", { p_post: edit })
      .then((r) => {
        if (!canEditPost(r.post, user?.id)) {
          toast.error("This post can't be edited anymore");
          router.back();
          return;
        }
        setEditing(r.post);
        setText(r.post.body);
      })
      .catch((e) => {
        toast.error("Couldn't load that post", errorText(e));
        router.back();
      })
      .finally(() => setLoading(false));
  }, [edit, user?.id]);

  async function add(from: "library" | "camera") {
    try {
      const picked = from === "library" ? await pickFromLibrary() : await pickFromCamera();
      if (!picked.length) return;
      const video = picked.find((p) => p.kind === "video");
      if (video && (video.size ?? 0) > MAX_VIDEO_BYTES) {
        toast.error("Video is too large", "Pick one under 50 MB.");
        return;
      }
      const images = [...media.filter((m) => m.kind === "image"), ...picked.filter((p) => p.kind === "image")];
      const next = video ? [video] : images.slice(0, 4);
      if ((video && picked.length > 1) || images.length > 4 || (video && media.length)) toast.info("Up to 4 photos or 1 video");
      setMedia(next);
    } catch (e) {
      toast.error("Couldn't add that", e instanceof MediaError ? e.message : errorText(e));
    }
  }

  async function submit() {
    if (!user) return;
    setPosting(true);
    try {
      if (editing) {
        const updated = await rpc<Post>("post_edit", { p_post: editing.id, p_body: text.trim() });
        emitFeedEvent({ type: "changed", post: updated });
        toast.success("Saved");
        router.back();
        return;
      }
      const uploaded: { kind: string; path: string; width: number | null; height: number | null; duration_ms: number | null }[] = [];
      for (const f of media) {
        const path = await uploadPicked("post-media", user.id, f);
        uploaded.push({ kind: f.kind === "video" ? "video" : "image", path, width: f.width ?? null, height: f.height ?? null, duration_ms: f.durationMs ?? null });
      }
      const created = await rpc<Post>("post_create", {
        p: {
          kind: quoted ? "quote" : "post",
          body: text.trim(),
          quote_of: quoted?.id ?? null,
          audience,
          reply_policy: policy,
          media: uploaded,
          official: as === "official",
          official_institution_id: as === "official" ? ctx?.official_institution_id ?? null : null,
        },
      });
      emitFeedEvent({ type: "created", post: created });
      toast.success(created.status === "pending" ? "Sent for review" : "Posted");
      router.back();
    } catch (e) {
      toast.error(editing ? "Couldn't save" : "Couldn't post", errorText(e));
    } finally {
      setPosting(false);
    }
  }

  const left = MAX - text.length;
  const blocked = !editing && as === "me" && (!!ctx?.restricted_until || ctx?.posting_enabled === false);
  const hasMedia = media.length > 0 || (editing?.media.length ?? 0) > 0;
  const ready = !blocked && left >= 0 && (text.trim().length > 0 || hasMedia || editing?.kind === "quote");

  const audiences = AUDIENCES.filter((a) => (a.value === "school" ? !!ctx?.institution_id : true)).filter((a) =>
    ctx?.space === "prep" ? a.value === "public" : true,
  );

  return (
    <PageShell
      title={editing ? "Edit post" : quoted ? "Quote" : "New post"}
      loading={loading}
      footer={<Button title={editing ? "Save" : "Post"} onPress={submit} loading={posting} disabled={!ready} />}
    >
      {blocked ? (
        <Notice tone="warn">
          {ctx?.restricted_until
            ? `You can post again ${new Date(ctx.restricted_until).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}.`
            : "Posting is off for your school."}
        </Notice>
      ) : null}

      <View style={{ flexDirection: "row", gap: 12 }}>
        <Avatar label={me?.name ?? "Me"} size={40} uri={me?.avatar_url} />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={quoted ? "Add your thoughts" : "What's happening?"}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          multiline
          autoFocus
          maxLength={MAX + 40}
          style={{ flex: 1, minHeight: 120, color: colors.fg, fontSize: 17, textAlignVertical: "top" }}
        />
      </View>

      {quoted ? (
        <Panel>
          <AppText weight="700" size={13}>
            {quoted.author.name}
          </AppText>
          <AppText size={14} numberOfLines={4}>
            {quoted.body}
          </AppText>
        </Panel>
      ) : null}

      {editing?.media.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {editing.media.map((m) => (
            <View key={m.path} style={{ width: 72, height: 72, borderRadius: radii.sm, overflow: "hidden", backgroundColor: colors.soft }}>
              {m.kind === "image" ? <Image source={{ uri: publicMediaUrl("post-media", m.path) ?? undefined }} style={{ width: "100%", height: "100%" }} /> : null}
            </View>
          ))}
        </View>
      ) : null}

      {media.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {media.map((m, i) => (
            <View key={m.uri} style={{ width: 96, height: 96, borderRadius: radii.sm, overflow: "hidden", backgroundColor: colors.soft }}>
              {m.kind === "image" ? <Image source={{ uri: m.uri }} style={{ width: "100%", height: "100%" }} /> : null}
              {m.kind === "video" ? (
                <View style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center", backgroundColor: "#1a1428" }}>
                  <Ionicons name="play-circle" size={30} color="#fff" />
                </View>
              ) : null}
              <Pressable
                onPress={() => setMedia(media.filter((_, j) => j !== i))}
                hitSlop={6}
                accessibilityLabel="Remove"
                style={{ position: "absolute", top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" }}
              >
                <Ionicons name="close" size={14} color="#fff" />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>
        {!editing ? (
          <>
            <Pressable onPress={() => add("library")} hitSlop={8} accessibilityLabel="Add photos or a video">
              <Ionicons name="image-outline" size={26} color={colors.accent} />
            </Pressable>
            <Pressable onPress={() => add("camera")} hitSlop={8} accessibilityLabel="Use camera">
              <Ionicons name="camera-outline" size={26} color={colors.accent} />
            </Pressable>
          </>
        ) : null}
        <View style={{ flex: 1 }} />
        <AppText size={13} style={{ color: left < 20 ? colors.danger : colors.muted }}>
          {left}
        </AppText>
      </View>

      {!editing ? (
        <View style={{ gap: 12 }}>
          {ctx?.can_post_official ? (
            <Select
              label="Post as"
              value={as}
              onChange={setAs}
              options={[
                { value: "me", label: "Me" },
                { value: "official", label: "Official", sub: "Shown with an official badge" },
              ]}
            />
          ) : null}
          {as === "me" && audiences.length > 1 ? (
            <Select label="Who can see" title="Who can see this" value={audience} onChange={setAudience} options={audiences} />
          ) : null}
          <Select label="Who can reply" value={policy} onChange={setPolicy} options={REPLY_POLICIES} />
          {ctx?.require_approval && as === "me" ? (
            <AppText muted size={12}>
              Your school reviews posts before they show.
            </AppText>
          ) : null}
        </View>
      ) : null}
    </PageShell>
  );
}
