import AsyncStorage from "@react-native-async-storage/async-storage";
import { Redirect, Tabs } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { FloatingTabBar } from "@/src/components/floating-tab-bar";
import { useAuth } from "@/src/lib/auth";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

export default function TabsLayout() {
  const { session, user, loading } = useAuth();
  const colors = useTheme();
  const { isExamPrep, loading: kindLoading } = useStudentKind();
  const [needsCampus, setNeedsCampus] = useState<boolean | null>(null);

  useEffect(() => {
    if (!user) {
      setNeedsCampus(null);
      return;
    }
    let cancelled = false;
    const key = `campusos.hasCampus.${user.id}`;
    async function check() {
      // Once a campus is set it stays set, so later launches skip the wait.
      const known = await AsyncStorage.getItem(key).catch(() => null);
      if (cancelled) return;
      if (known === "1") {
        setNeedsCampus(false);
        return;
      }
      try {
        const { data, error } = await supabase
          .from("campus_memberships")
          .select("id")
          .eq("user_id", user!.id)
          .limit(1);
        if (cancelled) return;
        const has = (data?.length ?? 0) > 0;
        if (has) void AsyncStorage.setItem(key, "1").catch(() => undefined);
        setNeedsCampus(!error && !has);
      } catch {
        if (!cancelled) setNeedsCampus(false);
      }
    }
    void check();
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (loading || (session && (needsCampus === null || kindLoading))) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.bg,
        }}
      >
        <ActivityIndicator color={colors.fg} />
      </View>
    );
  }

  if (!session) {
    return <Redirect href="/(auth)/login" />;
  }

  // Exam candidates are not in a school yet, so they skip campus setup.
  if (needsCampus && !isExamPrep) {
    return <Redirect href="/onboarding" />;
  }

  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} />}
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarStyle: { position: "absolute" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Home" }} />
      <Tabs.Screen name="community" options={{ title: "Community" }} />
      <Tabs.Screen name="marketplace" options={{ title: "Market" }} />
      <Tabs.Screen name="ai" options={{ title: "AI Study" }} />
      {/* Keep study/inbox/profile as real tabs (no href:null). Expo Router 58
          redirects hidden tabs back to Home when focused. FloatingTabBar still
          only highlights the five primary icons. */}
      <Tabs.Screen name="housing" options={{ title: "Housing" }} />
      <Tabs.Screen name="study" options={{ title: "Study" }} />
      <Tabs.Screen name="inbox" options={{ title: "Chat" }} />
      <Tabs.Screen name="profile" options={{ title: "Profile" }} />
    </Tabs>
  );
}
