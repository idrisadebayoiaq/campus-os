import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { Empty, PageShell, Panel } from "@/src/components/page";
import { Avatar, AppText, Button } from "@/src/components/ui";
import { errorText, rpc, timeAgo } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";

type Req = { id: string; sender_id: string; name: string; avatar_url: string | null; body: string; created_at: string };

export default function MessageRequests() {
  const [rows, setRows] = useState<Req[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      setRows((await rpc<Req[]>("my_message_requests")) ?? []);
    } catch (e) {
      toast.error("Couldn't load requests", errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function answer(r: Req, accept: boolean) {
    try {
      const cid = await rpc<string | null>("respond_message_request", { p_request: r.id, p_accept: accept });
      setRows((p) => p.filter((x) => x.id !== r.id));
      if (accept && cid) router.push(`/inbox/${cid}` as never);
    } catch (e) {
      toast.error("Couldn't answer", errorText(e));
    }
  }

  return (
    <PageShell title="Message requests" subtitle="People who are not connected to you yet" loading={loading} onRefresh={load}>
      {rows.length === 0 ? (
        <Empty icon="mail-open-outline" title="No requests" body="When someone outside your connections writes to you, it shows here first." />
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
            </View>
            <AppText size={14}>{r.body}</AppText>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button title="Decline" variant="secondary" compact onPress={() => answer(r, false)} style={{ flex: 1 }} />
              <Button title="Accept" compact onPress={() => answer(r, true)} style={{ flex: 1 }} />
            </View>
          </Panel>
        ))
      )}
    </PageShell>
  );
}
