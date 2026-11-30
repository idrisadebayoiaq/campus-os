import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Notice } from "@/src/components/page";
import {
  ActionRow,
  ChipRow,
  CollapsibleText,
  InfoRow,
  ProfileCard,
  ProfileHero,
  type ProfileAction,
} from "@/src/components/profile-parts";
import { RoleBadges } from "@/src/components/role-badges";
import { AppText, Button, EmptyState, Input, Screen } from "@/src/components/ui";
import { placeCall } from "@/src/lib/calls";
import { errorText, publicMediaUrl, rpc } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { formatMemberSince, loadAuthorityProfile, type AuthorityPublicProfile } from "@/src/lib/profiles";
import { useTheme } from "@/src/theme/ThemeProvider";

function scopeLabelText(scope: string, detail: string | null) {
  const base = scope === "department" ? "Department" : scope === "faculty" ? "Faculty" : "School-wide";
  return detail ? `${base} · ${detail}` : base;
}

function formatDateShort(d: string | null | undefined) {
  if (!d) return null;
  const parsed = new Date(d);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
}

export default function AuthorityProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<AuthorityPublicProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [firstMsg, setFirstMsg] = useState("");
  const [photo, setPhoto] = useState(false);

  const load = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }
    try {
      const res = await loadAuthorityProfile(id);
      setData(res);
      setError(null);
    } catch (e) {
      setError(errorText(e, "Profile unavailable."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function chatId(): Promise<string | null> {
    if (!data) return null;
    try {
      return await rpc<string>("start_direct_chat", { p_peer: data.id });
    } catch (e) {
      toast.error("Couldn't open chat", errorText(e));
      return null;
    }
  }

  async function onMessage() {
    if (!data) return;
    if (data.can_message === "ok") {
      setBusy("msg");
      const cid = await chatId();
      setBusy(null);
      if (cid) router.push(`/inbox/${cid}` as never);
    } else if (data.can_message === "request") {
      setRequesting(true);
    }
  }

  async function onCall(media: "voice" | "video") {
    setBusy("call");
    const cid = await chatId();
    if (cid) await placeCall(cid, media);
    setBusy(null);
  }

  async function sendRequest() {
    if (!data || !firstMsg.trim()) return;
    setBusy("req");
    try {
      await rpc("send_message_request", { p_peer: data.id, p_body: firstMsg.trim() });
      setRequesting(false);
      setFirstMsg("");
      toast.success("Request sent", "They can accept it from message requests.");
    } catch (e) {
      toast.error("Couldn't send", errorText(e));
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      </Screen>
    );
  }

  if (error || !data) {
    return (
      <Screen>
        <View style={{ padding: 20, gap: 12 }}>
          <EmptyState title="Profile unavailable" description={error ?? "This official or leader profile is unavailable."} />
          <Button title="Go back" variant="secondary" onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))} />
        </View>
      </Screen>
    );
  }

  const avatar = publicMediaUrl("avatars", data.avatar_url);
  const canChat = data.can_message === "ok";
  const auth = data.authority;
  const primaryOffice = data.offices?.[0];
  const primaryRep = data.class_reps?.[0];

  const subtitle = auth
    ? `${auth.title} · ${auth.institution_short_name || auth.institution_name}`
    : primaryOffice
      ? `${primaryOffice.title} · ${primaryOffice.institution_short_name || primaryOffice.institution_name}`
      : primaryRep
        ? `${primaryRep.role === "class_rep" ? "Class rep" : "Asst. class rep"} · ${primaryRep.course_code}`
        : "Campus official";

  const meta = auth
    ? [scopeLabelText(auth.scope, auth.scope_label), formatMemberSince(auth.since) ? `Since ${formatMemberSince(auth.since)}` : null]
        .filter(Boolean)
        .join(" · ")
    : primaryOffice
      ? scopeLabelText(primaryOffice.scope, primaryOffice.scope_label)
      : undefined;

  const actions: ProfileAction[] = [];
  if (!data.is_me && data.can_message !== "blocked") {
    actions.push({
      icon: "chatbubble-outline",
      label: canChat ? "Message" : "Request",
      onPress: () => void onMessage(),
      primary: true,
      disabled: busy === "msg",
    });
  }
  if (!data.is_me && canChat) {
    actions.push({ icon: "call-outline", label: "Audio", onPress: () => void onCall("voice"), disabled: busy === "call" });
    actions.push({ icon: "videocam-outline", label: "Video", onPress: () => void onCall("video"), disabled: busy === "call" });
  }
  if (auth?.email) {
    actions.push({ icon: "mail-outline", label: "Email", onPress: () => void Linking.openURL(`mailto:${auth.email}`) });
  }
  if (auth?.phone) {
    actions.push({ icon: "call-outline", label: "Phone", onPress: () => void Linking.openURL(`tel:${auth.phone}`) });
  }
  if (data.has_social) {
    actions.push({ icon: "person-outline", label: "Social", onPress: () => router.push(`/people/${data.id}` as never) });
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <ScrollView contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 20 }}>
        <ProfileHero
          avatarUri={avatar}
          name={data.name}
          subtitle={subtitle}
          meta={meta}
          onAvatarPress={avatar ? () => setPhoto(true) : undefined}
          right={
            !data.is_me ? (
              <Pressable
                onPress={() => router.push({ pathname: "/report", params: { type: "user", id: data.id, title: data.name } })}
                hitSlop={10}
                style={[styles.topCircle, { backgroundColor: "rgba(18,16,24,0.68)" }]}
              >
                <Ionicons name="flag-outline" size={18} color="#fff" />
              </Pressable>
            ) : undefined
          }
        >
          {data.badges?.length ? <RoleBadges badges={data.badges} fg={colors.accent} bg={colors.accentSoft} /> : null}
        </ProfileHero>

        <View style={styles.body}>
          {actions.length ? <ActionRow items={actions} /> : null}

          {!data.is_me && data.can_message === "blocked" ? (
            <Notice icon="chatbubble-outline">This person is not taking direct messages.</Notice>
          ) : null}

          {requesting ? (
            <ProfileCard title="Send a message request">
              <Input
                value={firstMsg}
                onChangeText={setFirstMsg}
                placeholder="State your question or concern clearly."
                maxLength={500}
                multiline
              />
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button title="Cancel" variant="ghost" compact onPress={() => setRequesting(false)} style={{ flex: 1 }} />
                <Button title="Send" compact loading={busy === "req"} onPress={sendRequest} disabled={!firstMsg.trim()} style={{ flex: 1 }} />
              </View>
            </ProfileCard>
          ) : null}

          {data.bio && !auth?.bio ? (
            <ProfileCard title="About">
              <CollapsibleText text={data.bio} />
            </ProfileCard>
          ) : null}

          {auth ? (
            <ProfileCard title="Official office" divided>
              <InfoRow icon="briefcase-outline" label="Title" value={auth.title} sub={auth.institution_name} />
              <InfoRow icon="layers-outline" label="Jurisdiction" value={scopeLabelText(auth.scope, auth.scope_label)} />
              {auth.office_location ? <InfoRow icon="location-outline" label="Office" value={auth.office_location} /> : null}
              {auth.office_hours ? <InfoRow icon="time-outline" label="Office hours" value={auth.office_hours} /> : null}
              {auth.email ? (
                <InfoRow icon="mail-outline" label="Email" value={auth.email} onPress={() => void Linking.openURL(`mailto:${auth.email}`)} />
              ) : null}
              {auth.phone ? (
                <InfoRow icon="call-outline" label="Phone" value={auth.phone} onPress={() => void Linking.openURL(`tel:${auth.phone}`)} />
              ) : null}
              {auth.responsibilities ? (
                <View style={{ paddingVertical: 4, gap: 4 }}>
                  <AppText size={12} muted>
                    Responsibilities
                  </AppText>
                  <CollapsibleText text={auth.responsibilities} />
                </View>
              ) : null}
              {auth.bio ? (
                <View style={{ paddingVertical: 4, gap: 4 }}>
                  <AppText size={12} muted>
                    Bio
                  </AppText>
                  <CollapsibleText text={auth.bio} />
                </View>
              ) : null}
            </ProfileCard>
          ) : null}

          {data.offices?.length ? (
            <ProfileCard title={`Student offices (${data.offices.length})`} divided>
              {data.offices.map((o) => {
                const start = formatDateShort(o.term_starts_on);
                const end = formatDateShort(o.term_ends_on);
                const term = start ? (end ? `${start} – ${end}` : `From ${start}`) : null;
                return (
                  <View key={o.id} style={{ gap: 8, paddingVertical: 4 }}>
                    <InfoRow
                      icon="ribbon-outline"
                      label={o.institution_short_name || o.institution_name}
                      value={o.title}
                      sub={[scopeLabelText(o.scope, o.scope_label), term].filter(Boolean).join(" · ")}
                    />
                    {o.responsibilities ? (
                      <View style={{ paddingLeft: 46, gap: 2 }}>
                        <AppText size={12} muted>
                          Responsibilities
                        </AppText>
                        <CollapsibleText text={o.responsibilities} size={13} />
                      </View>
                    ) : null}
                    {o.bio ? (
                      <View style={{ paddingLeft: 46 }}>
                        <CollapsibleText text={o.bio} size={13} />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </ProfileCard>
          ) : null}

          {data.class_reps?.length ? (
            <ProfileCard title="Class representative roles" divided>
              {data.class_reps.map((r) => (
                <InfoRow
                  key={`${r.class_id}-${r.role}`}
                  icon="people-outline"
                  label={`${r.course_code} · ${r.role === "class_rep" ? "Class rep" : "Asst. class rep"}`}
                  value={r.course_title}
                  sub={[r.department, r.level ? `${r.level}L` : null, r.institution_name].filter(Boolean).join(" · ")}
                  onPress={r.is_enrolled ? () => router.push(`/study/class/${r.class_id}` as never) : undefined}
                  right={
                    r.is_enrolled ? (
                      <ChipRow items={[{ label: "Open class", tone: "accent" }]} />
                    ) : undefined
                  }
                />
              ))}
            </ProfileCard>
          ) : null}

          {data.announcements?.length ? (
            <ProfileCard
              title="Recent announcements"
              right={
                <Pressable onPress={() => router.push("/study/announcements" as never)} hitSlop={8}>
                  <AppText size={12} weight="700" style={{ color: colors.accent }}>
                    See all
                  </AppText>
                </Pressable>
              }
              divided
            >
              {data.announcements.map((a) => (
                <View key={a.id} style={{ gap: 4, paddingVertical: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <AppText size={14} weight="700" style={{ flex: 1 }}>
                      {a.title}
                    </AppText>
                    <AppText size={11} muted>
                      {formatDateShort(a.created_at) ?? ""}
                    </AppText>
                  </View>
                  <CollapsibleText text={a.body} limit={120} size={13} />
                </View>
              ))}
            </ProfileCard>
          ) : null}
        </View>
      </ScrollView>

      <Modal visible={photo} transparent animationType="fade" onRequestClose={() => setPhoto(false)}>
        <Pressable onPress={() => setPhoto(false)} style={styles.modalBackdrop}>
          {avatar ? <Image source={{ uri: avatar }} style={{ width: "100%", aspectRatio: 1 }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  topCircle: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  body: { padding: 20, gap: 14 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center", alignItems: "center" },
});
