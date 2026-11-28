import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Switch, View } from "react-native";
import { Group, ListRow, Notice, PageShell, Panel, Segmented } from "@/src/components/page";
import { AppText, Button, Field, Input } from "@/src/components/ui";
import { errorText, rpc, type Person } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { useTheme } from "@/src/theme/ThemeProvider";

type Privacy = NonNullable<Person["privacy"]>;

export default function MyProfileScreen() {
  const colors = useTheme();
  const [me, setMe] = useState<Person | null>(null);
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
    } catch (e) {
      toast.error("Couldn't load your profile", errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    setSaving(true);
    try {
      await rpc("update_social_profile", {
        p: {
          handle: handle.trim().toLowerCase().replace(/^@/, ""),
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

  if (!me || !privacy) return <PageShell title="My profile" loading>{null}</PageShell>;

  return (
    <PageShell title="My profile" subtitle="What people see, and who can reach you" footer={<Button title="Save" onPress={save} loading={saving} />}>
      <Button title="See how others see me" variant="secondary" compact onPress={() => router.push(`/people/${me.id}` as never)} />

      <Panel>
        <Field label="Handle">
          <Input value={handle} onChangeText={setHandle} autoCapitalize="none" autoCorrect={false} placeholder="your_handle" maxLength={24} />
        </Field>
        <Field label="Headline">
          <Input value={headline} onChangeText={setHeadline} placeholder="300L Computer Science · Coursemate" maxLength={80} />
        </Field>
        <Field label="Bio">
          <Input value={bio} onChangeText={setBio} placeholder="A line or two about you" multiline maxLength={280} style={{ minHeight: 70, textAlignVertical: "top" }} />
        </Field>
        <Field label="Interests (comma separated)">
          <Input value={interests} onChangeText={setInterests} placeholder="Football, Coding, Music" />
        </Field>
      </Panel>

      <AppText weight="700" size={17}>
        Who can message me
      </AppText>
      <Segmented
        value={privacy.who_can_message}
        onChange={(v) => setP({ who_can_message: v })}
        options={[
          { value: "everyone", label: "Anyone" },
          { value: "connections", label: "Connections" },
          { value: "nobody", label: "Nobody" },
        ]}
      />
      <Notice icon="information-circle-outline">With "Connections", other people send a message request that you can accept or decline.</Notice>

      <AppText weight="700" size={17}>
        Who can see my profile
      </AppText>
      <Segmented
        value={privacy.profile_visibility}
        onChange={(v) => setP({ profile_visibility: v })}
        options={[
          { value: "public", label: "Everyone" },
          { value: "school", label: "My school" },
          { value: "connections", label: "Connections" },
        ]}
      />

      <Group>
        <Toggle title="Show my school and department" value={privacy.show_school} onChange={(v) => setP({ show_school: v })} />
        <Toggle title="Let people find me in search" value={privacy.searchable} onChange={(v) => setP({ searchable: v })} />
        <Toggle title="Read receipts" subtitle="If off, you won't see others' read ticks either." value={privacy.read_receipts} onChange={(v) => setP({ read_receipts: v })} />
        <Toggle title="Show when I am online" value={privacy.show_online} onChange={(v) => setP({ show_online: v })} />
      </Group>
      <View style={{ height: 1, backgroundColor: colors.bg }} />
    </PageShell>
  );
}

function Toggle({ title, subtitle, value, onChange }: { title: string; subtitle?: string; value: boolean; onChange: (v: boolean) => void }) {
  const colors = useTheme();
  return <ListRow title={title} subtitle={subtitle} right={<Switch value={value} onValueChange={onChange} trackColor={{ true: colors.accent }} />} />;
}
