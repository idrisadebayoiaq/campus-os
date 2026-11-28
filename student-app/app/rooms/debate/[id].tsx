import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { Group, ListRow, Notice, PageShell, Panel, Pill } from "@/src/components/page";
import { AppText, Button } from "@/src/components/ui";
import { errorText, rpc } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

type Debate = {
  id: string;
  room_id: string;
  title: string;
  motion: string;
  turn_seconds: number;
  rounds: number;
  status: "draft" | "live" | "voting" | "closed";
  current_turn_id: string | null;
  voting_ends_at: string | null;
  votes_for: number;
  votes_against: number;
  winner: "for" | "against" | "tie" | null;
  summary: string | null;
};
type Turn = { id: string; seq: number; user_id: string; side: "for" | "against"; seconds: number; status: string; started_at: string | null };
type Speaker = { user_id: string; side: "for" | "against"; name: string };

export default function DebateScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const [debate, setDebate] = useState<Debate | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [voted, setVoted] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: auth } = await supabase.auth.getUser();
    setMe(auth.user?.id ?? null);
    const { data: d } = await supabase
      .from("room_debates")
      .select("id, room_id, title, motion, turn_seconds, rounds, status, current_turn_id, voting_ends_at, votes_for, votes_against, winner, summary")
      .eq("id", id)
      .maybeSingle();
    setDebate((d as Debate | null) ?? null);
    const [{ data: t }, { data: s }] = await Promise.all([
      supabase.from("room_debate_turns").select("id, seq, user_id, side, seconds, status, started_at").eq("debate_id", id).order("seq"),
      supabase.from("room_debate_speakers").select("user_id, side").eq("debate_id", id).order("position"),
    ]);
    setTurns((t as Turn[]) ?? []);
    const ids = ((s ?? []) as { user_id: string }[]).map((x) => x.user_id);
    const names: Record<string, string> = {};
    if (ids.length) {
      const { data: profs } = await supabase.from("profiles").select("id, preferred_name, first_name, full_name").in("id", ids);
      for (const p of profs ?? []) names[p.id] = p.preferred_name || p.first_name || p.full_name || "Speaker";
    }
    setSpeakers(((s ?? []) as { user_id: string; side: "for" | "against" }[]).map((x) => ({ ...x, name: names[x.user_id] ?? "Speaker" })));
    setLoading(false);
  }, [id]);

  useEffect(() => {
    void load();
    const poll = setInterval(() => void load(), 3000);
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [load]);

  async function vote(side: "for" | "against") {
    try {
      await rpc("debate_vote", { p_debate: id, p_side: side });
      setVoted(side);
      toast.success("Vote counted");
    } catch (e) {
      toast.error("Couldn't vote", errorText(e));
    }
  }

  if (loading) return <PageShell title="Debate" loading>{null}</PageShell>;
  if (!debate) return <PageShell title="Debate"><Notice tone="danger">This debate is not available.</Notice></PageShell>;

  const nameOf = (uid: string) => speakers.find((s) => s.user_id === uid)?.name ?? "Speaker";
  const current = turns.find((t) => t.id === debate.current_turn_id);
  const secondsLeft = current?.started_at ? Math.max(0, current.seconds - Math.floor((now - new Date(current.started_at).getTime()) / 1000)) : current?.seconds ?? 0;
  const isSpeaker = speakers.some((s) => s.user_id === me);
  const total = debate.votes_for + debate.votes_against;

  return (
    <PageShell title={debate.title} subtitle={debate.status === "live" ? "Live" : debate.status === "voting" ? "Voting open" : debate.status === "closed" ? "Finished" : "Starting soon"}>
      <Panel>
        <AppText muted size={12}>
          Motion
        </AppText>
        <AppText size={18} weight="700">
          {debate.motion}
        </AppText>
      </Panel>

      {debate.status === "live" && current ? (
        <Panel>
          <Pill label={current.side === "for" ? "For the motion" : "Against the motion"} tone={current.side === "for" ? "success" : "danger"} />
          <AppText size={20} weight="700">
            {current.user_id === me ? "Your turn to speak" : `${nameOf(current.user_id)} is speaking`}
          </AppText>
          <AppText size={40} weight="700">
            {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
          </AppText>
          {current.user_id === me ? <AppText muted size={13}>Your mic opens in the live class. Speak clearly and keep to the time.</AppText> : null}
        </Panel>
      ) : null}

      {debate.status === "voting" ? (
        <Panel>
          <AppText weight="700" size={16}>
            Who won you over?
          </AppText>
          {isSpeaker ? (
            <AppText muted size={13}>Speakers cannot vote.</AppText>
          ) : (
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button title="For" variant={voted === "for" ? "primary" : "secondary"} onPress={() => vote("for")} style={{ flex: 1 }} />
              <Button title="Against" variant={voted === "against" ? "primary" : "secondary"} onPress={() => vote("against")} style={{ flex: 1 }} />
            </View>
          )}
        </Panel>
      ) : null}

      {debate.status === "closed" || (debate.status === "voting" && total > 0) ? (
        <Panel>
          <AppText weight="700">{debate.status === "closed" ? (debate.winner === "tie" ? "It is a tie" : `${debate.winner === "for" ? "For" : "Against"} wins`) : "Votes so far"}</AppText>
          <View style={{ height: 10, borderRadius: 5, overflow: "hidden", flexDirection: "row", backgroundColor: colors.soft }}>
            <View style={{ flex: Math.max(debate.votes_for, 0.01), backgroundColor: colors.success }} />
            <View style={{ flex: Math.max(debate.votes_against, 0.01), backgroundColor: colors.danger }} />
          </View>
          <AppText size={13}>
            For {debate.votes_for} · Against {debate.votes_against}
          </AppText>
          {debate.summary ? <AppText size={14}>{debate.summary}</AppText> : null}
        </Panel>
      ) : null}

      <AppText weight="700" size={17}>
        Speakers
      </AppText>
      <Group>
        {speakers.map((s) => (
          <ListRow key={s.user_id} title={s.name + (s.user_id === me ? " (you)" : "")} right={<Pill label={s.side === "for" ? "For" : "Against"} tone={s.side === "for" ? "success" : "danger"} />} />
        ))}
      </Group>
    </PageShell>
  );
}
