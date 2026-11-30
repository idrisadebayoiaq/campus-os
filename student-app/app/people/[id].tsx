import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Image, Modal, Pressable, StyleSheet, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FeedList } from "@/src/components/community/feeds-tab";
import { ActionTiles, Card, Divider, Hero, Row, type Tile } from "@/src/components/info-parts";
import { Notice } from "@/src/components/page";
import { ChipRow, CollapsibleText, InfoRow, LinkRow, ProfileCard } from "@/src/components/profile-parts";
import { RoleBadges } from "@/src/components/role-badges";
import { AppText, Avatar, Button, Input } from "@/src/components/ui";
import { placeCall } from "@/src/lib/calls";
import { errorText, publicMediaUrl, rpc, type Person } from "@/src/lib/community";
import { actionSheet, notify, toast } from "@/src/lib/feedback";
import { formatMemberSince } from "@/src/lib/profiles";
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
  const [photo, setPhoto] = useState(false);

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

  async function chatId(): Promise<string | null> {
    if (!p) return null;
    try {
      return await rpc<string>("start_direct_chat", { p_peer: p.id });
    } catch (e) {
      toast.error("Couldn't open the chat", errorText(e));
      return null;
    }
  }

  async function message() {
    if (!p) return;
    if (p.can_message === "ok") {
      setBusy("msg");
      const cid = await chatId();
      setBusy(null);
      if (cid) router.push(`/inbox/${cid}` as never);
    } else if (p.can_message === "request") {
      setRequesting(true);
    }
  }

  async function call(media: "voice" | "video") {
    setBusy("call");
    const cid = await chatId();
    if (cid) await placeCall(cid, media);
    setBusy(null);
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

  function block() {
    if (!p) return;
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
    ]);
  }

  function menu() {
    if (!p) return;
    actionSheet(p.name, [
      { text: p.muted ? "Unmute posts" : "Mute posts", onPress: () => void act("mute", () => rpc("mute_user", { p_user: p.id, p_on: !p.muted })) },
      { text: "Report", onPress: () => router.push({ pathname: "/report", params: { type: "user", id: p.id, title: p.name } }) },
      { text: "Block", style: "destructive", onPress: block },
    ]);
  }

  const canChat = p?.can_message === "ok";

  const tiles: Tile[] = [];
  if (p && !p.is_me) {
    if (p.can_message !== "blocked") tiles.push({ icon: "chatbubble-outline", label: canChat ? "Message" : "Request", onPress: () => void message(), disabled: busy === "msg" });
    if (canChat) {
      tiles.push({ icon: "call-outline", label: "Audio", onPress: () => void call("voice"), disabled: busy === "call" });
      tiles.push({ icon: "videocam-outline", label: "Video", onPress: () => void call("video"), disabled: busy === "call" });
    }
    tiles.push({
      icon: p.following ? "person-remove-outline" : "person-add-outline",
      label: p.following ? "Following" : p.follows_me ? "Follow back" : "Follow",
      onPress: () => void act("follow", () => rpc("follow_user", { p_user: p.id, p_on: !p.following })),
      disabled: busy === "follow",
    });
  }

  const bannerUri = p?.banner_url ? publicMediaUrl("avatars", p.banner_url) : null;
  const joined = formatMemberSince(p?.joined_at);
  const academicParts = [
    p?.programme,
    p?.department,
    p?.level ? `${p.level}L` : null,
  ].filter(Boolean);

  const header = p ? (
    <View style={{ marginHorizontal: -20, gap: 10 }}>
      {bannerUri ? (
        <Image source={{ uri: bannerUri }} style={{ width: "100%", height: 112, borderRadius: 16 }} resizeMode="cover" />
      ) : null}
      <Hero
        label={p.name}
        uri={p.avatar_url}
        title={p.name}
        subtitle={p.handle ? `@${p.handle}` : undefined}
        note={p.school ? `${p.school}${academicParts.length ? ` · ${academicParts.join(" · ")}` : ""}` : undefined}
        onAvatarPress={() => p.avatar_url && setPhoto(true)}
      >
        <View style={{ alignItems: "center", gap: 6, marginTop: 4 }}>
          {p.badges?.length ? <RoleBadges badges={p.badges} center fg={colors.accent} bg={colors.accentSoft} /> : null}
          {p.label || p.verified_student ? (
            <ChipRow
              items={[
                ...(p.verified_student ? [{ label: "Verified student", icon: "shield-checkmark" as const, tone: "accent" as const }] : []),
                ...(p.label ? [{ label: p.label, tone: "neutral" as const }] : []),
              ]}
            />
          ) : null}
        </View>
      </Hero>

      <View style={styles.stats}>
        {[
          { n: p.posts_count, l: "Posts" },
          { n: p.followers_count, l: "Followers" },
          { n: p.following_count, l: "Following" },
          ...(typeof p.connections_count === "number" ? [{ n: p.connections_count, l: "Connections" }] : []),
        ].map((s, i) => (
          <View key={s.l} style={[styles.stat, i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border }]}>
            <AppText size={18} weight="700">
              {s.n}
            </AppText>
            <AppText size={11} muted>
              {s.l}
            </AppText>
          </View>
        ))}
      </View>

      {p.is_me ? (
        <Card>
          <Row icon="create-outline" title="Edit profile and privacy" onPress={() => router.push("/people/me" as never)} />
        </Card>
      ) : (
        <>
          {tiles.length ? <ActionTiles items={tiles} /> : null}
          {p.can_message === "blocked" ? (
            <View style={{ paddingHorizontal: 16, paddingTop: 6 }}>
              <Notice icon="chatbubble-outline">This person is not taking messages.</Notice>
            </View>
          ) : null}
          {requesting ? (
            <View style={{ gap: 8, paddingHorizontal: 16, paddingTop: 8 }}>
              <Input value={firstMessage} onChangeText={setFirstMessage} placeholder="Say hello. They choose whether to reply." maxLength={500} multiline />
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button title="Cancel" variant="ghost" compact onPress={() => setRequesting(false)} style={{ flex: 1 }} />
                <Button title="Send request" compact loading={busy === "req"} onPress={sendRequest} disabled={!firstMessage.trim()} style={{ flex: 1 }} />
              </View>
            </View>
          ) : null}
        </>
      )}

      {(p.roles?.is_lecturer || p.roles?.is_authority || p.roles?.has_office || p.roles?.tutor_business_id) ? (
        <View style={{ paddingHorizontal: 16 }}>
          <ProfileCard title="Campus roles" divided>
            {p.roles?.is_lecturer ? (
              <InfoRow
                icon="school-outline"
                label="Lecturer"
                value="View courses, office hours & research"
                onPress={() => router.push(`/lecturer/${p.id}` as never)}
              />
            ) : null}
            {p.roles?.is_authority || p.roles?.has_office ? (
              <InfoRow
                icon="ribbon-outline"
                label="Campus office"
                value="View official role, scope & announcements"
                onPress={() => router.push(`/authority/${p.id}` as never)}
              />
            ) : null}
            {p.roles?.tutor_business_id ? (
              <InfoRow
                icon="easel-outline"
                label="Tutor"
                value="View tutor business & study rooms"
                onPress={() => router.push(`/explore/business/${p.roles!.tutor_business_id}` as never)}
              />
            ) : null}
          </ProfileCard>
        </View>
      ) : null}

      {p.headline || p.bio ? (
        <View style={{ paddingHorizontal: 16 }}>
          <ProfileCard title="About">
            {p.headline ? <AppText weight="600">{p.headline}</AppText> : null}
            {p.bio ? <CollapsibleText text={p.bio} /> : null}
          </ProfileCard>
        </View>
      ) : null}

      {(p.school || p.faculty || p.department || p.programme || p.level || p.relationship || p.hometown || joined) ? (
        <View style={{ paddingHorizontal: 16 }}>
          <ProfileCard title="Details" divided>
            {p.school ? (
              <InfoRow
                icon="school-outline"
                label="School"
                value={p.school}
                sub={[p.faculty, p.department, p.programme, p.level ? `${p.level} level` : null].filter(Boolean).join(" · ") || null}
              />
            ) : null}
            {p.relationship ? <InfoRow icon="person-outline" label="Campus role" value={p.relationship} /> : null}
            {p.hometown ? <InfoRow icon="home-outline" label="From" value={p.hometown} /> : null}
            {joined ? <InfoRow icon="calendar-outline" label="Joined" value={joined} /> : null}
          </ProfileCard>
        </View>
      ) : null}

      {p.interests?.length ? (
        <View style={{ paddingHorizontal: 16 }}>
          <ProfileCard title="Interests">
            <ChipRow items={p.interests.map((i) => ({ label: i, tone: "accent" }))} />
          </ProfileCard>
        </View>
      ) : null}

      {p.links?.length ? (
        <View style={{ paddingHorizontal: 16 }}>
          <ProfileCard title="Links" divided>
            {p.links.map((l, idx) => (
              <LinkRow key={`${l.url}-${idx}`} label={l.label || "Link"} url={l.url} />
            ))}
          </ProfileCard>
        </View>
      ) : null}

      {!p.is_me && (p.mutual_groups?.length || p.mutual_classes?.length) ? (
        <View style={{ paddingHorizontal: 16 }}>
          <ProfileCard title="In common" divided>
            {p.mutual_classes?.map((c) => (
              <InfoRow
                key={c.id}
                icon="book-outline"
                label={`Class · ${c.course_code}`}
                value={c.course_title}
                onPress={() => router.push(`/study/class/${c.id}` as never)}
              />
            ))}
            {p.mutual_groups?.map((g) => (
              <Row
                key={g.id}
                left={<Avatar label={g.name} size={36} uri={g.avatar_url} />}
                title={g.name}
                subtitle={`${g.members} members`}
                onPress={() => router.push(`/inbox/${g.id}` as never)}
              />
            ))}
          </ProfileCard>
        </View>
      ) : null}

      {!p.is_me ? (
        <Card>
          {p.connection === "accepted" ? (
            <Row
              icon="people-outline"
              title="Connected"
              subtitle="You are connected on CampusOS"
              onPress={() =>
                notify("Remove connection?", undefined, [
                  { text: "Cancel", style: "cancel" },
                  { text: "Remove", style: "destructive", onPress: () => void act("conn", () => rpc("remove_connection", { p_user: p.id })) },
                ])
              }
            />
          ) : p.connection === "pending" && p.connection_requested_by_me ? (
            <Row icon="time-outline" title="Connection requested" subtitle="Waiting for them to accept" />
          ) : p.connection === "pending" ? (
            <Row icon="person-add-outline" title="Accept connection request" onPress={() => void act("conn", () => rpc("respond_connection", { p_user: p.id, p_accept: true }))} />
          ) : (
            <Row icon="people-outline" title="Connect" subtitle="Connected people can see more of each other's profile" onPress={() => void act("conn", () => rpc("connect_user", { p_user: p.id }))} />
          )}
          <Divider />
          <Row
            icon="volume-mute-outline"
            title="Mute posts"
            right={<Switch value={!!p.muted} onValueChange={(v) => void act("mute", () => rpc("mute_user", { p_user: p.id, p_on: v }))} trackColor={{ true: colors.accent }} />}
          />
          <Divider />
          <Row icon="ban-outline" title={`Block ${p.name.split(" ")[0]}`} danger onPress={block} />
          <Divider />
          <Row icon="thumbs-down-outline" title={`Report ${p.name.split(" ")[0]}`} danger onPress={() => router.push({ pathname: "/report", params: { type: "user", id: p.id, title: p.name } })} />
        </Card>
      ) : null}

      <AppText weight="700" size={17} style={{ marginTop: 8, marginBottom: 6, paddingHorizontal: 20 }}>
        Posts
      </AppText>
    </View>
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingHorizontal: 20 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/community"))}
          hitSlop={10}
          style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="arrow-back" size={20} color={colors.fg} />
        </Pressable>
        {p && !p.is_me ? (
          <Pressable onPress={menu} hitSlop={10} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="ellipsis-vertical" size={19} color={colors.fg} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Notice tone="danger">{error}</Notice>
      ) : p ? (
        <FeedList feed="user" user={p.id} header={header} bottomPad={insets.bottom + 40} emptyTitle="No posts yet" emptyBody={p.is_me ? "Your posts will show here." : "They haven't posted anything yet."} />
      ) : null}

      <Modal visible={photo} transparent animationType="fade" onRequestClose={() => setPhoto(false)}>
        <Pressable onPress={() => setPhoto(false)} style={styles.photoBackdrop}>
          {p?.avatar_url ? <Image source={{ uri: p.avatar_url }} style={{ width: "100%", aspectRatio: 1 }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: "row", marginHorizontal: 16, marginTop: 4, paddingVertical: 4 },
  stat: { flex: 1, alignItems: "center", paddingVertical: 8 },
  photoBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center" },
});
