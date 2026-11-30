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
  LinkRow,
  ProfileCard,
  ProfileHero,
  type ProfileAction,
} from "@/src/components/profile-parts";
import { RoleBadges } from "@/src/components/role-badges";
import { AppText, Button, EmptyState, Input, Screen } from "@/src/components/ui";
import { placeCall } from "@/src/lib/calls";
import { errorText, publicMediaUrl, rpc } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { formatMemberSince, loadLecturerProfile, type LecturerPublicProfile } from "@/src/lib/profiles";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function LecturerProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<LecturerPublicProfile | null>(null);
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
      const res = await loadLecturerProfile(id);
      setData(res);
      setError(null);
    } catch (e) {
      setError(errorText(e, "Lecturer profile unavailable."));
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
          <EmptyState title="Lecturer unavailable" description={error ?? "This lecturer profile is not available."} />
          <Button title="Go back" variant="secondary" onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))} />
        </View>
      </Screen>
    );
  }

  const avatar = publicMediaUrl("avatars", data.avatar_url);
  const canChat = data.can_message === "ok";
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
  if (data.email) {
    actions.push({ icon: "mail-outline", label: "Email", onPress: () => void Linking.openURL(`mailto:${data.email}`) });
  }
  if (data.has_social) {
    actions.push({ icon: "person-outline", label: "Social", onPress: () => router.push(`/people/${data.id}` as never) });
  }

  const subtitleParts = [
    data.staff_title || "Lecturer",
    data.department?.name,
    data.institution?.short_name || data.institution?.name,
  ].filter(Boolean);

  const metaParts = [
    data.department?.faculty,
    data.campus?.name,
    formatMemberSince(data.member_since) ? `Since ${formatMemberSince(data.member_since)}` : null,
  ].filter(Boolean);

  const badges = data.badges?.length
    ? data.badges
    : data.verified
      ? [{ kind: "lecturer", label: "Verified lecturer", detail: data.department?.name ?? null }]
      : [];

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <ScrollView contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 20 }}>
        <ProfileHero
          avatarUri={avatar}
          name={data.name}
          subtitle={subtitleParts.join(" · ")}
          meta={metaParts.join(" · ") || undefined}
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
          <RoleBadges badges={badges} fg={colors.accent} bg={colors.accentSoft} />
        </ProfileHero>

        <View style={styles.body}>
          {actions.length ? <ActionRow items={actions} /> : null}

          {!data.is_me && data.can_message === "blocked" ? (
            <Notice icon="chatbubble-outline">This lecturer is not taking direct messages.</Notice>
          ) : null}

          {requesting ? (
            <ProfileCard title="Send a message request">
              <Input
                value={firstMsg}
                onChangeText={setFirstMsg}
                placeholder="Introduce yourself and state your question."
                maxLength={500}
                multiline
              />
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button title="Cancel" variant="ghost" compact onPress={() => setRequesting(false)} style={{ flex: 1 }} />
                <Button title="Send" compact loading={busy === "req"} onPress={sendRequest} disabled={!firstMsg.trim()} style={{ flex: 1 }} />
              </View>
            </ProfileCard>
          ) : null}

          {data.bio ? (
            <ProfileCard title="About">
              <CollapsibleText text={data.bio} />
            </ProfileCard>
          ) : null}

          <ProfileCard title="Profile details" divided>
            {data.institution ? (
              <InfoRow
                icon="school-outline"
                label="Institution"
                value={data.institution.name}
                sub={data.campus ? `${data.campus.name}${data.campus.city ? `, ${data.campus.city}` : ""}` : null}
              />
            ) : null}
            {data.department ? (
              <InfoRow icon="business-outline" label="Department" value={data.department.name} sub={data.department.faculty} />
            ) : null}
            {data.office_location ? <InfoRow icon="location-outline" label="Office location" value={data.office_location} /> : null}
            {data.qualifications ? <InfoRow icon="ribbon-outline" label="Qualifications" value={data.qualifications} /> : null}
            {data.email ? (
              <InfoRow
                icon="mail-outline"
                label="Email"
                value={data.email}
                onPress={() => void Linking.openURL(`mailto:${data.email}`)}
              />
            ) : null}
            <LinkRow label="Website" url={data.website_url} />
          </ProfileCard>

          {data.research_interests?.length ? (
            <ProfileCard title="Research & focus areas">
              <ChipRow items={data.research_interests.map((label) => ({ label, icon: "bulb-outline", tone: "accent" }))} />
            </ProfileCard>
          ) : null}

          {data.office_hours?.length ? (
            <ProfileCard title="Office hours" divided>
              {data.office_hours.map((oh) => {
                const day = oh.day_of_week != null && DAY_NAMES[oh.day_of_week] ? DAY_NAMES[oh.day_of_week] : "Schedule";
                return (
                  <InfoRow
                    key={oh.id}
                    icon="time-outline"
                    label={oh.course_code ? `${day} · ${oh.course_code}` : day}
                    value={`${oh.start_time} – ${oh.end_time}`}
                    sub={[oh.venue, oh.notes].filter(Boolean).join(" · ") || null}
                  />
                );
              })}
            </ProfileCard>
          ) : null}

          <ProfileCard title={`Courses taught (${data.courses?.length ?? 0})`} divided>
            {data.courses?.length ? (
              data.courses.map((c) => {
                const roleLabel = c.role === "co_lecturer" ? "Co-lecturer" : c.role === "ta" ? "TA" : null;
                const sub = [
                  roleLabel,
                  c.level ? `${c.level}L` : null,
                  c.semester,
                  c.academic_session,
                  c.enrolled > 0 ? `${c.enrolled} students` : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <InfoRow
                    key={`${c.id}-${c.role}`}
                    icon="book-outline"
                    label={c.course_code}
                    value={c.course_title}
                    sub={sub || null}
                    onPress={c.is_enrolled ? () => router.push(`/study/class/${c.id}` as never) : undefined}
                    right={
                      c.is_enrolled ? (
                        <View style={[styles.tag, { backgroundColor: colors.accentSoft }]}>
                          <AppText size={11} weight="700" style={{ color: colors.accent }}>
                            Open
                          </AppText>
                        </View>
                      ) : undefined
                    }
                  />
                );
              })
            ) : (
              <AppText size={13} muted>
                No active courses listed yet.
              </AppText>
            )}
          </ProfileCard>

          {data.tutor_business ? (
            <ProfileCard title="Tutor profile">
              <InfoRow
                icon="easel-outline"
                label={data.tutor_business.tutor_level ? `Level · ${data.tutor_business.tutor_level}` : "Tutor"}
                value={data.tutor_business.display_name}
                onPress={() => router.push(`/explore/business/${data.tutor_business!.id}` as never)}
              />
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
  tag: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center", alignItems: "center" },
});
