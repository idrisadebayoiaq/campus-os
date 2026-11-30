import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import { ActionTiles, Card, Divider, Hero, InfoScreen, MediaStrip, Row, type Tile } from "@/src/components/info-parts";
import { AppText, Avatar } from "@/src/components/ui";
import { placeCall } from "@/src/lib/calls";
import { errorText, naira, rpc } from "@/src/lib/community";
import { actionSheet, notify, toast } from "@/src/lib/feedback";
import {
  CLASS_ROLE_LABEL,
  ROOM_CATEGORY_LABEL,
  memberLabel,
  type ChatInfo,
  type ClassSpace,
  type GroupMember,
  type RoomSpace,
  type SpaceSession,
} from "@/src/lib/group";
import { useTheme } from "@/src/theme/ThemeProvider";

const FEW = 8;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const hm = (t: string) => t.slice(0, 5);
const when = (iso: string) =>
  new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

type Props = {
  info: ChatInfo;
  thumbs: string[];
  userId: string;
  onMute: (next: boolean) => void;
  onPhoto: () => void;
};

/** Class chat info: course, teaching team, timetable, class shortcuts, students. */
export function ClassInfo({ info, space, thumbs, userId, onMute, onPhoto }: Props & { space: ClassSpace }) {
  const colors = useTheme();
  const openClass = () => router.push(`/study/class/${space.id}` as never);
  const teamIds = new Set(space.team.map((t) => t.user_id));
  const students = info.members.filter((m) => !teamIds.has(m.user_id));
  const note = [space.school, space.department, space.level ? `${space.level}L` : null].filter(Boolean).join(" · ");
  const term = [space.semester ? `${cap(space.semester)} semester` : null, space.academic_session].filter(Boolean).join(" · ");
  const myTag = CLASS_ROLE_LABEL[space.my_role];

  const tiles: Tile[] = [
    { icon: "call-outline", label: "Audio", onPress: () => void placeCall(info.id, "voice") },
    { icon: "videocam-outline", label: "Video", onPress: () => void placeCall(info.id, "video") },
    { icon: "school-outline", label: "Class", onPress: openClass },
  ];

  const links: { icon: keyof typeof Ionicons.glyphMap; title: string; count: number }[] = [
    { icon: "megaphone-outline", title: "Announcements", count: space.counts.announcements },
    { icon: "document-text-outline", title: "Assignments due", count: space.counts.assignments_open },
    { icon: "folder-open-outline", title: "Materials", count: space.counts.materials },
    { icon: "archive-outline", title: "Past questions", count: space.counts.past_questions },
  ];

  return (
    <InfoScreen title="Class info">
      <Hero
        label={space.course_code}
        uri={info.avatar_url}
        title={space.course_code}
        subtitle={space.course_title ?? undefined}
        note={note || undefined}
        onAvatarPress={onPhoto}
      >
        <View style={styles.badges}>
          <Badge text={`${space.enrolled} ${space.enrolled === 1 ? "student" : "students"}`} />
          {term ? <Badge text={term} /> : null}
          {myTag ? <Badge text={`You · ${myTag}`} strong /> : null}
          {!space.is_active ? <Badge text="Archived" danger /> : null}
        </View>
      </Hero>
      <ActionTiles items={tiles} />

      {space.next_session ? <SessionCard session={space.next_session} onPress={openClass} /> : null}

      {space.timetable.length ? (
        <Card title="Timetable">
          {space.timetable.map((t, i) => (
            <View key={`${t.day}-${t.start}-${i}`}>
              {i > 0 ? <Divider /> : null}
              <Row
                left={
                  <View style={[styles.day, { backgroundColor: colors.accentSoft }]}>
                    <AppText size={12} weight="700">
                      {DAYS[t.day] ?? "?"}
                    </AppText>
                  </View>
                }
                title={`${hm(t.start)} – ${hm(t.end)}`}
                subtitle={t.venue || undefined}
              />
            </View>
          ))}
        </Card>
      ) : null}

      <Card>
        {links.map((l, i) => (
          <View key={l.title}>
            {i > 0 ? <Divider /> : null}
            <Row icon={l.icon} title={l.title} right={<Count n={l.count} />} onPress={openClass} />
          </View>
        ))}
        {space.join_code ? (
          <>
            <Divider />
            <CodeRow label="Class code" code={space.join_code} />
          </>
        ) : null}
      </Card>

      <SharedCard info={info} thumbs={thumbs} onMute={onMute} />

      <Card title="Teaching team">
        {space.team.map((t, i) => (
          <View key={`${t.user_id}-${t.role}`}>
            {i > 0 ? <Divider /> : null}
            <PersonRow
              id={t.user_id}
              name={t.name}
              avatar={t.avatar_url}
              tag={CLASS_ROLE_LABEL[t.role]}
              me={t.user_id === userId}
              profilePath={t.role === "lecturer" || t.role === "co_lecturer" || t.role === "ta" ? `/lecturer/${t.user_id}` : `/authority/${t.user_id}`}
              profileLabel={t.role === "lecturer" || t.role === "co_lecturer" || t.role === "ta" ? "Lecturer profile" : "Rep & office profile"}
            />
          </View>
        ))}
      </Card>

      <MemberList title={`${students.length} ${students.length === 1 ? "student" : "students"}`} members={students} userId={userId} />

      <Card>
        <Row icon="school-outline" title="Open class" onPress={openClass} />
        <Divider />
        <Row
          icon="thumbs-down-outline"
          title="Report class chat"
          danger
          onPress={() => router.push({ pathname: "/report", params: { type: "group", id: info.id, title: space.course_code } })}
        />
      </Card>
    </InfoScreen>
  );
}

/** Room chat info: tutor, plan, rating, next session, members, leave. */
export function RoomInfo({ info, space, thumbs, userId, onMute, onPhoto }: Props & { space: RoomSpace }) {
  const colors = useTheme();
  const openRoom = () => router.push(`/rooms/${space.id}` as never);
  const admins = new Set(space.admins);
  const isOwner = space.my_role === "owner";
  const subtitle = [ROOM_CATEGORY_LABEL[space.category] ?? null, space.subject, space.level].filter(Boolean).join(" · ");
  const plan = space.billing === "free" ? "Free" : `${naira(space.price)} / month`;
  const rating = space.rating_count > 0 ? `★ ${Number(space.rating_avg).toFixed(1)} (${space.rating_count})` : null;

  const tiles: Tile[] = [];
  if (space.format !== "chat_only") {
    tiles.push({ icon: "call-outline", label: "Audio", onPress: () => void placeCall(info.id, "voice") });
    tiles.push({ icon: "videocam-outline", label: "Video", onPress: () => void placeCall(info.id, "video") });
  }
  tiles.push({ icon: "albums-outline", label: "Room", onPress: openRoom });

  function leave() {
    const paid = space.billing === "monthly" && !!space.renews_at;
    notify("Leave room?", paid ? "Your plan won't renew." : "You can rejoin later.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Leave",
        style: "destructive",
        onPress: async () => {
          try {
            await rpc("room_leave", { p_room: space.id });
            router.replace("/(tabs)/inbox" as never);
          } catch (e) {
            toast.error("Couldn't leave", errorText(e));
          }
        },
      },
    ]);
  }

  return (
    <InfoScreen title="Room info">
      <Hero
        label={space.title}
        uri={info.avatar_url ?? space.cover_url}
        title={space.title}
        subtitle={subtitle || undefined}
        onAvatarPress={onPhoto}
      >
        <View style={styles.badges}>
          <Badge text={`${space.member_count} ${space.member_count === 1 ? "member" : "members"}`} />
          {rating ? <Badge text={rating} /> : null}
          {space.my_role !== "member" ? <Badge text={`You · ${space.my_role === "owner" ? "Tutor" : "Admin"}`} strong /> : null}
          {space.status === "paused" ? <Badge text="Paused" danger /> : null}
          {space.status === "closed" ? <Badge text="Closed" danger /> : null}
        </View>
      </Hero>
      <ActionTiles items={tiles} />

      {space.summary ? (
        <Card>
          <View style={{ padding: 16 }}>
            <AppText size={14}>{space.summary}</AppText>
          </View>
        </Card>
      ) : null}

      {space.next_session ? <SessionCard session={space.next_session} onPress={openRoom} /> : null}

      <Card>
        {space.tutor ? (
          <>
            <Row
              left={<Avatar label={space.tutor.name} size={40} uri={space.tutor.logo_url} />}
              title={space.tutor.name}
              subtitle={space.tutor.verified ? "Verified tutor · View profile" : "Tutor · View profile"}
              onPress={() => router.push(`/explore/business/${space.tutor!.id}` as never)}
              right={space.tutor.verified ? <Ionicons name="checkmark-circle" size={18} color={colors.accent} /> : undefined}
            />
            <Divider />
          </>
        ) : null}
        <Row
          icon="card-outline"
          title={plan}
          subtitle={space.renews_at ? `Renews ${new Date(space.renews_at).toLocaleDateString([], { day: "numeric", month: "short" })}` : undefined}
          right={<View />}
        />
        {space.capacity ? (
          <>
            <Divider />
            <Row icon="people-outline" title={`${space.member_count} / ${space.capacity} seats`} right={<View />} />
          </>
        ) : null}
        {space.chat_policy === "admins" ? (
          <>
            <Divider />
            <Row icon="chatbubble-ellipses-outline" title="Only admins can send" right={<View />} />
          </>
        ) : null}
        {space.invite_code ? (
          <>
            <Divider />
            <CodeRow label="Invite code" code={space.invite_code} />
          </>
        ) : null}
      </Card>

      <SharedCard info={info} thumbs={thumbs} onMute={onMute} />

      <MemberList
        title={`${info.member_count} ${info.member_count === 1 ? "member" : "members"}`}
        members={[...info.members].sort((a, b) => Number(admins.has(b.user_id)) - Number(admins.has(a.user_id)))}
        userId={userId}
        tagFor={(m) => (admins.has(m.user_id) ? "Admin" : memberLabel(m.role))}
      />

      <Card>
        <Row icon="albums-outline" title="Open room" onPress={openRoom} />
        {!isOwner ? (
          <>
            <Divider />
            <Row icon="exit-outline" title="Leave room" danger onPress={leave} />
          </>
        ) : null}
        <Divider />
        <Row
          icon="thumbs-down-outline"
          title="Report room"
          danger
          onPress={() => router.push({ pathname: "/report", params: { type: "group", id: info.id, title: space.title } })}
        />
      </Card>
    </InfoScreen>
  );
}

/* ----------------------------------------------------------------- parts -- */

function SharedCard({ info, thumbs, onMute }: { info: ChatInfo; thumbs: string[]; onMute: (v: boolean) => void }) {
  const colors = useTheme();
  const goMedia = () => router.push(`/inbox/media?id=${info.id}` as never);
  return (
    <Card>
      <Row icon="images-outline" title="Media, links and docs" right={<Count n={info.media.total} />} onPress={goMedia} />
      <MediaStrip uris={thumbs} onPress={goMedia} />
      <Divider />
      <Row
        icon="star-outline"
        title="Starred messages"
        right={<Count n={info.starred} />}
        onPress={() => router.push(`/inbox/starred?id=${info.id}` as never)}
      />
      <Divider />
      <Row
        icon="notifications-outline"
        title="Mute notifications"
        right={<Switch value={info.muted} onValueChange={onMute} trackColor={{ true: colors.accent }} />}
      />
    </Card>
  );
}

function SessionCard({ session, onPress }: { session: SpaceSession; onPress: () => void }) {
  const colors = useTheme();
  const live = session.status === "live";
  return (
    <Card>
      <Row
        left={
          <View style={[styles.sessionIcon, { backgroundColor: live ? "#22C55E" : colors.accentSoft }]}>
            <Ionicons name={session.mode === "video" ? "videocam" : "mic"} size={18} color={live ? "#fff" : colors.fg} />
          </View>
        }
        title={session.title || (session.mode === "video" ? "Video session" : "Voice session")}
        subtitle={live ? "Live now · Tap to join" : `Next · ${when(session.at)}`}
        onPress={onPress}
      />
    </Card>
  );
}

function MemberList({
  title,
  members,
  userId,
  tagFor = (m) => memberLabel(m.role),
}: {
  title: string;
  members: GroupMember[];
  userId: string;
  tagFor?: (m: GroupMember) => string;
}) {
  const [all, setAll] = useState(false);
  if (!members.length) return null;
  const shown = all ? members : members.slice(0, FEW);
  return (
    <Card title={title}>
      {shown.map((m, i) => (
        <View key={m.user_id}>
          {i > 0 ? <Divider /> : null}
          <PersonRow id={m.user_id} name={m.name} avatar={m.avatar_url} tag={tagFor(m)} me={m.user_id === userId} />
        </View>
      ))}
      {members.length > FEW ? (
        <>
          <Divider />
          <Row
            icon={all ? "chevron-up" : "chevron-down"}
            title={all ? "Show fewer" : `View all (${members.length - FEW} more)`}
            onPress={() => setAll((v) => !v)}
            right={<View />}
          />
        </>
      ) : null}
    </Card>
  );
}

function PersonRow({
  id,
  name,
  avatar,
  tag,
  me,
  profilePath,
  profileLabel,
}: {
  id: string;
  name: string;
  avatar: string | null;
  tag?: string;
  me: boolean;
  profilePath?: string;
  profileLabel?: string;
}) {
  const colors = useTheme();
  function menu() {
    actionSheet(name, [
      {
        text: `Message ${name}`,
        onPress: () =>
          void rpc<string>("start_direct_chat", { p_peer: id })
            .then((cid) => router.push(`/inbox/${cid}` as never))
            .catch((e) => toast.error("Couldn't open the chat", errorText(e))),
      },
      ...(profilePath
        ? [{ text: profileLabel || "Role profile", onPress: () => router.push(profilePath as never) }]
        : []),
      { text: "View social profile", onPress: () => router.push(`/people/${id}` as never) },
    ]);
  }
  return (
    <Row
      left={<Avatar label={name} size={44} uri={avatar} />}
      title={me ? "You" : name}
      onPress={me ? undefined : menu}
      right={
        tag ? (
          <View style={[styles.tag, { borderColor: colors.border }]}>
            <AppText size={11} weight="700" muted>
              {tag}
            </AppText>
          </View>
        ) : (
          <View />
        )
      }
    />
  );
}

function CodeRow({ label, code }: { label: string; code: string }) {
  const colors = useTheme();
  return (
    <Row
      icon="key-outline"
      title={code}
      subtitle={label}
      right={<Ionicons name="copy-outline" size={18} color={colors.muted} />}
      onPress={() => {
        void Clipboard.setStringAsync(code);
        toast.success("Copied");
      }}
    />
  );
}

function Count({ n }: { n: number }) {
  return (
    <AppText muted size={14}>
      {n ? String(n) : "None"}
    </AppText>
  );
}

function Badge({ text, strong, danger }: { text: string; strong?: boolean; danger?: boolean }) {
  const colors = useTheme();
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: danger ? "rgba(239,68,68,0.12)" : strong ? colors.accentSoft : colors.surface, borderColor: colors.border },
      ]}
    >
      <AppText size={12} weight="600" style={danger ? { color: colors.danger } : undefined}>
        {text}
      </AppText>
    </View>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const styles = StyleSheet.create({
  badges: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, marginTop: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  day: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  sessionIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  tag: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
});
