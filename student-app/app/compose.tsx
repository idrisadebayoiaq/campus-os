import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Image, Pressable, TextInput, View } from "react-native";
import { PageShell, Panel, ScrollChips } from "@/src/components/page";
import { Avatar, AppText, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { MediaError, pickFromCamera, pickFromLibrary, type PickedFile } from "@/src/lib/chat-media";
import { REPLY_POLICIES, errorText, rpc, uploadPicked, type Post } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const MAX = 500;

export default function ComposeScreen() {
  const { quote, official } = useLocalSearchParams<{ quote?: string; official?: string }>();
  const colors = useTheme();
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [media, setMedia] = useState<PickedFile[]>([]);
  const [audience, setAudience] = useState<"public" | "school" | "followers">("public");
  const [policy, setPolicy] = useState("everyone");
  const [quoted, setQuoted] = useState<Post | null>(null);
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    if (!quote) return;
    void rpc<{ post: Post }>("post_thread", { p_post: quote })
      .then((r) => setQuoted(r.post))
      .catch(() => setQuoted(null));
  }, [quote]);

  async function add(from: "library" | "camera") {
    try {
      const picked = from === "library" ? await pickFromLibrary() : await pickFromCamera();
      if (!picked.length) return;
      const video = picked.find((p) => p.kind === "video");
      const next = video ? [video] : [...media.filter((m) => m.kind === "image"), ...picked.filter((p) => p.kind === "image")].slice(0, 4);
      setMedia(next);
    } catch (e) {
      toast.error("Couldn't add that", e instanceof MediaError ? e.message : errorText(e));
    }
  }

  async function post() {
    if (!user) return;
    setPosting(true);
    try {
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
          official: official === "1",
        },
      });
      toast.success(created.status === "pending" ? "Sent for approval" : "Posted", created.status === "pending" ? "A moderator will check it first." : undefined);
      router.back();
    } catch (e) {
      toast.error("Couldn't post", errorText(e));
    } finally {
      setPosting(false);
    }
  }

  const left = MAX - text.length;
  const ready = (text.trim().length > 0 || media.length > 0) && left >= 0;

  return (
    <PageShell
      title={quoted ? "Quote post" : "New post"}
      footer={<Button title="Post" onPress={post} loading={posting} disabled={!ready} />}
    >
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Avatar label={user?.email ?? "Me"} size={40} />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={quoted ? "Add your thoughts" : "What is happening on campus?"}
          placeholderTextColor={colors.muted}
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

      {media.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {media.map((m, i) => (
            <View key={m.uri} style={{ width: 96, height: 96, borderRadius: radii.sm, overflow: "hidden", backgroundColor: colors.soft }}>
              <Image source={{ uri: m.uri }} style={{ width: "100%", height: "100%" }} />
              {m.kind === "video" ? (
                <View style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="play-circle" size={30} color="#fff" />
                </View>
              ) : null}
              <Pressable
                onPress={() => setMedia(media.filter((_, j) => j !== i))}
                hitSlop={6}
                style={{ position: "absolute", top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" }}
              >
                <Ionicons name="close" size={14} color="#fff" />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>
        <Pressable onPress={() => add("library")} hitSlop={8} accessibilityLabel="Add photos">
          <Ionicons name="image-outline" size={26} color={colors.accent} />
        </Pressable>
        <Pressable onPress={() => add("camera")} hitSlop={8} accessibilityLabel="Take a photo">
          <Ionicons name="camera-outline" size={26} color={colors.accent} />
        </Pressable>
        <View style={{ flex: 1 }} />
        <AppText size={13} style={{ color: left < 20 ? colors.danger : colors.muted }}>
          {left}
        </AppText>
      </View>

      <View style={{ gap: 8 }}>
        <AppText weight="700" size={14}>
          Who can see it
        </AppText>
        <ScrollChips
          value={audience}
          onChange={(v) => setAudience(v as typeof audience)}
          options={[
            { value: "public", label: "Everyone" },
            { value: "school", label: "My school" },
            { value: "followers", label: "My followers" },
          ]}
        />
        <AppText weight="700" size={14}>
          Who can reply
        </AppText>
        <ScrollChips value={policy} onChange={setPolicy} options={REPLY_POLICIES} />
      </View>
    </PageShell>
  );
}
