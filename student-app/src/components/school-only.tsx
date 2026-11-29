import { Redirect, router, type Href } from "expo-router";
import type { ComponentType } from "react";
import { View } from "react-native";
import { Empty, PageShell } from "@/src/components/page";
import { Button } from "@/src/components/ui";
import { useStudentKind } from "@/src/lib/student-kind";

/**
 * Exam-prep students only get housing (near the school they want) until they're admitted.
 * Wrap a school-only screen so they're redirected, or told the marketplace opens after admission.
 */
export function schoolOnly<P extends object>(Screen: ComponentType<P>, opts: { redirect?: Href } = {}) {
  function Guarded(props: P) {
    const { isExamPrep, loading } = useStudentKind();
    if (loading) return null;
    if (!isExamPrep) return <Screen {...props} />;
    if (opts.redirect) return <Redirect href={opts.redirect} />;
    return (
      <PageShell title="Marketplace">
        <Empty
          icon="storefront-outline"
          title="Opens after admission"
          body="You can find housing near your target school now."
          action={
            <View style={{ gap: 10, alignSelf: "stretch" }}>
              <Button title="Find housing" onPress={() => router.replace("/(tabs)/housing")} />
              <Button title="Got admitted?" variant="ghost" onPress={() => router.push("/onboarding?mode=admitted")} />
            </View>
          }
        />
      </PageShell>
    );
  }
  Guarded.displayName = `SchoolOnly(${Screen.displayName ?? Screen.name ?? "Screen"})`;
  return Guarded;
}
