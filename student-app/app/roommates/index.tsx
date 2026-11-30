import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Empty, PageShell, Panel, Pill, Section, Segmented } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { MatchRing, TraitChip } from "@/src/components/roommate-parts";
import { AppText, Avatar, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { getStudentCampus } from "@/src/lib/campus";
import { errorText, timeAgo } from "@/src/lib/community";
import { notify } from "@/src/lib/feedback";
import {
  budgetText,
  closeRoommatePost,
  moveInText,
  roommateFeed,
  roommateIncoming,
  roommateMyInterests,
  roommateRespond,
  roommateSummary,
  traitLabel,
  TRAITS,
  type Incoming,
  type MyInterest,
  type RoommateCard,
  type RoommateDetail,
  roommateDetail,
} from "@/src/lib/roommates";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Tab = "browse" | "mine";

const BUDGETS = [
  { value: "", label: "Any budget" },
  { value: "30000", label: "Up to ₦30k" },
  { value: "50000", label: "Up to ₦50k" },
  { value: "80000", label: "Up to ₦80k" },
  { value: "120000", label: "Up to ₦120k" },
];
const GENDERS = [
  { value: "", label: "Any gender" },
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
];
const SORTS = [
  { value: "match", label: "Best match" },
  { value: "new", label: "Newest" },
];

const go = (path: string) => router.push(path as Href);

export default function RoommatesScreen() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("browse");
  const [pending, setPending] = useState(0);
  const [hasPost, setHasPost] = useState(false);

  const refreshSummary = useCallback(() => {
    roommateSummary()
      .then((s) => {
        setPending(s.pending);
        setHasPost(s.has_post);
      })
      .catch(() => undefined);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (user) refreshSummary();
    }, [user, refreshSummary]),
  );

  return (
    <PageShell title="Room-mates" subtitle="Find who to share with">
      <Segmented<Tab>
        options={[
          { value: "browse", label: "Browse" },
          { value: "mine", label: pending ? `My post · ${pending}` : "My post" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "browse" ? (
        <Browse hasPost={hasPost} />
      ) : (
        <Mine onChanged={refreshSummary} />
      )}
    </PageShell>
  );
}

/* ------------------------------ Browse ------------------------------ */

function Browse({ hasPost }: { hasPost: boolean }) {
  const { user } = useAuth();
  const colors = useTheme();
  const [items, setItems] = useState<RoommateCard[] | null>(null);
  const [area, setArea] = useState("");
  const [gender, setGender] = useState("");
  const [budget, setBudget] = useState("");
  const [sort, setSort] = useState("match");
  const [areas, setAreas] = useState<{ value: string; label: string }[]>([{ value: "", label: "Any area" }]);

  useEffect(() => {
    if (!user) return;
    let off = false;
    void (async () => {
      const campus = await getStudentCampus(supabase, user.id).catch(() => null);
      if (!campus?.campusId) return;
      const { data } = await supabase.from("campus_areas").select("name").eq("campus_id", campus.campusId).order("name");
      if (!off && data) {
        setAreas([{ value: "", label: "Any area" }, ...(data as { name: string }[]).map((a) => ({ value: a.name, label: a.name }))]);
      }
    })();
    return () => {
      off = true;
    };
  }, [user]);

  const load = useCallback(() => {
    roommateFeed({ area, gender, budget: budget ? Number(budget) : null, sort })
      .then(setItems)
      .catch((e) => {
        setItems([]);
        notify("Couldn't load", errorText(e), undefined, { tone: "danger" });
      });
  }, [area, gender, budget, sort]);

  useFocusEffect(
    useCallback(() => {
      if (user) load();
    }, [user, load]),
  );

  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -20, flexGrow: 0 }}
        contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
      >
        <Select compact label="Area" value={area} options={areas} onChange={setArea} />
        <Select compact label="Gender" value={gender} options={GENDERS} onChange={setGender} />
        <Select compact label="Budget" value={budget} options={BUDGETS} onChange={setBudget} />
        <Select compact label="Sort" value={sort} options={SORTS} onChange={setSort} />
      </ScrollView>

      {!hasPost ? (
        <Pressable onPress={() => go("/roommates/new")} style={[styles.banner, { backgroundColor: colors.accentSoft }]}>
          <Ionicons name="sparkles-outline" size={18} color={colors.fg} />
          <AppText weight="600" size={13} style={{ flex: 1 }}>
            Post yours to see match %
          </AppText>
          <Ionicons name="chevron-forward" size={16} color={colors.fg} />
        </Pressable>
      ) : null}

      {items === null ? null : items.length === 0 ? (
        <Empty
          icon="people-outline"
          title="No posts yet"
          action={hasPost ? undefined : <Button title="Post yours" compact onPress={() => go("/roommates/new")} />}
        />
      ) : (
        <View style={{ gap: 12 }}>
          {items.map((c) => (
            <PostCard key={c.id} c={c} />
          ))}
        </View>
      )}
    </>
  );
}

function PostCard({ c }: { c: RoommateCard }) {
  const colors = useTheme();
  const budget = budgetText(c.budget_min, c.budget_max);
  const chips = TRAITS.filter((t) => c.traits?.[t.key]).slice(0, 4);
  return (
    <Pressable onPress={() => go(`/roommates/${c.id}`)} style={({ pressed }) => [styles.card, { backgroundColor: colors.surface, opacity: pressed ? 0.92 : 1 }]}>
      <View style={styles.row}>
        <Avatar label={c.name} uri={c.avatar_url} size={46} />
        <View style={{ flex: 1, gap: 1 }}>
          <AppText weight="700" size={16} numberOfLines={1}>
            {c.name}
          </AppText>
          <AppText muted size={12} numberOfLines={1}>
            {[c.gender === "male" ? "Male" : c.gender === "female" ? "Female" : "", c.level ? `${c.level}L` : "", timeAgo(c.created_at)]
              .filter(Boolean)
              .join(" · ")}
          </AppText>
        </View>
        <MatchRing pct={c.match_pct} />
      </View>
      <View style={styles.info}>
        {c.area ? (
          <View style={styles.infoItem}>
            <Ionicons name="location-outline" size={14} color={colors.muted} />
            <AppText size={13} weight="600">
              {c.area}
            </AppText>
          </View>
        ) : null}
        {budget ? (
          <View style={styles.infoItem}>
            <Ionicons name="wallet-outline" size={14} color={colors.muted} />
            <AppText size={13} weight="600">
              {budget}
            </AppText>
          </View>
        ) : null}
        <View style={styles.infoItem}>
          <Ionicons name="calendar-outline" size={14} color={colors.muted} />
          <AppText size={13} weight="600">
            {moveInText(c.move_in)}
          </AppText>
        </View>
      </View>
      {chips.length ? (
        <View style={styles.chips}>
          {chips.map((t) => (
            <TraitChip key={t.key} icon={t.icon} label={traitLabel(t.key, c.traits[t.key])} />
          ))}
        </View>
      ) : null}
      <View style={styles.row}>
        {c.my_interest ? <Pill label={c.my_interest === "accepted" ? "Matched" : c.my_interest === "pending" ? "Sent" : "Declined"} tone={c.my_interest === "accepted" ? "success" : "neutral"} /> : <View />}
        <View style={{ flex: 1 }} />
        <View style={[styles.view, { backgroundColor: colors.accent }]}>
          <AppText size={13} weight="700" style={{ color: colors.onAccent }}>
            View
          </AppText>
        </View>
      </View>
    </Pressable>
  );
}

/* ------------------------------ My post ------------------------------ */

function Mine({ onChanged }: { onChanged: () => void }) {
  const { user } = useAuth();
  const colors = useTheme();
  const [post, setPost] = useState<RoommateDetail | null | undefined>(undefined);
  const [incoming, setIncoming] = useState<Incoming[]>([]);
  const [sent, setSent] = useState<MyInterest[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from("roommate_posts")
      .select("id")
      .eq("user_id", user.id)
      .eq("status", "open")
      .maybeSingle();
    const [detail, inc, my] = await Promise.all([
      data?.id ? roommateDetail(data.id as string).catch(() => null) : Promise.resolve(null),
      roommateIncoming().catch(() => [] as Incoming[]),
      roommateMyInterests().catch(() => [] as MyInterest[]),
    ]);
    setPost(detail);
    setIncoming(inc);
    setSent(my);
    onChanged();
  }, [user, onChanged]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function respond(i: Incoming, accept: boolean) {
    setBusy(i.interest_id);
    try {
      const cid = await roommateRespond(i.interest_id, accept);
      await load();
      if (accept && cid) go(`/inbox/${cid}`);
    } catch (e) {
      notify("Couldn't update", errorText(e), undefined, { tone: "danger" });
    } finally {
      setBusy(null);
    }
  }

  function close(found: boolean) {
    if (!post) return;
    notify(found ? "Found a room-mate?" : "Close your post?", undefined, [
      { text: "Cancel", style: "cancel" },
      {
        text: found ? "Yes, found" : "Close",
        onPress: () => {
          closeRoommatePost(post.id, found)
            .then(() => load())
            .catch((e) => notify("Couldn't close", errorText(e), undefined, { tone: "danger" }));
        },
      },
    ]);
  }

  const summary = useMemo(() => {
    if (!post) return null;
    return TRAITS.filter((t) => post.traits?.[t.key]).slice(0, 4);
  }, [post]);

  if (post === undefined) return null;

  return (
    <>
      {!post ? (
        <Empty
          icon="home-outline"
          title="No post yet"
          action={<Button title="Post I'm looking" compact onPress={() => go("/roommates/new")} />}
        />
      ) : (
        <Panel>
          <View style={styles.row}>
            <View style={[styles.dot, { backgroundColor: colors.success }]} />
            <AppText weight="700" size={15} style={{ flex: 1 }}>
              Live
            </AppText>
            <Pressable onPress={() => go("/roommates/new")} hitSlop={8} style={styles.edit}>
              <Ionicons name="create-outline" size={16} color={colors.fg} />
              <AppText size={13} weight="700">
                Edit
              </AppText>
            </Pressable>
          </View>
          <View style={styles.info}>
            {post.area ? <TraitChip icon="location-outline" label={post.area} /> : null}
            {budgetText(post.budget_min, post.budget_max) ? <TraitChip icon="wallet-outline" label={budgetText(post.budget_min, post.budget_max)} /> : null}
            <TraitChip icon="calendar-outline" label={moveInText(post.move_in)} />
          </View>
          {summary?.length ? (
            <View style={styles.chips}>
              {summary.map((t) => (
                <TraitChip key={t.key} icon={t.icon} label={traitLabel(t.key, post.traits[t.key])} />
              ))}
            </View>
          ) : null}
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Button title="Found one" compact onPress={() => close(true)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button title="Close" variant="secondary" compact onPress={() => close(false)} />
            </View>
          </View>
        </Panel>
      )}

      {post && incoming.length ? (
        <Section title="Requests">
          <View style={{ gap: 10 }}>
            {incoming.map((i) => (
              <View key={i.interest_id} style={[styles.card, { backgroundColor: colors.surface }]}>
                <View style={styles.row}>
                  <Avatar label={i.name} uri={i.avatar_url} size={40} />
                  <View style={{ flex: 1 }}>
                    <AppText weight="700" numberOfLines={1}>
                      {i.name}
                    </AppText>
                    <AppText muted size={12} numberOfLines={1}>
                      {i.message || [i.level ? `${i.level}L` : "", timeAgo(i.created_at)].filter(Boolean).join(" · ")}
                    </AppText>
                  </View>
                  <MatchRing pct={i.match_pct} size={38} />
                </View>
                {i.status === "pending" ? (
                  <View style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <Button title="Accept" compact loading={busy === i.interest_id} onPress={() => void respond(i, true)} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button title="Decline" variant="secondary" compact disabled={busy === i.interest_id} onPress={() => void respond(i, false)} />
                    </View>
                  </View>
                ) : i.status === "accepted" && i.conversation_id ? (
                  <Button title="Chat" variant="secondary" compact onPress={() => go(`/inbox/${i.conversation_id}`)} />
                ) : (
                  <Pill label="Declined" />
                )}
              </View>
            ))}
          </View>
        </Section>
      ) : null}

      {sent.length ? (
        <Section title="I asked">
          <View style={{ gap: 8 }}>
            {sent.map((s) => (
              <Pressable
                key={s.interest_id}
                onPress={() => (s.status === "accepted" && s.conversation_id ? go(`/inbox/${s.conversation_id}`) : go(`/roommates/${s.post_id}`))}
                style={[styles.card, styles.row, { backgroundColor: colors.surface }]}
              >
                <Avatar label={s.name} uri={s.avatar_url} size={36} />
                <View style={{ flex: 1 }}>
                  <AppText weight="700" numberOfLines={1}>
                    {s.name}
                  </AppText>
                  <AppText muted size={12} numberOfLines={1}>
                    {[s.area, budgetText(s.budget_min, s.budget_max)].filter(Boolean).join(" · ")}
                  </AppText>
                </View>
                <Pill
                  label={s.status === "accepted" ? "Chat" : s.status === "pending" ? "Waiting" : "Declined"}
                  tone={s.status === "accepted" ? "success" : "neutral"}
                />
              </Pressable>
            ))}
          </View>
        </Section>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: radii.md },
  card: { borderRadius: radii.md, padding: 14, gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  info: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  infoItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  view: { paddingHorizontal: 18, paddingVertical: 8, borderRadius: radii.pill },
  dot: { width: 10, height: 10, borderRadius: 5 },
  edit: { flexDirection: "row", alignItems: "center", gap: 4 },
});
