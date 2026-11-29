import { PremiumGate } from "@/src/components/premium-gate";
import { TutorChat } from "@/src/components/tutor-chat";
import { usePremium } from "@/src/lib/premium-state";
import { useStudentKind } from "@/src/lib/student-kind";

/**
 * The AI tutor. Students in school use it free (with limits); exam candidates need
 * Premium, so they see an unlock card instead.
 */
export function AiTutorScreen() {
  const { isExamPrep } = useStudentKind();
  const premium = usePremium();
  if (isExamPrep && !premium.loading && !premium.active) {
    return (
      <PremiumGate
        title="AI Tutor"
        subtitle="Your personal exam coach"
        feature="The AI tutor"
        price={premium.price}
        points={[
          "Step-by-step answers for JAMB, WAEC and NECO subjects",
          "Exam-style practice questions with explanations",
          "Ask as many questions as you need, every day",
        ]}
      />
    );
  }
  return <TutorChat />;
}
