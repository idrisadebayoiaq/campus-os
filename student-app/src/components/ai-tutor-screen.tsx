import { ActivityIndicator, View } from "react-native";
import { PremiumGate } from "@/src/components/premium-gate";
import { TutorChat } from "@/src/components/tutor-chat";
import { usePremium } from "@/src/lib/premium-state";
import { useStudentKind } from "@/src/lib/student-kind";
import { useTheme } from "@/src/theme/ThemeProvider";

/**
 * The AI tutor. Students in school use it free (with limits); exam candidates need
 * Premium, so they see an unlock card instead. If Premium can't be checked (offline),
 * the chat opens and the server decides.
 */
export function AiTutorScreen({ ask }: { ask?: string }) {
  const colors = useTheme();
  const { isExamPrep, loading: kindLoading } = useStudentKind();
  const premium = usePremium();
  if (kindLoading || (isExamPrep && premium.loading)) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg }}>
        <ActivityIndicator color={colors.fg} />
      </View>
    );
  }
  if (isExamPrep && premium.known && !premium.active) {
    return (
      <PremiumGate
        title="AI Tutor"
        subtitle="Your personal exam coach"
        feature="The AI tutor"
        price={premium.price}
        points={[
          "Step-by-step answers for JAMB, WAEC and NECO subjects",
          "Quizzes and past-question practice on your subjects",
          "A study plan that counts down to your exam date",
        ]}
      />
    );
  }
  return <TutorChat ask={ask} />;
}
