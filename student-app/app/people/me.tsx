import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, Switch, View } from "react-native";
import { Group, ListRow, Notice, PageShell, Panel } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button, Field, Input } from "@/src/components/ui";
import { errorText, rpc, type Person, type ProfileLink } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { normalizeUrl } from "@/src/lib/profiles";
import { useStudentKind } from "@/src/lib/student-kind";
import { useTheme } from "@/src/theme/ThemeProvider";

type Privacy = NonNullable<Person["privacy"]>;

const MESSAGE_OPTIONS: { value: Privacy["who_can_message"]; label: string; sub?: string }[] = [
  { value: "everyone", label: "Anyone" },
  { value: "connections", label: "Connections", sub: "Others send a request first" },
  { value: "nobody", label: "Nobody" },
];

const PROFILE_OPTIONS: { value: Privacy["profile_visibility"]; label: string }[] = [
  { value: "public", label: "Everyone" },
  { value: "school", label: "My school" },
  { value: "connections", label: "Connections" },
];

export default function MyProfileScreen() {
  const { isExamPrep } = useStudentKind();
  const colors = useTheme();
  const [me, setMe] = useState<Person | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const [headline, setHeadline] = useState("");
  const [bio, setBio] = useState("");
  const [hometown, setHometown] = useState("");
  const [interests, setInterests] = useState("");
  const [links, setLinks] = useState<ProfileLink[]>([]);
  const [privacy, setPrivacy] = useState<Privacy | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await rpc<Person>("my_social_profile");
      setMe(r);
      setHandle(r.handle ?? "");
      setHeadline(r.headline ?? "");
      setBio(r.bio ?? "");
      setHometown(r.hometown ?? "");
      setInterests((r.interests ?? []).join(", "));
      setLinks(Array.isArray(r.links) ? r.links : []);
      setPrivacy(r.privacy ?? null);
      setFailed(null);
    } catch (e) {
      setFailed(errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cleanHandle = handle.trim().toLowerCase().replace(/^@/, "");
  const handleOk = /^[a-z0-9_]{3,24}$/.test(cleanHandle);

  function setLinkField(index: number, patch: Partial<ProfileLink>) {
    setLinks((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  }

  async function save() {
    if (!handleOk) {
      toast.error("Check your handle", "3–24 letters, numbers or _");
      return;
    }
    const cleanLinks = links
      .map((l) => ({ label: l.label.trim().slice(0, 40) || "Link", url: normalizeUrl(l.url) }))
      .filter((l): l is { label: string; url: string } => Boolean(l.url))
      .slice(0, 5);

    setSaving(true);
    try {
      await rpc("update_social_profile", {
        p: {
          handle: cleanHandle,
          headline: headline.trim(),
          bio: bio.trim(),
          hometown: hometown.trim(),
          interests: interests.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12),
          links: cleanLinks,
          privacy,
        },
      });
      toast.success("Saved");
      await load();
    } catch (e) {
      toast.error("Couldn't save", errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const setP = (patch: Partial<Privacy>) => privacy && setPrivacy({ ...privacy, ...patch });

  if (failed && !me)
    return (
      <PageShell title="My profile">
        <Notice tone="danger">{failed}</Notice>
        <Button title="Try again" variant="secondary" onPress={() => void load()} />
      </PageShell>
    );
  if (!me || !privacy) return <PageShell title="My profile" loading>{null}</PageShell>;

  return (
    <PageShell
      title="My profile"
      right={<Button title="View" variant="secondary" compact onPress={() => router.push(`/people/${me.id}` as never)} />}
      footer={<Button title="Save" onPress={save} loading={saving} />}
    >
      <Panel>
        <Field label="Handle">
          <Input value={handle} onChangeText={setHandle} autoCapitalize="none" autoCorrect={false} placeholder="your_handle" maxLength={25} />
        </Field>
        <Field label="Headline">
          <Input value={headline} onChangeText={setHeadline} placeholder={isExamPrep ? "JAMB 2027 · Medicine" : "300L Computer Science"} maxLength={80} />
        </Field>
        <Field label="Bio">
          <Input value={bio} onChangeText={setBio} placeholder="A line about you" multiline maxLength={280} style={{ minHeight: 70, textAlignVertical: "top" }} />
        </Field>
        <Field label="From (city or state)">
          <Input value={hometown} onChangeText={setHometown} placeholder="e.g. Lagos" maxLength={60} />
        </Field>
        <Field label="Interests">
          <Input value={interests} onChangeText={setInterests} placeholder="Football, Coding, Music" />
        </Field>
      </Panel>

      <Panel>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <AppText size={14} weight="700">
            Links
          </AppText>
          {links.length < 5 ? (
            <Pressable onPress={() => setLinks((prev) => [...prev, { label: "", url: "" }])} hitSlop={8}>
              <AppText size={13} weight="700" style={{ color: colors.accent }}>
                + Add link
              </AppText>
            </Pressable>
          ) : null}
        </View>
        {links.length === 0 ? (
          <AppText size={13} muted>
            Optional portfolio, LinkedIn, GitHub or social links.
          </AppText>
        ) : (
          links.map((l, idx) => (
            <View key={idx} style={{ gap: 6, paddingTop: idx > 0 ? 8 : 0 }}>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Input value={l.label} onChangeText={(v) => setLinkField(idx, { label: v })} placeholder="Label (e.g. GitHub)" maxLength={30} />
                </View>
                <Pressable
                  onPress={() => setLinks((prev) => prev.filter((_, i) => i !== idx))}
                  style={{ justifyContent: "center", paddingHorizontal: 8 }}
                >
                  <AppText size={12} style={{ color: colors.danger }}>
                    Remove
                  </AppText>
                </Pressable>
              </View>
              <Input
                value={l.url}
                onChangeText={(v) => setLinkField(idx, { url: v })}
                placeholder="https://..."
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
            </View>
          ))
        )}
      </Panel>

      <Select label="Who can message me" value={privacy.who_can_message} options={MESSAGE_OPTIONS} onChange={(v) => setP({ who_can_message: v })} />
      <Select label="Who can see my profile" value={privacy.profile_visibility} options={isExamPrep ? PROFILE_OPTIONS.filter((o) => o.value !== "school") : PROFILE_OPTIONS} onChange={(v) => setP({ profile_visibility: v })} />

      <Group>
        {!isExamPrep ? <Toggle title="Show my school" value={privacy.show_school} onChange={(v) => setP({ show_school: v })} /> : null}
        <Toggle title="Appear in search" value={privacy.searchable} onChange={(v) => setP({ searchable: v })} />
        <Toggle title="Read receipts" value={privacy.read_receipts} onChange={(v) => setP({ read_receipts: v })} />
        <Toggle title="Show when I'm online" value={privacy.show_online} onChange={(v) => setP({ show_online: v })} />
      </Group>
    </PageShell>
  );
}

function Toggle({ title, value, onChange }: { title: string; value: boolean; onChange: (v: boolean) => void }) {
  const colors = useTheme();
  return <ListRow title={title} right={<Switch value={value} onValueChange={onChange} trackColor={{ true: colors.accent }} />} />;
}
