import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import * as Device from "expo-device";
import { onBeforeSignOut, useAuth } from "@/src/lib/auth";
import { supabase } from "@/src/lib/supabase";

let openConversation: string | null = null;
let currentToken: string | null = null;

/** The chat on screen right now; its pushes are not shown as banners. */
export function setOpenConversation(id: string | null) {
  openConversation = id;
}

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const conv = n.request.content.data?.conversation_id;
    // A call that arrives while the app is open rings on its own full screen
    // (see calls.ts), so the system banner and tone would only double up.
    const remote = (n.request.trigger as { remoteMessage?: { data?: Record<string, unknown> } } | null)?.remoteMessage;
    const category = n.request.content.data?.category ?? remote?.data?.category;
    const quiet = (typeof conv === "string" && conv === openConversation) || category === "call";
    return {
      shouldShowBanner: !quiet,
      shouldShowList: !quiet,
      shouldPlaySound: !quiet,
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
  { id: "campusos_study_s1", name: "Study tips", description: "Hourly tips, topics and questions for your course", sound: SOUND.other },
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

async function saveToken(token: string) {
  currentToken = token;
  await supabase.rpc("register_push_token", {
    p_token: token,
    p_platform: Platform.OS,
    p_device: Device.modelName ?? null,
  });
}

// After sign-out this phone stops getting the old account's pushes.
onBeforeSignOut(async () => {
  if (!currentToken) return;
  await supabase.rpc("unregister_push_token", { p_token: currentToken });
});

function openLink(request: Notifications.NotificationRequest) {
  // System-shown FCM notifications carry their data on the trigger's remote message.
  const remote = (request.trigger as { remoteMessage?: { data?: Record<string, unknown> } } | null)?.remoteMessage;
  const data = { ...(remote?.data ?? {}), ...(request.content.data ?? {}) };
  const link = typeof data.link === "string" && data.link.startsWith("/") ? data.link : "/notifications";
  router.push(link as never);
}

/** Registers this phone for push while someone is signed in, and opens tapped notifications. */
export function usePushNotifications() {
  const { user } = useAuth();
  const handledResponse = useRef<string | null>(null);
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
        const { data } = await Notifications.getDevicePushTokenAsync();
        if (!cancelled && typeof data === "string" && data) await saveToken(data);
      } catch {
        // Emulators without Play Services have no token; nothing else to do.
      }
    })();
    const sub = Notifications.addPushTokenListener(({ data }) => {
      if (typeof data === "string" && data) void saveToken(data);
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [user]);

  useEffect(() => {
    if (!user || !lastResponse) return;
    const id = lastResponse.notification.request.identifier;
    if (handledResponse.current === id) return;
    handledResponse.current = id;
    if (lastResponse.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    // Give the navigator a moment to mount on a cold start.
    setTimeout(() => openLink(lastResponse.notification.request), 300);
  }, [user, lastResponse]);
}
