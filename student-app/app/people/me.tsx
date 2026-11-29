import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Switch } from "react-native";
import { Group, ListRow, Notice, PageShell, Panel } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { Button, Field, Input } from "@/src/components/ui";
import { errorText, rpc, type Person } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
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
  const [me, setMe] = useState<Person | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const [headline, setHeadline] = useState("");
  const [bio, setBio] = useState("");
  const [interests, setInterests] = useState("");
  const [privacy, setPrivacy] = useState<Privacy | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await rpc<Person>("my_social_profile");
      setMe(r);
      setHandle(r.handle ?? "");
      setHeadline(r.headline ?? "");
      setBio(r.bio ?? "");
      setInterests((r.interests ?? []).join(", "));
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

  async function save() {
    if (!handleOk) {
      toast.error("Check your handle", "3–24 letters, numbers or _");
      return;
    }
    setSaving(true);
    try {
      await rpc("update_social_profile", {
        p: {
          handle: cleanHandle,
          headline: headline.trim(),
          bio: bio.trim(),
          interests: interests.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12),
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
        <Field label="Interests">
          <Input value={interests} onChangeText={setInterests} placeholder="Football, Coding, Music" />
        </Field>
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
