import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Image, Linking, Pressable, Share, StyleSheet, Switch, View } from "react-native";
import { WEB_URL } from "@/src/components/community/post-card";
import {
  ClassesSection,
  DebatesSection,
  FilesSection,
  GroupsSection,
  MembersSection,
  QuizzesSection,
  ReviewsSection,
} from "@/src/components/community/room-sections";
import { Notice, PageShell, Panel, Pill, ScrollChips } from "@/src/components/page";
import { Avatar, AppText, Button } from "@/src/components/ui";
import {
  categoryLabel,
  errorText,
  formatWhen,
  levelLabel,
  naira,
  rpc,
  type RoomDetail,
  type RoomSession,
} from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import { useAuth } from "@/src/lib/auth";
import { usePayAuth } from "@/src/lib/pay-auth";
import { supabase } from "@/src/lib/supabase";
import { walletBalance } from "@/src/lib/wallet";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const AUDIENCE: Record<string, string> = {
  everyone: "Open to everyone",
  school: "Students of one school",
  campus: "Students of one campus",
  department: "One department",
  level: "One level",
  prep: "Exam-prep students",
};

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const { confirm } = usePayAuth();
  const { user } = useAuth();
  const [room, setRoom] = useState<RoomDetail | null>(null);
  const [live, setLive] = useState<RoomSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("about");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await rpc<RoomDetail>("room_detail", { p_room: id });
      setRoom(r);
      setError(null);
      const { data } = await supabase
        .from("room_sessions")
        .select("id, room_id, title, mode, scheduled_at, ends_at, status, notes")
        .eq("room_id", id)
        .eq("status", "live")
        .limit(1);
      setLive(((data ?? [])[0] as RoomSession | undefined) ?? null);
    } catch (e) {
      setError(errorText(e, "This room is not available."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const member = room?.me.status === "active" || !!room?.can_manage;

  async function join() {
    if (!room) return;
    const paid = room.billing === "monthly" && !room.full;
    if (paid && user) {
      const bal = await walletBalance(user.id);
      const ok = await new Promise<boolean>((resolve) =>
        notify("Join with your wallet?", `Monthly fee: ${naira(room.price)}\n\nBalance now: ${naira(bal)}\nBalance after: ${bal >= Number(room.price) ? naira(bal - Number(room.price)) : "Not enough, add money first"}`, [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Pay and join", onPress: () => resolve(true) },
        ]),
      );
      if (!ok) return;
    }
    if (paid && !(await confirm(`Pay ${naira(room.price)} to join ${room.title}`))) return;
    setBusy(true);
    try {
      const r = await rpc<{ status: "joined" | "waitlist"; position?: number }>("room_join", { p_room: room.id });
      if (r.status === "waitlist") {
        toast.success("You are on the waitlist", `Position ${r.position ?? 1}. We will tell you when a seat opens.`);
      } else {
        toast.success("You joined", paid ? "Your wallet was charged." : "Welcome to the room.");
      }
      await load();
    } catch (e) {
      const msg = errorText(e);
      notify("Couldn't join", msg, /wallet|balance|insufficient/i.test(msg) ? [{ text: "Top up wallet", onPress: () => router.push("/wallet" as never) }, { text: "Close", style: "cancel" }] : undefined);
    } finally {
      setBusy(false);
    }
  }

  function leave() {
    if (!room) return;
    const waiting = room.me.status === "waitlist";
    const doLeave = async () => {
      try {
        await rpc("room_leave", { p_room: room.id });
        toast.success(waiting ? "You left the waitlist" : "You left the room");
        await load();
      } catch (e) {
        toast.error("Couldn't leave", errorText(e));
      }
    };
    const paidUntil =
      !waiting && room.billing === "monthly" && room.me.period_end && new Date(room.me.period_end).getTime() > Date.now() ? room.me.period_end : null;
    if (paidUntil && room.me.auto_renew) {
      notify(
        `Leave ${room.title}?`,
        `You paid until ${formatWhen(paidUntil)}. Stop renewing to keep your access until then, or leave now. Leaving now does not refund the rest of the month.`,
        [
          { text: "Stay", style: "cancel" },
          { text: "Stop renewing", onPress: () => void setAutoRenew(false) },
          { text: "Leave now", style: "destructive", onPress: () => void doLeave() },
        ],
      );
      return;
    }
    notify(
      waiting ? "Leave the waitlist?" : `Leave ${room.title}?`,
      paidUntil
        ? `You lose access now. The rest of the month (until ${formatWhen(paidUntil)}) is not refunded.`
        : waiting
          ? "You will lose your place in the queue."
          : "You can rejoin any time.",
      [
        { text: "Stay", style: "cancel" },
        { text: "Leave", style: "destructive", onPress: () => void doLeave() },
      ],
    );
  }

  async function refund() {
    if (!room) return;
    const hours = Number(room.me.refund_hours ?? 24);
    notify("Ask for a refund?", `You can do this within ${hours} hours of paying, before you attend a class. You will leave the room.`, [
      { text: "Keep room", style: "cancel" },
      {
        text: "Refund me",
        style: "destructive",
        onPress: async () => {
          try {
            await rpc("room_request_refund", { p_room: room.id });
            toast.success("Refunded", "The money is back in your wallet.");
            await load();
          } catch (e) {
            toast.error("Couldn't refund", errorText(e));
          }
        },
      },
    ]);
  }

  async function setAutoRenew(on: boolean) {
    if (!room) return;
    try {
      await rpc("set_room_auto_renew", { p_room: room.id, p_on: on });
      setRoom({ ...room, me: { ...room.me, auto_renew: on } });
      if (!on && room.me.period_end) toast.success("Renewal stopped", `You keep access until ${formatWhen(room.me.period_end)}.`);
    } catch (e) {
      toast.error("Couldn't change that", errorText(e));
    }
  }

  async function joinLive() {
    if (!live) return;
    try {
      const r = await rpc<{ join_url: string }>("join_room_session", { p_session: live.id });
      await Linking.openURL(r.join_url);
    } catch (e) {
      toast.error("Couldn't join the class", errorText(e));
    }
  }

  async function shareRoom() {
    if (!room) return;
    await Share.share({ message: `Join "${room.title}" on CampusOS\n${WEB_URL}/r/${room.slug}${room.invite_code ? `\nInvite code: ${room.invite_code}` : ""}` });
  }

  if (loading) return <PageShell title="Room" loading>{null}</PageShell>;
  if (error || !room) {
    return (
      <PageShell title="Room">
        <Notice tone="danger">{error ?? "This room is not available."}</Notice>
      </PageShell>
    );
  }

  const tabs = member
    ? [
        { value: "about", label: "About" },
        { value: "classes", label: "Classes" },
        { value: "files", label: "Files" },
        { value: "quizzes", label: "Quizzes" },
        { value: "debates", label: "Debates" },
        { value: "groups", label: "Groups" },
        { value: "members", label: "Members" },
        { value: "reviews", label: "Reviews" },
      ]
    : [
        { value: "about", label: "About" },
        { value: "classes", label: "Schedule" },
        { value: "reviews", label: "Reviews" },
      ];

  const footer = member ? (
    <View style={{ gap: 10 }}>
      {live ? <Button title={`Join live class: ${live.title}`} onPress={joinLive} /> : null}
      {room.conversation_id ? (
        <Button
          title="Open room chat"
          variant={live ? "secondary" : "primary"}
          onPress={() => router.push(`/inbox/${room.conversation_id}` as never)}
        />
      ) : null}
    </View>
  ) : room.me.status === "waitlist" ? (
    <View style={{ gap: 8 }}>
      {room.me.offer_until || (!room.full && room.status === "published") ? (
        <>
          {room.me.offer_until ? <Notice tone="success">A seat is yours until {formatWhen(room.me.offer_until)}. Join before then to keep it.</Notice> : null}
          <Button title={room.billing === "free" ? "Join room" : `Join · ${naira(room.price)}/month`} loading={busy} onPress={join} />
        </>
      ) : (
        <Button
          title={`You are on the waitlist${room.me.waitlist_position ? ` · number ${room.me.waitlist_position}` : ""}`}
          variant="secondary"
          disabled
        />
      )}
      <Button title="Leave the waitlist" variant="ghost" compact onPress={leave} />
    </View>
  ) : room.problem ? (
    <Notice tone="warn">{room.problem}</Notice>
  ) : room.status !== "published" ? (
    <Notice tone="warn">This room is not taking new members right now.</Notice>
  ) : (
    <Button
      title={room.full ? "Join the waitlist" : room.billing === "free" ? "Join room" : `Join · ${naira(room.price)}/month`}
      loading={busy}
      onPress={join}
    />
  );

  const levelText = levelLabel(room.tutor.level);

  return (
    <PageShell title={room.title} onRefresh={load} footer={footer}>
      <View style={[styles.cover, { backgroundColor: colors.soft }]}>
        {room.cover_url ? <Image source={{ uri: room.cover_url }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <Ionicons name="school-outline" size={48} color={colors.accent} />}
      </View>

      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Avatar label={room.tutor.name} size={36} uri={room.tutor.logo} />
          <View style={{ flex: 1 }}>
            <AppText weight="700">{room.tutor.name}</AppText>
            {levelText ? (
              <AppText size={12} muted>
                {levelText}
              </AppText>
            ) : null}
          </View>
          {room.rating_count > 0 ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Ionicons name="star" size={15} color="#f59e0b" />
              <AppText weight="700">{Number(room.rating_avg).toFixed(1)}</AppText>
              <AppText muted size={12}>
                ({room.rating_count})
              </AppText>
            </View>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Pill label={categoryLabel(room.category)} />
          <Pill label={room.billing === "free" ? "Free" : `${naira(room.price)}/month`} />
          <Pill label={`${room.member_count}${room.capacity ? `/${room.capacity}` : ""} members`} />
          {room.status === "paused" ? <Pill label="Paused" tone="warn" /> : null}
        </View>
      </View>

      <ScrollChips options={tabs} value={tab} onChange={setTab} />

      {tab === "about" ? (
        <View style={{ gap: 12 }}>
          {room.summary ? <AppText size={16}>{room.summary}</AppText> : null}
          {room.description ? <AppText size={14} style={{ opacity: 0.9 }}>{room.description}</AppText> : null}
          {room.topics.length ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {room.topics.map((t) => (
                <Pill key={t} label={t} />
              ))}
            </View>
          ) : null}
          <Panel>
            <AppText weight="700">Who can join</AppText>
            <AppText size={14}>
              {AUDIENCE[room.audience_type] ?? "Everyone"}
              {room.level ? ` · ${room.level} level` : ""}
            </AppText>
          </Panel>
          {room.rules ? (
            <Panel>
              <AppText weight="700">Room rules</AppText>
              <AppText size={14}>{room.rules}</AppText>
            </Panel>
          ) : null}
          {room.schedule.length ? (
            <Panel>
              <AppText weight="700">Classes</AppText>
              <AppText size={14}>{room.schedule.length} scheduled slot{room.schedule.length === 1 ? "" : "s"} per week. See the Classes tab.</AppText>
            </Panel>
          ) : null}

          {member ? (
            <>
              <Panel>
                <AppText weight="700">Your membership</AppText>
                {room.status === "paused" ? (
                  <Notice tone="warn">The tutor has paused this room for now. Your access and chat are safe.</Notice>
                ) : room.status === "closed" ? (
                  <Notice tone="warn">This room has closed. You will not be charged again.</Notice>
                ) : null}
                {room.billing === "monthly" && room.me.period_end ? (
                  <>
                    <AppText size={14}>
                      {room.me.sub_status === "past_due"
                        ? `Your renewal failed. Add ${naira(room.price)} to your wallet to keep your seat.`
                        : room.me.auto_renew
                          ? `Paid until ${formatWhen(room.me.period_end)}`
                          : `Paid until ${formatWhen(room.me.period_end)}. Your access ends then.`}
                    </AppText>
                    {room.me.sub_status === "past_due" ? (
                      <Button title="Top up wallet" variant="secondary" compact onPress={() => router.push("/wallet" as never)} />
                    ) : null}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                      <AppText size={14} style={{ flex: 1 }}>
                        Renew automatically from my wallet
                      </AppText>
                      <Switch value={!!room.me.auto_renew} onValueChange={setAutoRenew} trackColor={{ true: colors.accent }} />
                    </View>
                  </>
                ) : (
                  <AppText size={14}>You are in this room.</AppText>
                )}
                {room.me.can_refund ? <Button title="Ask for a refund" variant="secondary" compact onPress={refund} /> : null}
              </Panel>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button title="Share room" variant="secondary" compact onPress={shareRoom} style={{ flex: 1 }} />
                {room.me.status === "active" && room.me.role !== "owner" ? <Button title="Leave room" variant="danger" compact onPress={leave} style={{ flex: 1 }} /> : null}
              </View>
              {room.invite_code ? (
                <AppText muted size={12} style={{ textAlign: "center" }}>
                  Invite code: {room.invite_code}
                </AppText>
              ) : null}
              <Pressable onPress={() => router.push("/study/notes" as never)}>
                <AppText size={13} style={{ color: colors.accent, textAlign: "center" }}>
                  Turn room files into flashcards and practice questions
                </AppText>
              </Pressable>
            </>
          ) : null}
        </View>
      ) : null}

      {tab === "classes" ? <ClassesSection room={room} reload={load} /> : null}
      {tab === "files" ? <FilesSection room={room} reload={load} /> : null}
      {tab === "quizzes" ? <QuizzesSection room={room} reload={load} /> : null}
      {tab === "debates" ? <DebatesSection room={room} reload={load} /> : null}
      {tab === "groups" ? <GroupsSection room={room} reload={load} /> : null}
      {tab === "members" ? <MembersSection room={room} reload={load} /> : null}
      {tab === "reviews" ? <ReviewsSection room={room} reload={load} /> : null}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  cover: { height: 160, borderRadius: radii.md, overflow: "hidden", alignItems: "center", justifyContent: "center" },
});

