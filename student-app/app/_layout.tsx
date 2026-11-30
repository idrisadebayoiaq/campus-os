import "react-native-gesture-handler";
import { Stack, router, useGlobalSearchParams, usePathname, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useRef } from "react";
import { BackHandler, Pressable, StyleSheet, Text, View, useColorScheme } from "react-native";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { BrandSplash } from "@/src/components/brand-splash";
import { CelebrationHost } from "@/src/components/celebration-host";
import { WinHost } from "@/src/components/win-host";
import { AuthProvider, useAuth } from "@/src/lib/auth";
import { useIncomingCalls } from "@/src/lib/calls";
import { FeedbackProvider } from "@/src/lib/feedback";
import { PayAuthProvider } from "@/src/lib/pay-auth";
import { PaySheetProvider } from "@/src/lib/pay-sheet";
import { syncCurrentRoute, usePushNotifications } from "@/src/lib/push";
import { StudentKindProvider } from "@/src/lib/student-kind";
import { TenancyProvider } from "@/src/lib/tenancy";
import { StudyLockProvider } from "@/src/lib/study-lock";
import {
  ThemeProvider,
  useTheme,
  useThemeControls,
} from "@/src/theme/ThemeProvider";

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const dark = useColorScheme() === "dark";
  const bg = dark ? "#141021" : "#F8F7FC";
  const fg = dark ? "#F7F5FC" : "#181326";
  const muted = dark ? "#A59DBA" : "#645D78";
  const btnBg = dark ? "#7C5CD6" : "#3C315B";
  const border = dark ? "#2F2747" : "#E0DCEB";

  return (
    <SafeAreaView style={[errStyles.wrap, { backgroundColor: bg }]}>
      <View style={errStyles.card}>
        <Text style={[errStyles.title, { color: fg }]}>Something went wrong</Text>
        <Text style={[errStyles.body, { color: muted }]} numberOfLines={4}>
          {error?.message || "This screen hit an unexpected problem."}
        </Text>
        <Pressable onPress={() => void retry()} style={[errStyles.primaryBtn, { backgroundColor: btnBg }]}>
          <Text style={errStyles.primaryText}>Try again</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            try {
              router.replace("/(tabs)");
            } catch {
              // ignore if navigator wasn't mounted
            }
            void retry();
          }}
          style={[errStyles.secondaryBtn, { borderColor: border }]}
        >
          <Text style={[errStyles.secondaryText, { color: fg }]}>Go home</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const errStyles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  card: { width: "100%", maxWidth: 360, alignItems: "center", gap: 12 },
  title: { fontSize: 20, fontWeight: "700", textAlign: "center" },
  body: { fontSize: 14, lineHeight: 20, textAlign: "center", marginBottom: 8 },
  primaryBtn: { width: "100%", height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  primaryText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  secondaryBtn: {
    width: "100%",
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryText: { fontSize: 15, fontWeight: "600" },
});

SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => undefined);
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <AuthProvider>
            <StudentKindProvider>
              <StudyLockProvider>
                <FeedbackProvider>
                  <PayAuthProvider>
                    <PaySheetProvider>
                      <TenancyProvider>
                        <RootNavigator />
                      </TenancyProvider>
                    </PaySheetProvider>
                  </PayAuthProvider>
                </FeedbackProvider>
              </StudyLockProvider>
            </StudentKindProvider>
          </AuthProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** Where phone back is allowed to close the app: Home, sign-in and setup. */
const EXIT_PATHS = new Set(["/", "/login", "/signup", "/forgot-password", "/onboarding", "/exam-goals"]);

/**
 * Phone back (button or edge swipe) on a screen that was opened on its own,
 * from a link, a notification or after a replace, has nowhere to go and
 * would close the app. Send it Home instead. Registered once so screen-level
 * handlers (chat, study lock) and normal stack/tab history still run first.
 */
function useBackToHome() {
  const pathname = usePathname();
  const { session } = useAuth();
  const state = useRef({ pathname, signedIn: !!session });
  state.current = { pathname, signedIn: !!session };

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      const { pathname: path, signedIn } = state.current;
      if (router.canGoBack() || !signedIn || EXIT_PATHS.has(path)) return false;
      router.replace("/(tabs)");
      return true;
    });
    return () => sub.remove();
  }, []);
}

function RootNavigator() {
  const colors = useTheme();
  const { resolved } = useThemeControls();
  const pathname = usePathname();
  const searchParams = useGlobalSearchParams<Record<string, string | string[] | undefined>>();

  useEffect(() => {
    syncCurrentRoute(pathname, searchParams);
  }, [pathname, searchParams]);

  usePushNotifications();
  useIncomingCalls();
  useBackToHome();

  return (
    <>
      <StatusBar style={resolved === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.fg,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="study" options={{ headerShown: false }} />
        <Stack.Screen name="explore" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ headerShown: false }} />
        <Stack.Screen name="support" options={{ headerShown: false }} />
        <Stack.Screen name="support-assistant" options={{ headerShown: false }} />
        <Stack.Screen name="support-new" options={{ headerShown: false }} />
        <Stack.Screen name="orders" options={{ headerShown: false }} />
        <Stack.Screen name="wallet" options={{ headerShown: false }} />
        <Stack.Screen name="wallet-account" options={{ headerShown: false }} />
        <Stack.Screen name="transfer/index" options={{ headerShown: false }} />
        <Stack.Screen name="transfer/confirm" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="sell" options={{ headerShown: false }} />
        <Stack.Screen name="my-listings" options={{ headerShown: false }} />
        <Stack.Screen name="premium" options={{ headerShown: false }} />
        <Stack.Screen name="streak" options={{ headerShown: false }} />
        <Stack.Screen name="exam-goals" options={{ headerShown: false }} />
        <Stack.Screen name="transactions" options={{ headerShown: false }} />
        <Stack.Screen name="payout" options={{ headerShown: false }} />
        <Stack.Screen name="study-lock" options={{ headerShown: false }} />
        <Stack.Screen name="market-orders" options={{ headerShown: false }} />
        <Stack.Screen name="payments" options={{ headerShown: false }} />
        <Stack.Screen name="earnings" options={{ headerShown: false }} />
        <Stack.Screen name="cart" options={{ headerShown: false }} />
        <Stack.Screen name="campus" options={{ headerShown: false }} />
        <Stack.Screen name="checkout" options={{ headerShown: false }} />
        <Stack.Screen name="receipt" options={{ headerShown: false }} />
        <Stack.Screen name="roles" options={{ headerShown: false }} />
        <Stack.Screen name="viewings" options={{ headerShown: false }} />
        <Stack.Screen name="payment-security" options={{ headerShown: false }} />
        <Stack.Screen name="report" options={{ headerShown: false }} />
        <Stack.Screen name="review" options={{ headerShown: false }} />
        <Stack.Screen name="my-room" options={{ headerShown: false }} />
        <Stack.Screen name="maintenance" options={{ headerShown: false }} />
        <Stack.Screen name="apartment" options={{ headerShown: false }} />
        <Stack.Screen name="notifications" options={{ headerShown: false }} />
        <Stack.Screen name="celebrations/index" options={{ headerShown: false }} />
        <Stack.Screen name="housing-preferences" options={{ headerShown: false }} />
        <Stack.Screen name="roommates/index" options={{ headerShown: false }} />
        <Stack.Screen name="roommates/new" options={{ headerShown: false }} />
        <Stack.Screen name="roommates/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="change-password" options={{ headerShown: false }} />
        <Stack.Screen name="legal/[doc]" options={{ headerShown: false }} />
        <Stack.Screen name="my-location" options={{ headerShown: false }} />
        <Stack.Screen name="profile-edit" options={{ headerShown: false }} />
        <Stack.Screen name="verify" options={{ headerShown: false }} />
        <Stack.Screen name="meetings" options={{ headerShown: false }} />
        <Stack.Screen name="live/[room]" options={{ headerShown: false }} />
        <Stack.Screen name="preferences" options={{ headerShown: false }} />
        <Stack.Screen name="call/[id]" options={{ headerShown: false, gestureEnabled: false, animation: "fade" }} />
        <Stack.Screen name="calls" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/ai-profile" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/ai-avatar" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/info" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/add-members" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/media" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/starred" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/requests" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/discover-groups" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/join-requests" options={{ headerShown: false }} />
        <Stack.Screen name="rooms/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="rooms/quiz/[id]" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="rooms/debate/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="compose" options={{ headerShown: false, presentation: "modal" }} />
        <Stack.Screen name="post/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="hashtag/[tag]" options={{ headerShown: false }} />
        <Stack.Screen name="people/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="people/me" options={{ headerShown: false }} />
        <Stack.Screen name="people/handle/[handle]" options={{ headerShown: false }} />
        <Stack.Screen name="lecturer/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="authority/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="sos/index" options={{ headerShown: false }} />
        <Stack.Screen name="sos/contacts" options={{ headerShown: false }} />
        <Stack.Screen name="sos/[id]" options={{ headerShown: false }} />
        <Stack.Screen
          name="housing/[id]"
          options={{ headerShown: false }}
        />
      </Stack>
      <WinHost />
      <CelebrationHost />
      <BrandSplash />
    </>
  );
}
