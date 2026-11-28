import { Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Notice, PageShell } from "@/src/components/page";
import { rpc, type Person } from "@/src/lib/community";

/** Opens a profile from an @handle in a post. */
export default function HandleScreen() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  const [id, setId] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    void rpc<Person[]>("search_people", { p_query: String(handle), p_limit: 10 })
      .then((rows) => {
        const hit = (rows ?? []).find((r) => r.handle === String(handle).toLowerCase());
        if (hit) setId(hit.id);
        else setMissing(true);
      })
      .catch(() => setMissing(true));
  }, [handle]);

  if (id) return <Redirect href={`/people/${id}` as never} />;
  if (missing) return <PageShell title="Profile"><Notice tone="warn">We could not find @{handle}.</Notice></PageShell>;
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <ActivityIndicator />
    </View>
  );
}
