import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Image, Pressable, Share, StyleSheet, Switch, View } from "react-native";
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
import { Notice, PageShell, Panel, Pill } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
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
import { streakBalance } from "@/src/lib/streak";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const AUDIENCE: Record<string, string> = {
  everyone: "Open to everyone",
  school: "One school",
  campus: "One campus",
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
      const [bal, streak] = await Promise.all([walletBalance(user.id), streakBalance(user.id).catch(() => 0)]);
      const ok = await new Promise<boolean>((resolve) =>
        notify(
          "Join with wallet?",
          `Monthly: ${naira(room.price)}\nBalance: ${naira(bal)}${streak > 0 ? ` + streak ${naira(streak)}` : ""}`,
          [
            { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
            { text: "Pay & join", onPress: () => resolve(true) },
          ],
        ),
      );
      if (!ok) return;
    }
    if (paid && !(await confirm(`Pay ${naira(room.price)} to join ${room.title}`))) return;
    setBusy(true);
    try {
      const r = await rpc<{ status: "joined" | "waitlist"; position?: number }>("room_join", { p_room: room.id });
      if (r.status === "waitlist") {
        toast.success("Waitlisted", `Position ${r.position ?? 1}.`);
      } else {
        toast.success("Joined room");
      }
      await load();
    } catch (e) {
      const msg = errorText(e);
      notify(
        "Couldn't join",
        msg,
        /wallet|balance|insufficient/i.test(msg)
          ? [{ text: "Top up wallet", onPress: () => router.push("/wallet" as never) }, { text: "Close", style: "cancel" }]
          : undefined,
      );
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
        toast.success(waiting ? "Left waitlist" : "Left room");
        await load();
      } catch (e) {
        toast.error("Couldn't leave", errorText(e));
      }
    };
    const paidUntil =
      !waiting && room.billing === "monthly" && room.me.period_end && new Date(room.me.period_end).getTime() > Date.now()
        ? room.me.period_end
        : null;
    if (paidUntil && room.me.auto_renew) {
      notify(
        `Leave ${room.title}?`,
        `Paid until ${formatWhen(paidUntil)}. Stop renewing or leave now.`,
        [
          { text: "Stay", style: "cancel" },
          { text: "Stop renewing", onPress: () => void setAutoRenew(false) },
          { text: "Leave now", style: "destructive", onPress: () => void doLeave() },
        ],
      );
      return;
    }
    notify(
      waiting ? "Leave waitlist?" : `Leave ${room.title}?`,
      paidUntil ? `Paid until ${formatWhen(paidUntil)} (not refunded).` : undefined,
      [
        { text: "Stay", style: "cancel" },
        { text: "Leave", style: "destructive", onPress: () => void doLeave() },
      ],
    );
  }

  async function refund() {
    if (!room) return;
    const hours = Number(room.me.refund_hours ?? 24);
    notify("Request refund?", `Available within ${hours}h before attending a class.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Refund",
        style: "destructive",
        onPress: async () => {
          try {
            await rpc("room_request_refund", { p_room: room.id });
            toast.success("Refunded to wallet");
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
      if (!on && room.me.period_end) toast.success("Renewal stopped", `Access until ${formatWhen(room.me.period_end)}.`);
    } catch (e) {
      toast.error("Couldn't update", errorText(e));
    }
  }

  async function joinLive() {
    if (!live) return;
    try {
      const r = await rpc<{ room_name: string; mode: string; title: string }>("join_room_session", { p_session: live.id });
      router.push({
        pathname: "/live/[room]",
        params: {
          room: r.room_name,
          mode: r.mode === "voice" ? "voice" : "video",
          title: r.title || live.title,
        },
      });
    } catch (e) {
      toast.error("Couldn't join class", errorText(e));
    }
  }

  async function shareRoom() {
    if (!room) return;
    await Share.share({
      message: `Join "${room.title}" on CampusOS\n${WEB_URL}/r/${room.slug}${room.invite_code ? `\nCode: ${room.invite_code}` : ""}`,
    });
  }

  if (loading) return <PageShell title="Room" loading>{null}</PageShell>;
  if (error || !room) {
    return (
      <PageShell title="Room">
        <Notice tone="danger">{error ?? "Room not available."}</Notice>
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
      {live ? <Button title={`Join live: ${live.title}`} onPress={joinLive} /> : null}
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
          {room.me.offer_until ? <Notice tone="success">Seat held until {formatWhen(room.me.offer_until)}.</Notice> : null}
          <Button title={room.billing === "free" ? "Join room" : `Join · ${naira(room.price)}/month`} loading={busy} onPress={join} />
        </>
      ) : (
        <Button
          title={`On waitlist${room.me.waitlist_position ? ` · #${room.me.waitlist_position}` : ""}`}
          variant="secondary"
          disabled
        />
      )}
      <Button title="Leave waitlist" variant="ghost" compact onPress={leave} />
    </View>
  ) : room.problem ? (
    <Notice tone="warn">{room.problem}</Notice>
  ) : room.status !== "published" ? (
    <Notice tone="warn">Room is not open for new members.</Notice>
  ) : (
    <Button
      title={room.full ? "Join waitlist" : room.billing === "free" ? "Join room" : `Join · ${naira(room.price)}/month`}
      loading={busy}
      onPress={join}
    />
  );

  const levelText = levelLabel(room.tutor.level);

  return (
    <PageShell title={room.title} onRefresh={load} footer={footer}>
      <View style={[styles.cover, { backgroundColor: colors.soft }]}>
        {room.cover_url ? (
          <Image source={{ uri: room.cover_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        ) : (
          <Ionicons name="school-outline" size={48} color={colors.accent} />
        )}
      </View>

      <View style={{ gap: 8 }}>
        <Pressable
          onPress={() => router.push(`/explore/business/${room.tutor.id}` as never)}
          style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
        >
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
          <Ionicons name="chevron-forward" size={16} color={colors.muted} />
        </Pressable>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Pill label={categoryLabel(room.category)} />
          <Pill label={room.billing === "free" ? "Free" : `${naira(room.price)}/month`} />
          <Pill label={`${room.member_count}${room.capacity ? `/${room.capacity}` : ""} members`} />
          {room.status === "paused" ? <Pill label="Paused" tone="warn" /> : null}
        </View>
      </View>

      <Select label="Section" value={tab} options={tabs} onChange={setTab} />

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
            <AppText weight="700">Audience</AppText>
            <AppText size={14}>
              {AUDIENCE[room.audience_type] ?? "Everyone"}
              {room.level ? ` · ${room.level} level` : ""}
            </AppText>
          </Panel>
          {room.rules ? (
            <Panel>
              <AppText weight="700">Rules</AppText>
              <AppText size={14}>{room.rules}</AppText>
            </Panel>
          ) : null}

          {member ? (
            <>
              <Panel>
                <AppText weight="700">Membership</AppText>
                {room.status === "paused" ? (
                  <Notice tone="warn">Room paused by tutor.</Notice>
                ) : room.status === "closed" ? (
                  <Notice tone="warn">Room closed.</Notice>
                ) : null}
                {room.billing === "monthly" && room.me.period_end ? (
                  <>
                    <AppText size={14}>
                      {room.me.sub_status === "past_due"
                        ? `Renewal failed · top up ${naira(room.price)}`
                        : `Paid until ${formatWhen(room.me.period_end)}`}
                    </AppText>
                    {room.me.sub_status === "past_due" ? (
                      <Button title="Top up wallet" variant="secondary" compact onPress={() => router.push("/wallet" as never)} />
                    ) : null}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                      <AppText size={14} style={{ flex: 1 }}>
                        Auto-renew
                      </AppText>
                      <Switch value={!!room.me.auto_renew} onValueChange={setAutoRenew} trackColor={{ true: colors.accent }} />
                    </View>
                  </>
                ) : (
                  <AppText size={14}>Active member</AppText>
                )}
                {room.me.can_refund ? <Button title="Request refund" variant="secondary" compact onPress={refund} /> : null}
              </Panel>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button title="Share" variant="secondary" compact onPress={shareRoom} style={{ flex: 1 }} />
                {room.me.status === "active" && room.me.role !== "owner" ? (
                  <Button title="Leave" variant="danger" compact onPress={leave} style={{ flex: 1 }} />
                ) : null}
              </View>
              {room.invite_code ? (
                <AppText muted size={12} style={{ textAlign: "center" }}>
                  Code: {room.invite_code}
                </AppText>
              ) : null}
              <Pressable onPress={() => router.push("/study/notes" as never)}>
                <AppText size={13} style={{ color: colors.accent, textAlign: "center" }}>
                  Open AI study notes →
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
