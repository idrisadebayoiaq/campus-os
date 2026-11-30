import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Switch, View } from "react-native";
import { Empty, PageShell, Pill, Section, Segmented } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Avatar, Button, Input, SearchBar } from "@/src/components/ui";
import { errorText, rpc, type Person } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import {
  addContact,
  callNumber,
  loadSosOverview,
  MAX_CONTACTS,
  RELATIONS,
  removeContact,
  respondContact,
  setSosAlerts,
  SOS_RED,
  type ContactRequest,
  type EmergencyContact,
  type SosOverview,
} from "@/src/lib/sos";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Mode = "app" | "phone";

export default function SosContactsScreen() {
  const colors = useTheme();
  const [data, setData] = useState<SosOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await loadSosOverview());
    } catch (e) {
      toast.error("Couldn't load", errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const contacts = data?.contacts ?? [];
  const full = contacts.filter((c) => c.status !== "declined").length >= MAX_CONTACTS;

  async function respond(r: ContactRequest, accept: boolean) {
    try {
      await respondContact(r.id, accept);
      toast.success(accept ? "Accepted" : "Declined");
      void load();
    } catch (e) {
      notify("Couldn't update", errorText(e), undefined, { tone: "danger" });
    }
  }

  function remove(c: EmergencyContact) {
    notify(`Remove ${c.name}?`, undefined, [
      { text: "Keep", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          try {
            await removeContact(c.id);
            void load();
          } catch (e) {
            notify("Couldn't remove", errorText(e), undefined, { tone: "danger" });
          }
        },
      },
    ]);
  }

  function leave(r: ContactRequest) {
    notify(`Stop covering ${r.name}?`, undefined, [
      { text: "Keep", style: "cancel" },
      { text: "Leave", style: "destructive", onPress: () => void respond(r, false) },
    ]);
  }

  async function toggleAlerts(on: boolean) {
    setData((d) => (d ? { ...d, alerts_on: on } : d));
    try {
      await setSosAlerts(on);
    } catch (e) {
      toast.error("Couldn't save", errorText(e));
      void load();
    }
  }

  return (
    <PageShell title="Contacts" subtitle="They get your SOS" loading={loading} onRefresh={() => void load()}>
      {data?.requests.length ? (
        <Section title="Requests">
          {data.requests.map((r) => (
            <View key={r.id} style={[styles.card, { backgroundColor: colors.surface }]}>
              <Avatar label={r.name} uri={r.avatar_url} size={40} />
              <View style={{ flex: 1 }}>
                <AppText weight="700" numberOfLines={1}>
                  {r.name}
                </AppText>
                <AppText size={12} muted numberOfLines={1}>
                  Wants you as contact{r.relationship ? ` · ${r.relationship}` : ""}
                </AppText>
              </View>
              <Pressable
                onPress={() => void respond(r, true)}
                accessibilityLabel="Accept"
                style={[styles.roundBtn, { backgroundColor: colors.accent }]}
              >
                <Ionicons name="checkmark" size={20} color={colors.onAccent} />
              </Pressable>
              <Pressable
                onPress={() => void respond(r, false)}
                accessibilityLabel="Decline"
                style={[styles.roundBtn, { backgroundColor: colors.soft }]}
              >
                <Ionicons name="close" size={20} color={colors.fg} />
              </Pressable>
            </View>
          ))}
        </Section>
      ) : null}

      <Section
        title={`My contacts ${contacts.filter((c) => c.status !== "declined").length}/${MAX_CONTACTS}`}
        action={
          !adding && !full ? (
            <Pressable
              onPress={() => setAdding(true)}
              hitSlop={8}
              accessibilityLabel="Add contact"
              style={[styles.roundBtn, { backgroundColor: colors.accent }]}
            >
              <Ionicons name="add" size={22} color={colors.onAccent} />
            </Pressable>
          ) : undefined
        }
      >
        {adding ? (
          <AddForm
            onClose={() => setAdding(false)}
            onAdded={() => {
              setAdding(false);
              void load();
            }}
          />
        ) : null}

        {contacts.length === 0 && !adding ? (
          <Empty
            icon="people-outline"
            title="No contacts"
            action={<Button title="Add one" compact onPress={() => setAdding(true)} />}
          />
        ) : null}

        {contacts.map((c) => (
          <View key={c.id} style={[styles.card, { backgroundColor: colors.surface }]}>
            <Avatar label={c.name} uri={c.avatar_url} size={40} />
            <View style={{ flex: 1, gap: 3 }}>
              <AppText weight="700" numberOfLines={1}>
                {c.name}
              </AppText>
              <View style={styles.row}>
                {c.app_user ? (
                  <Pill
                    label={c.status === "accepted" ? "Accepted" : c.status === "pending" ? "Pending" : "Declined"}
                    tone={c.status === "accepted" ? "success" : c.status === "pending" ? "warn" : "danger"}
                  />
                ) : (
                  <Pill label="Phone only" />
                )}
                {c.relationship ? (
                  <AppText size={12} muted numberOfLines={1}>
                    {c.relationship}
                  </AppText>
                ) : null}
              </View>
            </View>
            {c.phone ? (
              <Pressable
                onPress={() => void callNumber(c.phone as string)}
                hitSlop={6}
                accessibilityLabel={`Call ${c.name}`}
                style={[styles.roundBtn, { backgroundColor: colors.soft }]}
              >
                <Ionicons name="call" size={17} color={colors.fg} />
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => remove(c)}
              hitSlop={6}
              accessibilityLabel={`Remove ${c.name}`}
              style={[styles.roundBtn, { backgroundColor: colors.soft }]}
            >
              <Ionicons name="trash-outline" size={17} color={colors.danger} />
            </Pressable>
          </View>
        ))}
      </Section>

      {data?.protecting.length ? (
        <Section title="I cover">
          {data.protecting.map((r) => (
            <View key={r.id} style={[styles.card, { backgroundColor: colors.surface }]}>
              <Avatar label={r.name} uri={r.avatar_url} size={40} />
              <View style={{ flex: 1 }}>
                <AppText weight="700" numberOfLines={1}>
                  {r.name}
                </AppText>
                {r.relationship ? (
                  <AppText size={12} muted>
                    {r.relationship}
                  </AppText>
                ) : null}
              </View>
              <Pressable
                onPress={() => leave(r)}
                hitSlop={6}
                accessibilityLabel={`Stop covering ${r.name}`}
                style={[styles.roundBtn, { backgroundColor: colors.soft }]}
              >
                <Ionicons name="exit-outline" size={17} color={colors.danger} />
              </Pressable>
            </View>
          ))}
          <View style={[styles.card, { backgroundColor: colors.surface }]}>
            <Ionicons name="notifications" size={20} color={SOS_RED} />
            <AppText weight="600" style={{ flex: 1 }}>
              Get SOS alerts
            </AppText>
            <Switch
              value={data.alerts_on}
              onValueChange={(v) => void toggleAlerts(v)}
              trackColor={{ true: colors.accent, false: colors.border }}
              thumbColor="#fff"
            />
          </View>
        </Section>
      ) : null}
    </PageShell>
  );
}

/* ------------------------------ add form ------------------------------ */

function AddForm({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const colors = useTheme();
  const [mode, setMode] = useState<Mode>("app");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Person[]>([]);
  const [picked, setPicked] = useState<Person | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [relation, setRelation] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const term = query.trim();
    if (mode !== "app" || picked || term.length < 2) {
      setResults([]);
      return;
    }
    const id = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const rows = await rpc<Person[]>("search_people", { p_query: term, p_limit: 8 });
        if (id === seq.current) setResults(rows ?? []);
      } catch {
        if (id === seq.current) setResults([]);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [query, mode, picked]);

  const ready = mode === "app" ? !!picked : name.trim().length > 0 && phone.replace(/\D/g, "").length >= 7;

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await addContact({
        user: mode === "app" ? (picked?.id ?? null) : null,
        name: mode === "app" ? (picked?.name ?? "") : name.trim(),
        phone: mode === "phone" ? phone.trim() : "",
        relation,
      });
      toast.success(mode === "app" ? "Request sent" : "Contact added");
      onAdded();
    } catch (e) {
      notify("Couldn't add", errorText(e), undefined, { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.form, { backgroundColor: colors.surface }]}>
      <Segmented
        value={mode}
        onChange={(m) => {
          setMode(m);
          setPicked(null);
        }}
        options={[
          { value: "app", label: "App user" },
          { value: "phone", label: "Phone only" },
        ]}
      />

      {mode === "app" ? (
        picked ? (
          <Pressable onPress={() => setPicked(null)} style={[styles.card, { backgroundColor: colors.bg }]}>
            <Avatar label={picked.name} uri={picked.avatar_url} size={36} />
            <AppText weight="700" style={{ flex: 1 }} numberOfLines={1}>
              {picked.name}
            </AppText>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </Pressable>
        ) : (
          <View style={{ gap: 8 }}>
            <SearchBar value={query} onChangeText={setQuery} placeholder="Search name or @handle" />
            {results.map((p) => (
              <Pressable
                key={p.id}
                onPress={() => {
                  setPicked(p);
                  setQuery("");
                }}
                style={[styles.card, { backgroundColor: colors.bg }]}
              >
                <Avatar label={p.name} uri={p.avatar_url} size={36} />
                <View style={{ flex: 1 }}>
                  <AppText weight="600" numberOfLines={1}>
                    {p.name}
                  </AppText>
                  {p.handle ? (
                    <AppText size={12} muted numberOfLines={1}>
                      @{p.handle}
                    </AppText>
                  ) : null}
                </View>
              </Pressable>
            ))}
          </View>
        )
      ) : (
        <View style={{ gap: 10 }}>
          <Input value={name} onChangeText={setName} placeholder="Name" maxLength={80} />
          <Input value={phone} onChangeText={setPhone} placeholder="Phone" keyboardType="phone-pad" maxLength={20} />
        </View>
      )}

      <Select label="Who are they?" value={relation} options={RELATIONS} onChange={setRelation} placeholder="Relationship" />

      <View style={styles.row}>
        <Button title="Cancel" variant="secondary" compact onPress={onClose} style={{ flex: 1 }} />
        <Button
          title={mode === "app" ? "Send request" : "Add"}
          compact
          onPress={() => void save()}
          loading={busy}
          disabled={!ready}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  card: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: radii.md },
  roundBtn: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  form: { gap: 12, padding: 14, borderRadius: radii.lg },
});
