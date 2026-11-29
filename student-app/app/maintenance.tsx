import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { ChipRow, Empty, Group, ListRow, Notice, PageShell, Pill, Section, type Tone } from "@/src/components/page";
import { AppText, Button, Field, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { notify } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { useTenancy } from "@/src/lib/tenancy";

type Request = {
  id: string;
  title: string;
  details: string | null;
  category: string;
  urgency: string;
  status: string;
  business_note: string | null;
  created_at: string;
  property_units: { title: string } | { title: string }[] | null;
};

const CATEGORIES = [
  { value: "plumbing", label: "Plumbing" },
  { value: "electrical", label: "Electrical" },
  { value: "water", label: "Water" },
  { value: "security", label: "Doors & locks" },
  { value: "pests", label: "Pests" },
  { value: "furniture", label: "Furniture" },
  { value: "cleaning", label: "Cleaning" },
  { value: "other", label: "Other" },
];

const URGENCY = [
  { value: "low", label: "Can wait" },
  { value: "normal", label: "Soon" },
  { value: "urgent", label: "Urgent" },
];

const STATUS: Record<string, { label: string; tone: Tone }> = {
  open: { label: "Sent", tone: "warn" },
  in_progress: { label: "In progress", tone: "warn" },
  resolved: { label: "Fixed", tone: "success" },
  closed: { label: "Closed", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export default function MaintenanceScreen() {
  const { user } = useAuth();
  const { tenancy, loading: tenancyLoading } = useTenancy();
  const [rows, setRows] = useState<Request[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [category, setCategory] = useState("plumbing");
  const [urgency, setUrgency] = useState("normal");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from("maintenance_requests")
      .select("id, title, details, category, urgency, status, business_note, created_at, property_units(title)")
      .eq("student_id", user.id)
      .order("created_at", { ascending: false })
      .limit(50);
    setRows((data as unknown as Request[]) ?? []);
    setLoading(false);
    setRefreshing(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`maintenance-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "maintenance_requests", filter: `student_id=eq.${user.id}` }, () => void load())
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, load]);

  async function send() {
    if (!tenancy || title.trim().length < 3) return;
    setBusy("new");
    const { error } = await supabase.rpc("raise_maintenance_request", {
      p_tenancy: tenancy.id,
      p_title: title.trim(),
      p_details: details.trim() || null,
      p_category: category,
      p_urgency: urgency,
    });
    setBusy(null);
    if (error) {
      notify("Couldn't send request", error.message);
      return;
    }
    setTitle("");
    setDetails("");
    setUrgency("normal");
    notify("Request sent", "Your agent has been told. You'll get a notification when they update it.");
    void load();
  }

  function cancel(r: Request) {
    notify("Cancel this request?", r.title, [
      { text: "Keep it" },
      {
        text: "Cancel request",
        style: "destructive",
        onPress: async () => {
          setBusy(r.id);
          const { error } = await supabase.rpc("cancel_maintenance_request", { p_request: r.id });
          setBusy(null);
          if (error) notify("Couldn't cancel", error.message);
          void load();
        },
      },
    ]);
  }

  const active = rows.filter((r) => r.status === "open" || r.status === "in_progress");
  const past = rows.filter((r) => !(r.status === "open" || r.status === "in_progress"));

  const renderRow = (r: Request) => {
    const s = STATUS[r.status] ?? { label: r.status, tone: "neutral" as Tone };
    const unit = one(r.property_units)?.title;
    return (
      <View key={r.id} style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText weight="600">{r.title}</AppText>
            <AppText muted size={12}>
              {[unit, CATEGORIES.find((c) => c.value === r.category)?.label, day(r.created_at)].filter(Boolean).join(" · ")}
              {r.urgency === "urgent" ? " · Urgent" : ""}
            </AppText>
          </View>
          <Pill label={s.label} tone={s.tone} />
        </View>
        {r.details ? (
          <AppText size={13} muted>
            {r.details}
          </AppText>
        ) : null}
        {r.business_note ? (
          <AppText size={13}>
            <AppText size={13} weight="700">
              Agent:{" "}
            </AppText>
            {r.business_note}
          </AppText>
        ) : null}
        {r.status === "open" || r.status === "in_progress" ? (
          <Button title="Cancel request" variant="ghost" compact loading={busy === r.id} onPress={() => cancel(r)} style={{ alignSelf: "flex-start", paddingHorizontal: 0 }} />
        ) : null}
      </View>
    );
  };

  return (
    <PageShell
      title="Repairs"
      subtitle="Report a problem in your room"
      loading={loading || tenancyLoading}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
    >
      {tenancy ? (
        <Section title="Report a problem" hint="Your agent and their managers are notified straight away.">
          <ChipRow options={CATEGORIES} value={category} onChange={setCategory} />
          <Field label="What's wrong?">
            <Input value={title} onChangeText={setTitle} maxLength={120} placeholder="e.g. Kitchen tap is leaking" />
          </Field>
          <Field label="Details (optional)">
            <Input
              value={details}
              onChangeText={setDetails}
              maxLength={1500}
              multiline
              placeholder="Where it is, since when, best time to come in"
              style={{ minHeight: 96, textAlignVertical: "top", paddingTop: 12 }}
            />
          </Field>
          <Field label="How urgent?">
            <ChipRow options={URGENCY} value={urgency} onChange={setUrgency} />
          </Field>
          {urgency === "urgent" ? (
            <Notice tone="warn">For fire, gas or a break-in, call emergency services first, then message your agent.</Notice>
          ) : null}
          <Button title="Send request" loading={busy === "new"} disabled={title.trim().length < 3} onPress={() => void send()} />
        </Section>
      ) : (
        <Notice>You can report repairs once you have an active tenancy. Your agent adds you as a tenant when you move in.</Notice>
      )}

      {active.length ? (
        <Section title="Open requests">
          <Group>{active.map(renderRow)}</Group>
        </Section>
      ) : null}

      {past.length ? (
        <Section title="Past requests">
          <Group>{past.map(renderRow)}</Group>
        </Section>
      ) : null}

      {!rows.length && tenancy ? <Empty icon="construct-outline" title="No repair requests" body="Anything broken? Report it above and track it here." /> : null}

      {!tenancy && !rows.length ? (
        <Group>
          <ListRow icon="home-outline" title="Find a house" onPress={() => router.navigate("/(tabs)/housing")} />
        </Group>
      ) : null}
    </PageShell>
  );
}
