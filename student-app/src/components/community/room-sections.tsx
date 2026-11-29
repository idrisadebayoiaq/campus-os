import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native";
import { Empty, Group, ListRow, Notice, Panel, Pill } from "@/src/components/page";
import { Avatar, AppText, Button, Input } from "@/src/components/ui";
import { pickDocuments } from "@/src/lib/chat-media";
import {
  WEEKDAYS,
  callAi,
  errorText,
  formatWhen,
  rpc,
  signedFileUrl,
  timeAgo,
  uploadPicked,
  type RoomDetail,
  type RoomSession,
} from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Props = { room: RoomDetail; reload: () => void };

function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const run = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fn());
    } catch (e) {
      toast.error("Couldn't load", errorText(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void run();
  }, [run]);
  return { data, loading, reload: run };
}

const Loading = () => {
  const colors = useTheme();
  return <ActivityIndicator color={colors.fg} style={{ marginVertical: 24 }} />;
};

/* ------------------------------ Classes ------------------------------ */

export function ClassesSection({ room }: Props) {
  const colors = useTheme();
  const member = room.me.status === "active" || room.can_manage;
  const { data, loading, reload } = useLoad(async () => {
    const { data: rows, error } = await supabase
      .from("room_sessions")
      .select("id, room_id, title, mode, scheduled_at, ends_at, status, notes")
      .eq("room_id", room.id)
      .in("status", ["scheduled", "live", "ended"])
      .order("scheduled_at", { ascending: true })
      .limit(60);
    if (error) throw error;
    return (rows ?? []) as RoomSession[];
  }, [room.id]);
  const [recap, setRecap] = useState<Record<string, { recap: string; points: string[]; homework: string[] } | "loading">>({});

  async function join(s: RoomSession) {
    try {
      const r = await rpc<{ room_name: string; mode: string; title: string }>("join_room_session", { p_session: s.id });
      router.push({
        pathname: "/live/[room]",
        params: {
          room: r.room_name,
          mode: r.mode === "voice" ? "voice" : "video",
          title: r.title || s.title,
        },
      });
    } catch (e) {
      toast.error("Couldn't join class", errorText(e));
    }
  }

  async function getRecap(s: RoomSession) {
    setRecap((p) => ({ ...p, [s.id]: "loading" }));
    try {
      const out = await callAi<{ recap: string; points: string[]; homework: string[] }>({ action: "recap", session_id: s.id });
      setRecap((p) => ({ ...p, [s.id]: out }));
    } catch (e) {
      setRecap((p) => {
        const { [s.id]: _x, ...rest } = p;
        return rest;
      });
      toast.error("Couldn't get the recap", errorText(e));
    }
  }

  const upcoming = (data ?? []).filter((s) => s.status !== "ended");
  const past = (data ?? []).filter((s) => s.status === "ended").reverse();

  return (
    <View style={{ gap: 14 }}>
      {room.schedule.length ? (
        <Panel>
          <AppText weight="700">Weekly schedule</AppText>
          {room.schedule.map((s) => (
            <View key={s.id} style={styles.line}>
              <Ionicons name={s.mode === "voice" ? "call-outline" : "videocam-outline"} size={16} color={colors.muted} />
              <AppText size={14} style={{ flex: 1 }}>
                {s.title} · {s.weekday != null ? WEEKDAYS[s.weekday] : s.on_date} {s.start_time.slice(0, 5)} · {s.duration_min} min
              </AppText>
            </View>
          ))}
        </Panel>
      ) : null}
      {loading ? (
        <Loading />
      ) : (
        <>
          <AppText weight="700" size={17}>
            Upcoming
          </AppText>
          {upcoming.length === 0 ? (
            <Empty icon="calendar-outline" title="No classes scheduled" body="You will get a notification when the tutor schedules one." />
          ) : (
            <Group>
              {upcoming.map((s) => (
                <ListRow
                  key={s.id}
                  icon={s.mode === "voice" ? "call-outline" : "videocam-outline"}
                  title={s.title}
                  subtitle={`${formatWhen(s.scheduled_at)} · ${s.mode === "voice" ? "Voice" : "Video"}`}
                  right={
                    s.status === "live" && member ? (
                      <Button title="Join now" compact onPress={() => join(s)} />
                    ) : s.status === "live" ? (
                      <Pill label="Live" tone="success" />
                    ) : undefined
                  }
                />
              ))}
            </Group>
          )}
          {member && past.length ? (
            <>
              <AppText weight="700" size={17}>
                Past classes
              </AppText>
              {past.slice(0, 10).map((s) => {
                const r = recap[s.id];
                return (
                  <Panel key={s.id}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <AppText weight="600">{s.title}</AppText>
                        <AppText muted size={12}>
                          {formatWhen(s.scheduled_at)}
                        </AppText>
                      </View>
                      {!r ? <Button title="AI recap" variant="secondary" compact onPress={() => getRecap(s)} /> : null}
                    </View>
                    {r === "loading" ? <Loading /> : null}
                    {r && r !== "loading" ? (
                      <View style={{ gap: 6 }}>
                        <AppText size={14}>{r.recap}</AppText>
                        {r.points?.map((p, i) => (
                          <AppText key={i} size={13}>
                            • {p}
                          </AppText>
                        ))}
                        {r.homework?.length ? (
                          <>
                            <AppText weight="700" size={13}>
                              To do
                            </AppText>
                            {r.homework.map((h, i) => (
                              <AppText key={i} size={13}>
                                • {h}
                              </AppText>
                            ))}
                          </>
                        ) : null}
                      </View>
                    ) : null}
                  </Panel>
                );
              })}
            </>
          ) : null}
        </>
      )}
      <Pressable onPress={reload} style={{ alignSelf: "center" }}>
        <AppText muted size={12}>
          Refresh
        </AppText>
      </Pressable>
    </View>
  );
}

/* ------------------------------ Files ------------------------------ */

type RoomFile = { id: string; name: string; path: string; mime: string | null; size_bytes: number; created_at: string };

export function FilesSection({ room }: Props) {
  const colors = useTheme();
  const member = room.me.status === "active" || room.can_manage;
  const { data, loading, reload } = useLoad(async () => {
    const { data: rows, error } = await supabase
      .from("room_files")
      .select("id, name, path, mime, size_bytes, created_at")
      .eq("room_id", room.id)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    return (rows ?? []) as RoomFile[];
  }, [room.id]);
  const [canUpload, setCanUpload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);

  useEffect(() => {
    void rpc<boolean>("room_can_upload", { p_room: room.id }).then(setCanUpload).catch(() => setCanUpload(false));
  }, [room.id]);

  async function open(f: RoomFile) {
    const url = await signedFileUrl("room-files", f.path);
    if (url) await Linking.openURL(url);
    else toast.error("Couldn't open that file");
  }

  async function upload() {
    try {
      const picked = await pickDocuments();
      if (!picked.length) return;
      setBusy(true);
      for (const f of picked) {
        const path = await uploadPicked("room-files", room.id, f);
        await rpc("add_room_file", { p_room: room.id, p_name: f.name, p_path: path, p_mime: f.mime, p_size: f.size ?? 0 });
      }
      toast.success("File added");
      reload();
    } catch (e) {
      toast.error("Couldn't upload", errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function ask(f: RoomFile) {
    if (!question.trim()) return;
    setThinking(true);
    setAnswer(null);
    try {
      const out = await callAi<{ answer: string }>({ action: "ask_file", room_file_id: f.id, question });
      setAnswer(out.answer);
    } catch (e) {
      toast.error("Couldn't ask the AI", errorText(e));
    } finally {
      setThinking(false);
    }
  }

  async function toNotes(f: RoomFile) {
    try {
      await rpc("add_study_note", { p_title: f.name.replace(/\.[^.]+$/, ""), p_kind: "room_file", p_ref: f.id, p_mime: f.mime });
      toast.success("Added to My study notes", "Open it to make flashcards, a summary or practice questions.");
    } catch (e) {
      toast.error("Couldn't add it", errorText(e));
    }
  }

  if (!member) return <Notice icon="lock-closed-outline">Join the room to see its files.</Notice>;
  return (
    <View style={{ gap: 12 }}>
      {canUpload ? <Button title="Add a file" variant="secondary" loading={busy} onPress={upload} /> : null}
      {loading ? (
        <Loading />
      ) : !data?.length ? (
        <Empty icon="document-outline" title="No files yet" body="Notes, slides and past questions shared in this room appear here." />
      ) : (
        data.map((f) => (
          <Panel key={f.id}>
            <Pressable onPress={() => open(f)} style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
              <Ionicons name="document-text-outline" size={22} color={colors.fg} />
              <View style={{ flex: 1 }}>
                <AppText weight="600" numberOfLines={1}>
                  {f.name}
                </AppText>
                <AppText muted size={12}>
                  {timeAgo(f.created_at)} ago · {f.size_bytes ? `${Math.max(1, Math.round(f.size_bytes / 1024))} KB` : ""}
                </AppText>
              </View>
            </Pressable>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button title="Ask AI" compact variant="secondary" onPress={() => { setAsking(asking === f.id ? null : f.id); setAnswer(null); setQuestion(""); }} />
              <Button title="Add to my notes" compact variant="secondary" onPress={() => toNotes(f)} />
            </View>
            {asking === f.id ? (
              <View style={{ gap: 8 }}>
                <Input value={question} onChangeText={setQuestion} placeholder="Ask something about this file" />
                <Button title="Ask" compact loading={thinking} onPress={() => ask(f)} disabled={!question.trim()} />
                {answer ? (
                  <View style={[styles.answer, { backgroundColor: colors.soft }]}>
                    <AppText size={14}>{answer}</AppText>
                  </View>
                ) : null}
              </View>
            ) : null}
          </Panel>
        ))
      )}
    </View>
  );
}

/* ------------------------------ Quizzes ------------------------------ */

type QuizRow = {
  id: string;
  title: string;
  status: "draft" | "scheduled" | "live" | "closed";
  open_at: string | null;
  close_at: string | null;
  duration_min: number;
  attempts_allowed: number;
};

export function QuizzesSection({ room }: Props) {
  const member = room.me.status === "active" || room.can_manage;
  const { data, loading } = useLoad(async () => {
    const { data: rows, error } = await supabase
      .from("room_quizzes")
      .select("id, title, status, open_at, close_at, duration_min, attempts_allowed")
      .eq("room_id", room.id)
      .neq("status", "draft")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (rows ?? []) as QuizRow[];
  }, [room.id]);
  if (!member) return <Notice icon="lock-closed-outline">Join the room to take its quizzes.</Notice>;
  if (loading) return <Loading />;
  if (!data?.length) return <Empty icon="help-circle-outline" title="No quizzes yet" body="Your tutor will tell you when one opens." />;
  return (
    <Group>
      {data.map((q) => (
        <ListRow
          key={q.id}
          icon="help-circle-outline"
          title={q.title}
          subtitle={
            q.status === "live"
              ? `Open now · ${q.duration_min} min${q.close_at ? ` · closes ${formatWhen(q.close_at)}` : ""}`
              : q.status === "scheduled"
                ? `Opens ${formatWhen(q.open_at)} · ${q.duration_min} min`
                : "Closed · see results"
          }
          right={<Pill label={q.status === "live" ? "Start" : q.status === "closed" ? "Results" : "Soon"} tone={q.status === "live" ? "success" : "neutral"} />}
          onPress={q.status === "scheduled" ? undefined : () => router.push(`/rooms/quiz/${q.id}` as never)}
        />
      ))}
    </Group>
  );
}

/* ------------------------------ Debates ------------------------------ */

type DebateRow = { id: string; title: string; motion: string; status: "draft" | "live" | "voting" | "closed"; winner: string | null };

export function DebatesSection({ room }: Props) {
  const member = room.me.status === "active" || room.can_manage;
  const { data, loading } = useLoad(async () => {
    const { data: rows, error } = await supabase
      .from("room_debates")
      .select("id, title, motion, status, winner")
      .eq("room_id", room.id)
      .neq("status", "draft")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (rows ?? []) as DebateRow[];
  }, [room.id]);
  if (!member) return <Notice icon="lock-closed-outline">Join the room to watch its debates.</Notice>;
  if (loading) return <Loading />;
  if (!data?.length) return <Empty icon="mic-outline" title="No debates yet" body="Debates your tutor sets up show here." />;
  return (
    <Group>
      {data.map((d) => (
        <ListRow
          key={d.id}
          icon="mic-outline"
          title={d.title}
          subtitle={d.motion}
          numberOfLines={2}
          right={<Pill label={d.status === "live" ? "Live" : d.status === "voting" ? "Vote" : "Over"} tone={d.status === "closed" ? "neutral" : "success"} />}
          onPress={() => router.push(`/rooms/debate/${d.id}` as never)}
        />
      ))}
    </Group>
  );
}

/* ------------------------------ Groups ------------------------------ */

type GroupRow = { id: string; name: string; description: string; max_members: number; conversation_id: string | null };

export function GroupsSection({ room }: Props) {
  const member = room.me.status === "active" || room.can_manage;
  const [mine, setMine] = useState<Set<string>>(new Set());
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const { data, loading, reload } = useLoad(async () => {
    const { data: rows, error } = await supabase
      .from("room_groups")
      .select("id, name, description, max_members, conversation_id")
      .eq("room_id", room.id)
      .order("created_at");
    if (error) throw error;
    const list = (rows ?? []) as GroupRow[];
    if (list.length) {
      const { data: mem } = await supabase.from("room_group_members").select("group_id, user_id").in("group_id", list.map((g) => g.id));
      const { data: auth } = await supabase.auth.getUser();
      const c: Record<string, number> = {};
      const m = new Set<string>();
      for (const x of mem ?? []) {
        c[x.group_id] = (c[x.group_id] ?? 0) + 1;
        if (x.user_id === auth.user?.id) m.add(x.group_id);
      }
      setCounts(c);
      setMine(m);
    }
    return list;
  }, [room.id]);

  async function toggle(g: GroupRow) {
    try {
      await rpc(mine.has(g.id) ? "leave_room_group" : "join_room_group", { p_group: g.id });
      reload();
    } catch (e) {
      toast.error("Couldn't update the group", errorText(e));
    }
  }

  async function create() {
    if (name.trim().length < 2) return;
    setCreating(true);
    try {
      await rpc("create_room_group", { p_room: room.id, p_name: name.trim() });
      setName("");
      reload();
    } catch (e) {
      toast.error("Couldn't create the group", errorText(e));
    } finally {
      setCreating(false);
    }
  }

  if (!member) return <Notice icon="lock-closed-outline">Join the room to use study groups.</Notice>;
  if (loading) return <Loading />;
  return (
    <View style={{ gap: 12 }}>
      {room.members_can_group || room.can_manage ? (
        <Panel>
          <AppText weight="700">Start a study group</AppText>
          <Input value={name} onChangeText={setName} placeholder="Group name" />
          <Button title="Create group" compact loading={creating} onPress={create} disabled={name.trim().length < 2} />
        </Panel>
      ) : null}
      {!data?.length ? (
        <Empty icon="people-circle-outline" title="No groups yet" body="Small groups let you study together with their own chat." />
      ) : (
        data.map((g) => {
          const joined = mine.has(g.id);
          return (
            <Panel key={g.id}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <AppText weight="700">{g.name}</AppText>
                  <AppText muted size={12}>
                    {counts[g.id] ?? 0}/{g.max_members} members
                  </AppText>
                </View>
                {joined && g.conversation_id ? (
                  <Button title="Chat" compact onPress={() => router.push(`/inbox/${g.conversation_id}` as never)} />
                ) : null}
                <Button title={joined ? "Leave" : "Join"} compact variant="secondary" onPress={() => toggle(g)} />
              </View>
            </Panel>
          );
        })
      )}
    </View>
  );
}

/* ------------------------------ Members ------------------------------ */

type MemberRow = { user_id: string; name: string; avatar_url: string | null; role: string; status: string; classes_attended: number };

export function MembersSection({ room }: Props) {
  const member = room.me.status === "active" || room.can_manage;
  const { data, loading } = useLoad(() => (member ? rpc<MemberRow[]>("room_member_list", { p_room: room.id }) : Promise.resolve([])), [room.id, member]);
  if (!member) return <Notice icon="lock-closed-outline">Join the room to see who else is in it.</Notice>;
  if (loading) return <Loading />;
  const list = (data ?? []).filter((m) => m.status === "active");
  return (
    <Group>
      {list.map((m) => (
        <ListRow
          key={m.user_id}
          title={m.name}
          subtitle={m.role === "owner" ? "Tutor" : m.role === "admin" ? "Room admin" : `${m.classes_attended} classes attended`}
          onPress={() => router.push(`/people/${m.user_id}` as never)}
          right={<Avatar label={m.name} size={34} uri={m.avatar_url} />}
        />
      ))}
    </Group>
  );
}

/* ------------------------------ Reviews ------------------------------ */

type ReviewRow = { user_id: string; name: string; rating: number; comment: string; tutor_reply: string | null; created_at: string };

export function ReviewsSection({ room, reload }: Props) {
  const colors = useTheme();
  const { data, loading, reload: refresh } = useLoad(() => rpc<ReviewRow[]>("room_review_list", { p_room: room.id, p_limit: 40 }), [room.id]);
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const canReview = room.me.status === "active" && room.me.attended && !room.me.reviewed;

  async function submit() {
    setSaving(true);
    try {
      await rpc("review_room", { p_room: room.id, p_rating: stars, p_comment: comment.trim() });
      toast.success("Thanks for your review");
      setComment("");
      refresh();
      reload();
    } catch (e) {
      toast.error("Couldn't save your review", errorText(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={{ gap: 12 }}>
      {canReview ? (
        <Panel>
          <AppText weight="700">How was this room?</AppText>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable key={n} onPress={() => setStars(n)} hitSlop={6}>
                <Ionicons name={n <= stars ? "star" : "star-outline"} size={30} color="#f59e0b" />
              </Pressable>
            ))}
          </View>
          <Input value={comment} onChangeText={setComment} placeholder="Say a little about it (optional)" multiline style={{ minHeight: 70, textAlignVertical: "top" }} />
          <Button title="Post review" compact loading={saving} onPress={submit} />
        </Panel>
      ) : room.me.status === "active" && !room.me.attended ? (
        <Notice icon="information-circle-outline">You can leave a review after you attend a class here.</Notice>
      ) : null}
      {loading ? (
        <Loading />
      ) : !data?.length ? (
        <Empty icon="star-outline" title="No reviews yet" body="Reviews come from students who attended a class." />
      ) : (
        data.map((r) => (
          <Panel key={r.user_id}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <AppText weight="700" style={{ flex: 1 }}>
                {r.name}
              </AppText>
              <View style={{ flexDirection: "row" }}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <Ionicons key={n} name={n <= r.rating ? "star" : "star-outline"} size={14} color="#f59e0b" />
                ))}
              </View>
            </View>
            {r.comment ? <AppText size={14}>{r.comment}</AppText> : null}
            {r.tutor_reply ? (
              <View style={[styles.answer, { backgroundColor: colors.soft }]}>
                <AppText size={12} weight="700">
                  Tutor replied
                </AppText>
                <AppText size={13}>{r.tutor_reply}</AppText>
              </View>
            ) : null}
          </Panel>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  answer: { padding: 10, borderRadius: radii.sm, gap: 2 },
});
