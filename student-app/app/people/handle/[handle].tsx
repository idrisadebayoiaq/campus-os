import { Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Notice, PageShell } from "@/src/components/page";
import { profileIdByHandle } from "@/src/lib/community";

/** Opens a profile from an @handle in a post. */
export default function HandleScreen() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  const [id, setId] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    setId(null);
    setMissing(false);
    void profileIdByHandle(String(handle ?? ""))
      .then((found) => (found ? setId(found) : setMissing(true)))
      .catch(() => setMissing(true));
  }, [handle]);

  if (id) return <Redirect href={`/people/${id}` as never} />;
  if (missing)
    return (
      <PageShell title="Profile">
        <Notice tone="warn">{`@${handle} isn't available.`}</Notice>
      </PageShell>
    );
  return <PageShell title="Profile" loading>{null}</PageShell>;
}
