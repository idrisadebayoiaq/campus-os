import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { Empty, PageShell, Panel, Pill } from "@/src/components/page";
import { AppText, Avatar, Button } from "@/src/components/ui";
import { errorText, timeAgo } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { loadJoinRequests, respondGroupJoin, type JoinRequest } from "@/src/lib/group";

export default function GroupJoinRequests() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [rows, setRows] = useState<JoinRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }
    try {
      setRows((await loadJoinRequests(id)) ?? []);
    } catch (e) {
      toast.error("Couldn't load requests", errorText(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function answer(r: JoinRequest, approve: boolean) {
    setBusy(r.id);
    try {
      await respondGroupJoin(r.id, approve);
      setRows((p) => p.filter((x) => x.id !== r.id));
      if (approve) toast.success(`${r.name} joined`);
    } catch (e) {
      toast.error("Couldn't answer", errorText(e));
      void load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <PageShell title="Join requests" loading={loading} onRefresh={load}>
      {rows.length === 0 ? (
        <Empty icon="people-outline" title="No requests" body="New join requests show here." />
      ) : (
        rows.map((r) => (
          <Panel key={r.id}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Avatar label={r.name} size={42} uri={r.avatar_url} />
              <View style={{ flex: 1 }}>
                <AppText weight="700">{r.name}</AppText>
                <AppText muted size={12}>
                  {timeAgo(r.created_at)} ago
                </AppText>
              </View>
              {r.level ? <Pill label={/^\d+$/.test(r.level) ? `${r.level} level` : r.level} /> : null}
            </View>
            {r.message ? <AppText size={14}>{r.message}</AppText> : null}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button title="Decline" variant="secondary" compact disabled={busy === r.id} onPress={() => void answer(r, false)} style={{ flex: 1 }} />
              <Button title="Approve" compact loading={busy === r.id} onPress={() => void answer(r, true)} style={{ flex: 1 }} />
            </View>
          </Panel>
        ))
      )}
    </PageShell>
  );
}
