import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FeedList } from "@/src/components/community/feeds-tab";
import { Notice, Pill } from "@/src/components/page";
import { Avatar, AppText, Button, Input } from "@/src/components/ui";
import { errorText, rpc, type Person } from "@/src/lib/community";
import { actionSheet, notify, toast } from "@/src/lib/feedback";
import { useTheme } from "@/src/theme/ThemeProvider";

export default function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [p, setP] = useState<Person | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [firstMessage, setFirstMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await rpc<Person>("social_profile", { p_user: id });
      setP(r);
      setError(null);
    } catch (e) {
      setError(errorText(e, "This profile is not available."));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
      await load();
    } catch (e) {
      toast.error("Couldn't do that", errorText(e));
    } finally {
      setBusy(null);
    }
  };

  async function message() {
    if (!p) return;
    if (p.can_message === "ok") {
      setBusy("msg");
      try {
        const cid = await rpc<string>("start_direct_chat", { p_peer: p.id });
        router.push(`/inbox/${cid}` as never);
      } catch (e) {
        toast.error("Couldn't open the chat", errorText(e));
      } finally {
        setBusy(null);
      }
    } else if (p.can_message === "request") {
      setRequesting(true);
    }
  }

  async function sendRequest() {
    if (!p || !firstMessage.trim()) return;
    await act("req", async () => {
      await rpc("send_message_request", { p_peer: p.id, p_body: firstMessage.trim() });
      setRequesting(false);
      setFirstMessage("");
      toast.success("Request sent", `${p.name.split(" ")[0]} can accept it from their message requests.`);
    });
  }

  function menu() {
    if (!p) return;
    actionSheet(p.name, [
      { text: p.muted ? "Unmute posts" : "Mute posts", onPress: () => void act("mute", () => rpc("mute_user", { p_user: p.id, p_on: !p.muted })) },
      {
        text: "Block",
        style: "destructive",
        onPress: () =>
          notify(`Block ${p.name}?`, "They won't be able to see your posts or message you.", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Block",
              style: "destructive",
              onPress: async () => {
                try {
                  await rpc("block_user", { p_user: p.id, p_on: true });
                  router.back();
                } catch (e) {
                  Alert.alert("Couldn't block", errorText(e));
                }
              },
            },
          ]),
      },
    ]);
  }

  const header = p ? (
    <View style={{ gap: 14, paddingBottom: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <Avatar label={p.name} size={72} uri={p.avatar_url} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText size={22} weight="700" numberOfLines={2}>
            {p.name}
          </AppText>
          <AppText muted>{p.handle ? `@${p.handle}` : ""}</AppText>
          {p.label ? <Pill label={p.label} /> : null}
        </View>
      </View>
      {p.headline ? <AppText weight="600">{p.headline}</AppText> : null}
      {p.bio ? <AppText size={14}>{p.bio}</AppText> : null}
      {p.school ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Ionicons name="school-outline" size={15} color={colors.muted} />
          <AppText muted size={13}>
            {p.school}
            {p.department ? ` · ${p.department}` : ""}
          </AppText>
        </View>
      ) : null}
      {p.interests?.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {p.interests.map((i) => (
            <Pill key={i} label={i} />
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 22 }}>
        <AppText size={14}>
          <AppText weight="700">{p.posts_count}</AppText> posts
        </AppText>
        <AppText size={14}>
          <AppText weight="700">{p.followers_count}</AppText> followers
        </AppText>
        <AppText size={14}>
          <AppText weight="700">{p.following_count}</AppText> following
        </AppText>
      </View>

      {p.is_me ? (
        <Button title="Edit profile and privacy" variant="secondary" compact onPress={() => router.push("/people/me" as never)} />
      ) : (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button
              title={p.following ? "Following" : p.follows_me ? "Follow back" : "Follow"}
              variant={p.following ? "secondary" : "primary"}
              compact
              loading={busy === "follow"}
              onPress={() => void act("follow", () => rpc("follow_user", { p_user: p.id, p_on: !p.following }))}
              style={{ flex: 1 }}
            />
            {p.connection === "accepted" ? (
              <Button
                title="Connected"
                variant="secondary"
                compact
                onPress={() => notify("Remove connection?", undefined, [{ text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => void act("conn", () => rpc("remove_connection", { p_user: p.id })) }])}
                style={{ flex: 1 }}
              />
            ) : p.connection === "pending" && p.connection_requested_by_me ? (
              <Button title="Requested" variant="secondary" compact disabled style={{ flex: 1 }} />
            ) : p.connection === "pending" ? (
              <Button title="Accept request" compact onPress={() => void act("conn", () => rpc("respond_connection", { p_user: p.id, p_accept: true }))} style={{ flex: 1 }} />
            ) : (
              <Button title="Connect" variant="secondary" compact loading={busy === "conn"} onPress={() => void act("conn", () => rpc("connect_user", { p_user: p.id }))} style={{ flex: 1 }} />
            )}
          </View>
          {p.can_message !== "blocked" ? (
            <Button title={p.can_message === "ok" ? "Message" : "Send message request"} variant="secondary" compact loading={busy === "msg"} onPress={message} />
          ) : (
            <Notice icon="chatbubble-outline">This person is not taking messages.</Notice>
          )}
          {requesting ? (
            <View style={{ gap: 8 }}>
              <Input value={firstMessage} onChangeText={setFirstMessage} placeholder="Say hello. They choose whether to reply." maxLength={500} multiline />
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button title="Cancel" variant="ghost" compact onPress={() => setRequesting(false)} style={{ flex: 1 }} />
                <Button title="Send request" compact loading={busy === "req"} onPress={sendRequest} disabled={!firstMessage.trim()} style={{ flex: 1 }} />
              </View>
            </View>
          ) : null}
        </View>
      )}
      <AppText weight="700" size={17} style={{ marginTop: 4 }}>
        Posts
      </AppText>
    </View>
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingHorizontal: 20 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/community"))}
          hitSlop={10}
          style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="arrow-back" size={20} color={colors.fg} />
        </Pressable>
        {p && !p.is_me ? (
          <Pressable onPress={menu} hitSlop={10}>
            <Ionicons name="ellipsis-horizontal" size={22} color={colors.fg} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Notice tone="danger">{error}</Notice>
      ) : p ? (
        <FeedList feed="user" user={p.id} header={header} bottomPad={insets.bottom + 40} emptyTitle="No posts yet" emptyBody={p.is_me ? "Your posts will show here." : "They haven't posted anything yet."} />
      ) : null}
    </View>
  );
}
