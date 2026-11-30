import { useLocalSearchParams } from "expo-router";
import { AiTutorScreen } from "@/src/components/ai-tutor-screen";

export default function StudyAiScreen() {
  const { ask } = useLocalSearchParams<{ ask?: string }>();
  return <AiTutorScreen ask={typeof ask === "string" ? ask : undefined} />;
}
