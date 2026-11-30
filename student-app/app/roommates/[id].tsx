import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { Modal, Pressable, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Notice, PageShell, Panel, Section } from "@/src/components/page";
import { MatchRing, TraitChip } from "@/src/components/roommate-parts";
import { AppText, Avatar, Button } from "@/src/components/ui";
import { errorText } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import {
  budgetText,
  fits,
  moveInText,
  roommateChat,
  roommateDetail,
  roommateInterest,
  traitLabel,
  TRAITS,
  type RoommateDetail,
} from "@/src/lib/roommates";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const QUICK = ["Hi, let's talk", "Your budget fits mine", "Your criteria suit me"];

const go = (path: string) => router.push(path as Href);

export default function RoommateDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [d, setD] = useState<RoommateDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!id) {
      setMissing(true);
      setLoading(false);
      return;
    }
    roommateDetail(id)
      .then((x) => {
        setD(x);
        setMissing(false);
      })
      .catch(() => setMissing(true))
      .finally(() => setLoading(false));
  }, [id]);

  useFocusEffect(load);

  async function send() {
    if (!d) return;
    setBusy(true);
    try {
      await roommateInterest(d.id, text.trim());
      setSheet(false);
      setText("");
      toast.success("Sent");
      load();
    } catch (e) {
      notify("Couldn't send", errorText(e), undefined, { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  async function message() {
    if (!d) return;
    setBusy(true);
    try {
      const cid = await roommateChat(d.id);
      go(`/inbox/${cid}`);
    } catch (e) {
      notify("Not yet", errorText(e), undefined, { tone: "info" });
    } finally {
      setBusy(false);
    }
  }

  if (loading || !d) {
    return (
      <PageShell title="Room-mate" loading={loading}>
        {missing ? <Notice tone="warn">Post not found</Notice> : null}
      </PageShell>
    );
  }

  const budget = budgetText(d.budget_min, d.budget_max);
  const open = d.status === "open" && !d.expired;
  const wants = TRAITS.filter((t) => d.criteria?.[t.key] && d.criteria[t.key] !== "any");
  const about = TRAITS.filter((t) => d.traits?.[t.key]);
  const sub = [d.poster.level ? `${d.poster.level}L` : "", d.poster.department, d.poster.campus].filter(Boolean).join(" · ");

  const footer = d.is_mine ? (
    <Button title="Manage my post" onPress={() => router.replace("/roommates" as Href)} />
  ) : d.interest?.status === "accepted" ? (
    <Button title="Open chat" onPress={() => void message()} loading={busy} />
  ) : d.interest ? (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Button title={d.interest.status === "pending" ? "Sent" : "Declined"} variant="secondary" disabled />
      </View>
      <View style={{ flex: 1 }}>
        <Button title="Message" variant="secondary" onPress={() => void message()} loading={busy} />
      </View>
    </View>
  ) : open ? (
    <View style={styles.row}>
      <View style={{ flex: 2 }}>
        <Button title="I'm interested" onPress={() => setSheet(true)} />
      </View>
      <View style={{ flex: 1 }}>
        <Button title="Message" variant="secondary" onPress={() => void message()} loading={busy} />
      </View>
    </View>
  ) : undefined;

  return (
    <PageShell title="Room-mate" footer={footer}>
      <Panel>
        <View style={styles.row}>
          <Avatar label={d.poster.name} uri={d.poster.avatar_url} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <AppText weight="700" size={19} numberOfLines={1}>
              {d.poster.name}
            </AppText>
            {sub ? (
              <AppText muted size={12} numberOfLines={2}>
                {sub}
              </AppText>
            ) : null}
          </View>
          <MatchRing pct={d.match_pct} size={62} />
        </View>
        <View style={styles.chips}>
          {d.area ? <TraitChip icon="location-outline" label={d.area} /> : null}
          {budget ? <TraitChip icon="wallet-outline" label={budget} /> : null}
          <TraitChip icon="calendar-outline" label={moveInText(d.move_in)} />
          <TraitChip icon="person-outline" label={d.gender === "male" ? "Male" : d.gender === "female" ? "Female" : "Other"} />
          {d.level_pref === "same" ? <TraitChip icon="school-outline" label="Same level" ok={d.mine?.level && d.poster.level ? d.mine.level === d.poster.level : null} /> : null}
          {d.dept_pref === "same" ? (
            <TraitChip
              icon="library-outline"
              label="Same course"
              ok={d.mine?.department && d.poster.department ? d.mine.department.toLowerCase() === d.poster.department.toLowerCase() : null}
            />
          ) : null}
        </View>
        {d.note ? (
          <View style={[styles.note, { backgroundColor: colors.bg }]}>
            <Ionicons name="chatbubble-ellipses-outline" size={15} color={colors.muted} />
            <AppText size={13} style={{ flex: 1 }}>
              {d.note}
            </AppText>
          </View>
        ) : null}
      </Panel>

      {!open ? <Notice icon="lock-closed-outline">{d.status === "found" ? "Found a room-mate" : "Closed"}</Notice> : null}
      {d.interest?.status === "declined" ? <Notice>Declined</Notice> : null}

      {wants.length ? (
        <Section title="Wants" hint={d.mine ? "Tick = you fit" : undefined}>
          <View style={styles.chips}>
            {wants.map((t) => (
              <TraitChip
                key={t.key}
                icon={t.icon}
                label={traitLabel(t.key, d.criteria[t.key], true)}
                ok={d.mine ? fits(t.key, d.criteria, d.traits, d.mine.traits) : null}
              />
            ))}
          </View>
        </Section>
      ) : null}

      {about.length ? (
        <Section title="About them" hint={d.mine ? "Tick = fits what you want" : undefined}>
          <View style={styles.chips}>
            {about.map((t) => (
              <TraitChip
                key={t.key}
                icon={t.icon}
                label={traitLabel(t.key, d.traits[t.key])}
                ok={d.mine ? fits(t.key, d.mine.criteria, d.mine.traits, d.traits) : null}
              />
            ))}
          </View>
        </Section>
      ) : null}

      {!d.is_mine ? (
        <Pressable
          hitSlop={8}
          onPress={() =>
            router.push({ pathname: "/report", params: { type: "roommate_post", id: String(id), title: d.poster.name } } as never)
          }
          style={{ alignSelf: "center", paddingVertical: 6 }}
        >
          <AppText muted size={12}>
            Report this post
          </AppText>
        </Pressable>
      ) : null}

      {!d.is_mine && !d.mine ? (
        <Pressable onPress={() => go("/roommates/new")} style={[styles.banner, { backgroundColor: colors.accentSoft }]}>
          <Ionicons name="sparkles-outline" size={18} color={colors.fg} />
          <AppText weight="600" size={13} style={{ flex: 1 }}>
            Post yours to see ticks
          </AppText>
          <Ionicons name="chevron-forward" size={16} color={colors.fg} />
        </Pressable>
      ) : null}

      <Modal visible={sheet} transparent animationType="slide" onRequestClose={() => setSheet(false)}>
        <Pressable style={styles.backdrop} onPress={() => setSheet(false)} />
        <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={[styles.grab, { backgroundColor: colors.border }]} />
          <AppText weight="700" size={18}>
            Say hi to {d.poster.name}
          </AppText>
          <View style={styles.chips}>
            {QUICK.map((q) => (
              <Pressable
                key={q}
                onPress={() => setText(q)}
                style={[styles.quick, { backgroundColor: text === q ? colors.accent : colors.surface }]}
              >
                <AppText size={13} weight="600" style={{ color: text === q ? colors.onAccent : colors.fg }}>
                  {q}
                </AppText>
              </Pressable>
            ))}
          </View>
          <TextInput
            value={text}
            onChangeText={(t) => setText(t.slice(0, 200))}
            placeholder="Add a line (optional)"
            placeholderTextColor={colors.muted}
            maxLength={200}
            style={[styles.input, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.fg }]}
          />
          <Button title="Send" onPress={() => void send()} loading={busy} />
        </View>
      </Modal>
    </PageShell>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  note: { flexDirection: "row", gap: 8, padding: 12, borderRadius: radii.sm },
  banner: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: radii.md },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8, paddingHorizontal: 16, gap: 12 },
  grab: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 4 },
  quick: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radii.pill },
  input: { borderWidth: 1.5, borderRadius: radii.md, paddingHorizontal: 14, minHeight: 50, fontSize: 15 },
});
