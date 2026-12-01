import * as Notifications from "expo-notifications";
import { router, useGlobalSearchParams, usePathname, useRootNavigationState, useSegments, type Href } from "expo-router";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import * as Device from "expo-device";
import { onBeforeSignOut, useAuth } from "@/src/lib/auth";
import {
  clearAllChatNotifications,
  clearChatNotification,
  ensureChatPushReady,
  handleChatActionResponse,
  setOpenChat,
} from "@/src/lib/chat-push";
import { supabase } from "@/src/lib/supabase";

let openConversation: string | null = null;
let currentToken: string | null = null;
let tabsReady = false;
const tabsReadyListeners = new Set<() => void>();
let currentRoute: { pathname: string; queryKey: string } = { pathname: "", queryKey: "" };

/** The chat on screen right now; its pushes are not shown as banners. */
export function setOpenConversation(id: string | null) {
  openConversation = id;
  setOpenChat(id);
  // Opening a chat reads it: its stacked tray notification (and saved lines) go away.
  if (id) void clearChatNotification(id).catch(() => undefined);
}

/** Called by `(tabs)/_layout.tsx` once initial auth/campus/onboarding checks complete. */
export function markAppNavigationReady(ready: boolean) {
  if (tabsReady === ready) return;
  tabsReady = ready;
  if (ready) {
    for (const cb of [...tabsReadyListeners]) cb();
  }
}

/** Keeps track of the active screen + key params so duplicate push taps do not stack a second copy. */
export function syncCurrentRoute(pathname: string, params: Record<string, string | string[] | undefined>) {
  const norm = normalizePath(pathname);
  const picked: string[] = [];
  for (const k of ["id", "kind", "ref", "room", "tag", "handle", "doc", "conversationId"]) {
    const v = params[k];
    const s = Array.isArray(v) ? v[0] : v;
    if (s) picked.push(`${k}=${s}`);
  }
  currentRoute = { pathname: norm, queryKey: picked.sort().join("&") };
}

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const conv = n.request.content.data?.conversation_id;
    // A call that arrives while the app is open rings on its own full screen
    // (see calls.ts), so the system banner and tone would only double up.
    const remote = (n.request.trigger as { remoteMessage?: { data?: Record<string, unknown> } } | null)?.remoteMessage;
    const category = n.request.content.data?.category ?? remote?.data?.category;
    const quiet = (typeof conv === "string" && conv === openConversation) || category === "call";
    // "You: reply" refresh of a chat notification: update the tray silently, no banner or tone.
    const silentUpdate = n.request.content.data?.silent_update === true;
    return {
      shouldShowBanner: !quiet && !silentUpdate,
      shouldShowList: !quiet,
      shouldPlaySound: !quiet && !silentUpdate,
      shouldSetBadge: false,
    };
  },
});

/** Bundled through the expo-notifications plugin (app.json "sounds"). */
const SOUND = {
  other: "campusos_other.mp3",
  message: "campusos_message.mp3",
  money: "campusos_money.mp3",
  // 28 seconds (the longest Android plays for one notification) so a call keeps ringing.
  call: "campusos_call_long.mp3",
};
const GENERAL_CHANNEL = "campusos_general_s2";

// Android never changes a channel's sound after it is created, so channels that should
// sound different need new ids. push-dispatch sends to these same ids with the same sounds.
const CHANNELS = [
  { id: GENERAL_CHANNEL, name: "CampusOS", description: "General updates", sound: SOUND.other },
  { id: "campusos_chat_s2", name: "Messages", description: "Personal chats and mentions", sound: SOUND.message },
  { id: "campusos_rooms_s2", name: "Rooms and classes", description: "Class chats and community rooms", sound: SOUND.message },
  { id: "campusos_money_s2", name: "Money and orders", description: "Payments, orders and receipts", sound: SOUND.money },
  { id: "campusos_school_s2", name: "School", description: "Classes, assignments, exams and announcements", sound: SOUND.other },
  { id: "campusos_study_s1", name: "Study tips", description: "A daily tip, topic and question for your course or exam subjects", sound: SOUND.other },
  { id: "campusos_call_s3", name: "Calls", description: "Incoming voice and video calls", sound: SOUND.call },
  { id: "campusos_sos_s1", name: "SOS alerts", description: "Emergency alerts from people who trust you", sound: SOUND.call },
] as const;
const SOS_CHANNEL = "campusos_sos_s1";
const RETIRED_CHANNELS = [
  "campusos_call_s2",
  "campusos_default",
  "campusos_chat",
  "campusos_rooms",
  "campusos_money",
  "campusos_school",
  "campusos_general_s1",
  "campusos_chat_s1",
  "campusos_rooms_s1",
  "campusos_money_s1",
  "campusos_school_s1",
];

let channelsReady: Promise<void> | null = null;

function ensureChannel() {
  if (Platform.OS !== "android") return Promise.resolve();
  channelsReady ??= (async () => {
    await Promise.all(
      CHANNELS.map((c) => {
        const sos = c.id === SOS_CHANNEL;
        const ring = c.sound === SOUND.call;
        return Notifications.setNotificationChannelAsync(c.id, {
          name: c.name,
          description: c.description,
          importance: ring ? Notifications.AndroidImportance.MAX : Notifications.AndroidImportance.HIGH,
          vibrationPattern: sos ? [0, 1000, 300, 1000, 300, 1000, 300, 1000] : ring ? [0, 800, 400, 800, 400, 800] : [0, 200, 120, 200],
          lightColor: "#5B4B8A",
          sound: c.sound,
          ...(ring
            ? {
                audioAttributes: {
                  usage: sos ? Notifications.AndroidAudioUsage.ALARM : Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE,
                  contentType: Notifications.AndroidAudioContentType.SONIFICATION,
                },
                lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
              }
            : { lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE }),
        });
      }),
    );
    await Promise.all(
      RETIRED_CHANNELS.map((id) => Notifications.deleteNotificationChannelAsync(id).catch(() => undefined)),
    );
  })().catch((e) => {
    channelsReady = null;
    throw e;
  });
  return channelsReady;
}

/** A reminder this phone shows by itself at `at`, even with the app closed. Same id replaces the old one. */
export async function scheduleLocal(id: string, at: Date, title: string, body?: string, link?: string) {
  if (at.getTime() <= Date.now() + 1000) return;
  try {
    await ensureChannel();
    await Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined);
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title, body: body ?? "", data: link ? { link } : {}, sound: SOUND.other },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: GENERAL_CHANNEL },
    });
  } catch {
    // Permission off: nothing to show.
  }
}

export async function cancelLocal(id: string) {
  await Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined);
}

/** `rich` = the chat background task and buttons are registered, so the server may send this phone
 * the WhatsApp-style data-only chat payload. Builds without it never send the flag (classic pushes). */
async function saveToken(token: string, rich = false) {
  currentToken = token;
  await supabase.rpc("register_push_token", {
    p_token: token,
    p_platform: Platform.OS,
    p_device: Device.modelName ?? null,
    ...(rich ? { p_rich_chat: true } : {}),
  });
}

// After sign-out this phone stops getting the old account's pushes.
onBeforeSignOut(async () => {
  markAppNavigationReady(false);
  void clearAllChatNotifications();
  if (!currentToken) return;
  await supabase.rpc("unregister_push_token", { p_token: currentToken });
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATIC_STUDENT_ROUTES = new Set([
  "/",
  "/(tabs)",
  "/(tabs)/index",
  "/(tabs)/community",
  "/(tabs)/marketplace",
  "/(tabs)/ai",
  "/(tabs)/housing",
  "/(tabs)/study",
  "/(tabs)/inbox",
  "/(tabs)/profile",
  "/notifications",
  "/support",
  "/support-assistant",
  "/support-new",
  "/orders",
  "/market-orders",
  "/wallet",
  "/wallet-account",
  "/transactions",
  "/payout",
  "/earnings",
  "/payments",
  "/payment-security",
  "/premium",
  "/streak",
  "/celebrations",
  "/viewings",
  "/my-room",
  "/apartment",
  "/maintenance",
  "/verify",
  "/roles",
  "/meetings",
  "/calls",
  "/cart",
  "/checkout",
  "/sell",
  "/my-listings",
  "/campus",
  "/onboarding",
  "/exam-goals",
  "/preferences",
  "/settings",
  "/profile-edit",
  "/my-location",
  "/housing-preferences",
  "/change-password",
  "/study-lock",
  "/report",
  "/review",
  "/compose",
  "/transfer",
  "/transfer/confirm",
  "/explore/guides",
  "/study/classes",
  "/study/assignments",
  "/study/announcements",
  "/study/exams",
  "/study/groups",
  "/study/timetable",
  "/study/planner",
  "/study/courses",
  "/study/cgpa",
  "/study/notes",
  "/study/feed",
  "/roommates",
  "/roommates/new",
  "/sos",
  "/sos/contacts",
  "/people/me",
  "/inbox/requests",
  "/inbox/discover-groups",
  "/inbox/ai-profile",
  "/inbox/ai-avatar",
]);

const TAB_ALIASES: Record<string, string> = {
  "/inbox": "/(tabs)/inbox",
  "/housing": "/(tabs)/housing",
  "/community": "/(tabs)/community",
  "/marketplace": "/(tabs)/marketplace",
  "/study": "/(tabs)/study",
  "/study/ai": "/(tabs)/ai",
  "/ai": "/(tabs)/ai",
};

const UUID_PREFIXES = [
  "/rooms/quiz/",
  "/rooms/debate/",
  "/explore/business/",
  "/explore/marketplace/",
  "/study/assignment/",
  "/study/class/",
  "/study/feed/",
  "/study/notes/",
  "/roommates/",
  "/housing/",
  "/people/",
  "/rooms/",
  "/inbox/",
  "/post/",
  "/call/",
  "/sos/",
];

function normalizePath(path: string): string {
  const collapsed = path.trim().replace(/\/{2,}/g, "/");
  if (collapsed.length > 1 && collapsed.endsWith("/")) return collapsed.slice(0, -1);
  return collapsed || "/";
}

function parseQuery(search: string): URLSearchParams {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
}

/**
 * Validates and normalizes any push / notification link for the student app.
 * Unknown, malformed, or business-portal-only links safely resolve to `/notifications`.
 */
export function resolveStudentLink(rawLink: unknown): string {
  if (typeof rawLink !== "string") return "/notifications";
  const trimmed = rawLink.trim();
  if (!trimmed.startsWith("/")) return "/notifications";

  const hashIdx = trimmed.indexOf("#");
  const noHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const qIdx = noHash.indexOf("?");
  let path = normalizePath(qIdx >= 0 ? noHash.slice(0, qIdx) : noHash);
  const query = qIdx >= 0 ? noHash.slice(qIdx) : "";
  const params = query ? parseQuery(query) : null;

  // Normalize known legacy/shorthand routes
  if (TAB_ALIASES[path]) path = TAB_ALIASES[path];
  else if (/^\/feed\/([^/]+)$/.test(path)) path = path.replace(/^\/feed\//, "/post/");
  else if (/^\/profile\/([^/]+)$/.test(path)) path = path.replace(/^\/profile\//, "/people/");
  else if (/^\/study\/assignments\/([^/]+)$/.test(path)) path = path.replace(/^\/study\/assignments\//, "/study/assignment/");

  const cleanTarget = `${path}${query}`;

  if (STATIC_STUDENT_ROUTES.has(path)) {
    return path === "/" ? "/(tabs)" : cleanTarget;
  }

  // Query-required inbox helper routes
  if (path === "/inbox/info" || path === "/inbox/add-members" || path === "/inbox/media" || path === "/inbox/starred" || path === "/inbox/join-requests") {
    const id = params?.get("id") ?? "";
    return UUID_RE.test(id) ? cleanTarget : "/notifications";
  }

  // Receipt screen requires kind + (id or ref)
  if (path === "/receipt") {
    const kind = params?.get("kind") ?? "food";
    const id = params?.get("id") ?? "";
    const ref = params?.get("ref") ?? "";
    if (!["food", "market", "topup", "request", "tx"].includes(kind)) return "/notifications";
    if (kind === "topup" ? !ref.trim() : !id.trim()) return "/notifications";
    return cleanTarget;
  }

  // Dynamic UUID routes (single segment after prefix, except /rooms/quiz/<uuid> and /rooms/debate/<uuid>)
  for (const prefix of UUID_PREFIXES) {
    if (path.startsWith(prefix)) {
      const rest = path.slice(prefix.length);
      if (UUID_RE.test(rest)) return cleanTarget;
    }
  }

  // Non-UUID dynamic routes
  if (path.startsWith("/people/handle/")) {
    const handle = path.slice("/people/handle/".length);
    return handle && !handle.includes("/") ? cleanTarget : "/notifications";
  }
  if (path.startsWith("/hashtag/")) {
    const tag = path.slice("/hashtag/".length);
    return tag && !tag.includes("/") ? cleanTarget : "/notifications";
  }
  if (path.startsWith("/live/")) {
    const room = path.slice("/live/".length);
    return room && !room.includes("/") ? cleanTarget : "/notifications";
  }
  if (path === "/legal/privacy" || path === "/legal/terms") {
    return cleanTarget;
  }

  return "/notifications";
}

function comparableRoute(link: string): { pathname: string; queryKey: string } {
  const qIdx = link.indexOf("?");
  let path = normalizePath(qIdx >= 0 ? link.slice(0, qIdx) : link);
  if (path === "/(tabs)" || path === "/(tabs)/index") path = "/";
  else if (path.startsWith("/(tabs)/")) path = path.slice("/(tabs)".length);
  const query = qIdx >= 0 ? parseQuery(link.slice(qIdx)) : null;
  const picked: string[] = [];
  if (query) {
    for (const k of ["id", "kind", "ref", "room", "tag", "handle", "doc", "conversationId"]) {
      const v = query.get(k);
      if (v) picked.push(`${k}=${v}`);
    }
  }
  return { pathname: path, queryKey: picked.sort().join("&") };
}

/**
 * Navigates safely to a validated student-app link, skipping duplicate navigation
 * if the user is already viewing that exact screen and parameters.
 */
export function navigateToStudentLink(rawLink: unknown): boolean {
  const target = resolveStudentLink(rawLink);
  const next = comparableRoute(target);
  const curPath =
    currentRoute.pathname === "/(tabs)" || currentRoute.pathname === "/(tabs)/index"
      ? "/"
      : currentRoute.pathname.startsWith("/(tabs)/")
        ? currentRoute.pathname.slice("/(tabs)".length)
        : currentRoute.pathname;

  if (curPath === next.pathname && currentRoute.queryKey === next.queryKey) {
    return false;
  }

  try {
    if (target.startsWith("/(tabs)")) {
      router.navigate(target as Href);
    } else {
      router.push(target as Href);
    }
    return true;
  } catch {
    try {
      router.replace("/notifications");
    } catch {
      // Navigator not ready yet; handled on next tick
    }
    return false;
  }
}

/** The notifications-table row id the push was sent for (chat pushes have none). */
function extractNotificationId(request: Notifications.NotificationRequest): string | null {
  const remote = (request.trigger as { remoteMessage?: { data?: Record<string, unknown> } } | null)?.remoteMessage;
  const data = { ...(remote?.data ?? {}), ...(request.content.data ?? {}) };
  return typeof data.notification_id === "string" && /^[0-9a-f-]{36}$/i.test(data.notification_id) ? data.notification_id : null;
}

function extractRequestLink(request: Notifications.NotificationRequest): string {
  // System-shown FCM notifications carry their data on the trigger's remote message.
  const remote = (request.trigger as { remoteMessage?: { data?: Record<string, unknown> } } | null)?.remoteMessage;
  const data = { ...(remote?.data ?? {}), ...(request.content.data ?? {}) };
  return resolveStudentLink(data.link);
}

/** Registers this phone for push while someone is signed in, and opens tapped notifications. */
export function usePushNotifications() {
  const { user, loading: authLoading } = useAuth();
  const rootNavState = useRootNavigationState();
  const segments = useSegments();
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ setup?: string }>();
  const handledIds = useRef<Set<string>>(new Set());
  const pendingRef = useRef<{ id: string; link: string; nid: string | null } | null>(null);
  const lastResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (!user || Platform.OS === "web") return;
    let cancelled = false;
    void (async () => {
      try {
        await ensureChannel();
        let { status } = await Notifications.getPermissionsAsync();
        if (status !== "granted") {
          ({ status } = await Notifications.requestPermissionsAsync());
        }
        if (status !== "granted" || cancelled) return;
        // Channels exist (above); now the chat task + Reply / Mark as read buttons.
        const rich = await ensureChatPushReady();
        const { data } = await Notifications.getDevicePushTokenAsync();
        if (!cancelled && typeof data === "string" && data) await saveToken(data, rich);
      } catch {
        // Emulators without Play Services have no token; nothing else to do.
      }
    })();
    const sub = Notifications.addPushTokenListener(({ data }) => {
      if (typeof data === "string" && data) void ensureChatPushReady().then((rich) => saveToken(data, rich));
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [user]);

  const queueResponse = useRef((response: Notifications.NotificationResponse | null | undefined) => {
    if (!response) return;
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
      // Reply / Mark as read pressed while the app is open (the background task covers the closed case).
      void handleChatActionResponse(response).catch(() => undefined);
      return;
    }
    const id = response.notification.request.identifier;
    if (handledIds.current.has(id)) return;
    pendingRef.current = {
      id,
      link: extractRequestLink(response.notification.request),
      nid: extractNotificationId(response.notification.request),
    };
  });

  // 1. Check cold-start notification response + subscribe to warm/foreground taps.
  useEffect(() => {
    if (Platform.OS === "web") return;
    let active = true;
    void Notifications.getLastNotificationResponseAsync()
      .then((resp) => {
        if (active && resp) {
          queueResponse.current(resp);
          for (const cb of [...tabsReadyListeners]) cb();
        }
      })
      .catch(() => undefined);
    const sub = Notifications.addNotificationResponseReceivedListener((resp) => {
      queueResponse.current(resp);
      for (const cb of [...tabsReadyListeners]) cb();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  // 2. Also observe useLastNotificationResponse hook updates.
  useEffect(() => {
    if (lastResponse) queueResponse.current(lastResponse);
  }, [lastResponse]);

  // 3. Flush queued notification navigation once auth, root navigator, and initial tab/onboarding gates are settled.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tryFlush = () => {
      const pending = pendingRef.current;
      if (!pending || handledIds.current.has(pending.id)) return;
      if (authLoading || !user || !rootNavState?.key) return;
      const top = segments[0];
      if (!top || top === "index" || top === "(auth)") return;
      const setupFlag = Array.isArray(params.setup) ? params.setup[0] : params.setup;
      if (top === "onboarding" || (top === "exam-goals" && setupFlag === "1")) return;
      if (top === "(tabs)" && !tabsReady) return;

      handledIds.current.add(pending.id);
      pendingRef.current = null;
      // Opening it from the tray counts as reading it (the query only runs once `.then` is attached).
      if (pending.nid) {
        void supabase.from("notifications").update({ is_read: true }).eq("id", pending.nid).then(() => undefined);
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        navigateToStudentLink(pending.link);
      }, 60);
    };

    tryFlush();
    tabsReadyListeners.add(tryFlush);
    return () => {
      tabsReadyListeners.delete(tryFlush);
      if (timer) clearTimeout(timer);
    };
  }, [user, authLoading, rootNavState?.key, segments, pathname, params.setup, lastResponse]);
}
