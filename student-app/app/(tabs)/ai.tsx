import { router } from "expo-router";
import { View } from "react-native";
import { StudyShell } from "@/src/components/study";
import { AppText, Button } from "@/src/components/ui";
import { useTheme } from "@/src/theme/ThemeProvider";

/** The tab bar opens the tutor as a full screen; this only shows if "/ai" is opened directly. */
export default function AiTab() {
  const colors = useTheme();
  return (
    <StudyShell title="AI Tutor" subtitle="Your study chat" showBack={false} tabClearance>
      <View style={{ backgroundColor: colors.surface, borderRadius: 16, padding: 20, gap: 12 }}>
        <AppText size={15}>Ask questions, plan your study and practise for exams.</AppText>
        <Button title="Open AI tutor" onPress={() => router.push("/study/ai")} />
      </View>
    </StudyShell>
  );
}
