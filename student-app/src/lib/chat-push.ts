import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import {
  addIncoming,
  addMine,
  chatNotificationId,
  composeContent,
  emptyBuffer,
  parseClear,
  parseRichMessage,
  uuidFromString,
  type ChatBuffer,
  type RichChatMessage,
} from "@/src/lib/chat-push-core";
import { markConversationRead, sendMessage } from "@/src/lib/messaging";
import { supabase } from "@/src/lib/supabase";

/**
 * WhatsApp-style chat pushes (Android).
 *
 * push-dispatch sends phones that registered `rich_chat` a DATA-ONLY high-priority FCM message
 * (no `notification` block). expo-notifications runs the background task below for it, in every
 * app state (foreground, background, killed), and the task posts ONE local notification per
 * conversation under the identifier `chat-<conversation id>`. Posting again with the same
 * identifier replaces it, so the tray notification keeps stacking the latest lines. The category
 * gives it "Reply" (inline text) and "Mark as read" buttons; while the app is not in the
 * foreground, expo-notifications also runs this task for those button presses.
 *
 * Everything is wrapped so a failure still ends in a basic notification: a message is never lost.
 */

export const CHAT_PUSH_TASK = "campusos-chat-push";
export const CHAT_CATEGORY = "chat-message";
const ACTION_REPLY = "reply";
const ACTION_READ = "mark-read";

// Must match student-app/src/lib/push.ts (channels and sounds) and push-dispatch.
const CHAT_CHANNEL = "campusos_chat_s2";
const ROOMS_CHANNEL = "campusos_rooms_s2";
const GENERAL_CHANNEL = "campusos_general_s2";
const KNOWN_CHANNELS = new Set([CHAT_CHANNEL, ROOMS_CHANNEL]);
const MESSAGE_SOUND = "campusos_message.mp3";

/** How long the "You: ..." line stays after an inline reply before the notification clears itself. */
const CLEAR_AFTER_REPLY_MS = 4000;

const BUFFER_KEY = (conv: string) => `chatpush:v1:${conv}`;
const INDEX_KEY = "chatpush:v1:index";
const DONE_KEY = "chatpush:v1:done";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------------------------
// Which chat is open on screen right now (its pushes are not shown).

let openChat: string | null = null;
export function setOpenChat(id: string | null) {
  openChat = id;
}

// ---------------------------------------------------------------------------------------------
// Small helpers

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs jobs for one conversation one after another (two quick messages must not lose a line). */
const chains = new Map<string, Promise<unknown>>();
function serial<T>(conv: string, job: () => Promise<T>): Promise<T> {
  const prev = chains.get(conv) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(job);
  chains.set(
    conv,
    next.catch(() => undefined),
  );
  return next;
}

async function loadBuffer(conv: string): Promise<ChatBuffer | null> {
  try {
    const raw = await AsyncStorage.getItem(BUFFER_KEY(conv));
    if (!raw) return null;
    const b = JSON.parse(raw) as ChatBuffer;
    return b && b.conv === conv && Array.isArray(b.lines) ? b : null;
  } catch {
    return null;
  }
}

async function saveBuffer(buf: ChatBuffer) {
  await AsyncStorage.setItem(BUFFER_KEY(buf.conv), JSON.stringify({ ...buf, shownAt: Date.now() }));
  try {
    const raw = await AsyncStorage.getItem(INDEX_KEY);
    const ids: string[] = raw ? JSON.parse(raw) : [];
    if (!ids.includes(buf.conv)) await AsyncStorage.setItem(INDEX_KEY, JSON.stringify([...ids, buf.conv].slice(-50)));
  } catch {
    // The index only helps the sign-out clean-up.
  }
}

async function removeBuffer(conv: string) {
  await AsyncStorage.removeItem(BUFFER_KEY(conv)).catch(() => undefined);
}

function dataOf(content: unknown): Record<string, unknown> {
  const c = (content ?? {}) as { data?: unknown; dataString?: unknown };
  if (c.data && typeof c.data === "object") return c.data as Record<string, unknown>;
  // Background-task payloads carry the data of a local notification as a JSON string.
  if (typeof c.dataString === "string") {
    try {
      const parsed = JSON.parse(c.dataString);
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
      // fall through
    }
  }
  return {};
}

function conversationOf(n: Notifications.Notification): string | null {
  const remote = (n.request.trigger as { remoteMessage?: { data?: Record<string, unknown> } } | null)?.remoteMessage;
  const conv = dataOf(n.request.content).conversation_id ?? remote?.data?.conversation_id;
  return typeof conv === "string" && UUID_RE.test(conv) ? conv : null;
}

// ---------------------------------------------------------------------------------------------
// Notification category (the Reply / Mark as read buttons)

let categoryReady: Promise<void> | null = null;
export function ensureChatCategory(): Promise<void> {
  categoryReady ??= Notifications.setNotificationCategoryAsync(CHAT_CATEGORY, [
    {
      identifier: ACTION_REPLY,
      buttonTitle: "Reply",
      textInput: { submitButtonTitle: "Send", placeholder: "Reply" },
      options: { opensAppToForeground: false },
    },
    {
      identifier: ACTION_READ,
      buttonTitle: "Mark as read",
      options: { opensAppToForeground: false },
    },
  ])
    .then(() => undefined)
    .catch((e) => {
      categoryReady = null;
      throw e;
    });
  return categoryReady;
}

/**
 * Registers the background task and the buttons. Resolves true only when both worked: that is the
 * condition for telling the server this phone can take the rich payload (`rich_chat`).
 */
let readyPromise: Promise<boolean> | null = null;
export function ensureChatPushReady(): Promise<boolean> {
  if (Platform.OS !== "android") return Promise.resolve(false);
  readyPromise ??= (async () => {
    if (!TaskManager.isTaskDefined(CHAT_PUSH_TASK)) return false;
    await ensureChatCategory();
    await Notifications.registerTaskAsync(CHAT_PUSH_TASK);
    return true;
  })()
    .then((ok) => {
      if (!ok) readyPromise = null;
      return ok;
    })
    .catch(() => {
      readyPromise = null;
      return false;
    });
  return readyPromise;
}

// ---------------------------------------------------------------------------------------------
// Posting / clearing the tray notification

async function isShowing(conv: string): Promise<boolean> {
  try {
    const id = chatNotificationId(conv);
    return (await Notifications.getPresentedNotificationsAsync()).some((n) => n.request.identifier === id);
  } catch {
    return true; // can't tell: keep the running conversation
  }
}

async function channelFor(group: boolean, requested: string | null) {
  const wanted = requested && KNOWN_CHANNELS.has(requested) ? requested : group ? ROOMS_CHANNEL : CHAT_CHANNEL;
  try {
    if (Platform.OS === "android" && !(await Notifications.getNotificationChannelAsync(wanted))) return GENERAL_CHANNEL;
  } catch {
    // keep `wanted`
  }
  return wanted;
}

type PostOptions = { channel: string | null; link: string; silent: boolean };

async function post(buf: ChatBuffer, opts: PostOptions) {
  const content = composeContent(buf);
  let withActions = true;
  try {
    await ensureChatCategory();
  } catch {
    withActions = false;
  }
  await Notifications.scheduleNotificationAsync({
    identifier: chatNotificationId(buf.conv),
    content: {
      title: content.title,
      subtitle: content.subtitle,
      body: content.body,
      data: { link: opts.link, conversation_id: buf.conv, category: "chat", rich: true, silent_update: opts.silent },
      sound: opts.silent ? false : MESSAGE_SOUND,
      priority: Notifications.AndroidNotificationPriority.HIGH,
      ...(withActions ? { categoryIdentifier: CHAT_CATEGORY } : {}),
    },
    trigger: { channelId: await channelFor(buf.group, opts.channel) },
  });
}

/** Last resort: a plain notification for the message, so it is never missed. */
async function postBasic(msg: RichChatMessage) {
  for (const channelId of [await channelFor(msg.group, msg.channel).catch(() => CHAT_CHANNEL), GENERAL_CHANNEL]) {
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: chatNotificationId(msg.conv),
        content: {
          title: msg.title,
          body: msg.group && msg.sender ? `${msg.sender}: ${msg.text}` : msg.text,
          data: { link: msg.link, conversation_id: msg.conv, category: "chat" },
          sound: MESSAGE_SOUND,
        },
        trigger: { channelId },
      });
      return;
    } catch {
      // try the next channel
    }
  }
}

/** Removes the tray notification(s) and the saved lines for one conversation. */
export async function clearChatNotification(conv: string) {
  await Notifications.dismissNotificationAsync(chatNotificationId(conv)).catch(() => undefined);
  try {
    // Also the classic (system-shown) notifications for this chat.
    for (const n of await Notifications.getPresentedNotificationsAsync()) {
      if (conversationOf(n) === conv) await Notifications.dismissNotificationAsync(n.request.identifier).catch(() => undefined);
    }
  } catch {
    // nothing else to clear
  }
  await removeBuffer(conv);
}

/** Sign-out: no message text is left in the tray or on disk. */
export async function clearAllChatNotifications() {
  try {
    const raw = await AsyncStorage.getItem(INDEX_KEY);
    const ids: string[] = raw ? JSON.parse(raw) : [];
    for (const conv of ids) await clearChatNotification(conv);
    await AsyncStorage.multiRemove([INDEX_KEY, DONE_KEY]);
  } catch {
    // best effort
  }
}

// ---------------------------------------------------------------------------------------------
// A rich chat push arrived

async function presentRich(msg: RichChatMessage) {
  try {
    // The chat is open on screen: it shows the message itself.
    if (openChat === msg.conv) {
      await clearChatNotification(msg.conv);
      return;
    }
    await serial(msg.conv, async () => {
      let buf = await loadBuffer(msg.conv);
      // If the earlier notification is gone (swiped away, opened, cleared) start a new stack.
      // (A notification posted a moment ago may not be listed yet, so it counts as showing.)
      const justPosted = !!buf?.shownAt && Date.now() - buf.shownAt < 4000;
      if (!buf || (!justPosted && !(await isShowing(msg.conv)))) buf = emptyBuffer(msg.conv, msg.title, msg.group);
      const next = addIncoming({ ...buf, title: msg.title, group: msg.group }, {
        id: msg.messageId,
        who: msg.group ? msg.sender : msg.title,
        text: msg.text,
        at: msg.at,
      });
      if (next === buf) return; // the same message delivered twice
      await saveBuffer(next);
      await post(next, { channel: msg.channel, link: msg.link, silent: false });
    });
  } catch {
    await postBasic(msg);
  }
}

// ---------------------------------------------------------------------------------------------
// Button presses ("Reply" with text, "Mark as read")

type ActionResponse = {
  actionIdentifier: string;
  userText?: string | null;
  notification: { date?: number | string; request: { identifier: string; content: unknown } };
};

const claimedHere = new Set<string>();

/** True the first time an action is seen. A press can reach both the task and the app listener, and
 * a press handled by the task while the app was closed is replayed to the app on its next start. */
async function claim(key: string): Promise<boolean> {
  if (claimedHere.has(key)) return false;
  claimedHere.add(key);
  try {
    const raw = await AsyncStorage.getItem(DONE_KEY);
    const done: string[] = raw ? JSON.parse(raw) : [];
    if (done.includes(key)) return false;
    await AsyncStorage.setItem(DONE_KEY, JSON.stringify([...done, key].slice(-30)));
  } catch {
    // If storage fails the in-memory guard and the reply's client id still protect against repeats.
  }
  return true;
}

async function sessionUserId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession(); // refreshes an expired access token
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}

const isDuplicate = (e: unknown) => {
  const x = e as { code?: string; message?: string } | null;
  return x?.code === "23505" || /duplicate key|client_id_uidx/i.test(x?.message ?? "");
};

/** Handles a Reply / Mark as read press. Returns false when the response is not one of ours. */
export async function handleChatActionResponse(response: ActionResponse): Promise<boolean> {
  const action = response.actionIdentifier;
  if (action !== ACTION_REPLY && action !== ACTION_READ) return false;
  const data = dataOf(response.notification?.request?.content);
  const conv = typeof data.conversation_id === "string" && UUID_RE.test(data.conversation_id) ? data.conversation_id : null;
  if (!conv) return false;

  const text = (response.userText ?? "").trim();
  const key = `${response.notification.request.identifier}|${action}|${response.notification.date ?? ""}|${text}`;
  if (!(await claim(key))) return true;

  const link = typeof data.link === "string" ? data.link : `/inbox/${conv}`;
  const userId = await sessionUserId();

  try {
    if (action === ACTION_READ) {
      if (!userId) return true; // signed out: leave it
      await markConversationRead(supabase, conv, userId);
      await clearChatNotification(conv);
      return true;
    }

    // Reply
    const repliedRev = await serial(conv, async (): Promise<number | null> => {
      const buf = (await loadBuffer(conv)) ?? emptyBuffer(conv, titleOf(response), false);
      if (!text) {
        await post(buf, { channel: null, link, silent: true }); // stop the spinner on an empty reply
        return null;
      }
      const clientId = uuidFromString(`${conv}|${text}|${response.notification.date ?? ""}`);
      let sent = false;
      if (userId) {
        try {
          await sendMessage(supabase, { conversationId: conv, body: text, clientId });
          sent = true;
        } catch (e) {
          sent = isDuplicate(e); // the same reply already went through
        }
      }
      if (!sent) {
        const failed = addMine(buf, { id: `failed-${clientId}`, text: `Not sent: ${text}. Open CampusOS to retry.`, at: Date.now() });
        await saveBuffer(failed);
        await post(failed, { channel: null, link, silent: true });
        return null;
      }
      if (userId) await markConversationRead(supabase, conv, userId).catch(() => undefined);
      const replied = addMine(buf, { id: clientId, text, at: Date.now() });
      await saveBuffer(replied);
      await post(replied, { channel: null, link, silent: true });
      return replied.rev;
    });
    if (repliedRev !== null) {
      // Like WhatsApp: the reply shows for a moment, then the notification goes away unless
      // another message arrived in between. (Outside `serial`, so a new message is not held up.)
      await sleep(CLEAR_AFTER_REPLY_MS);
      await serial(conv, async () => {
        const now = await loadBuffer(conv);
        if (!now || now.rev === repliedRev) await clearChatNotification(conv);
      });
    }
  } catch {
    // Never leave the sender hanging on a spinner: put the notification back as it was.
    try {
      const buf = await loadBuffer(conv);
      if (buf) await post(buf, { channel: null, link, silent: true });
    } catch {
      // nothing more to do
    }
  }
  return true;
}

function titleOf(response: ActionResponse): string {
  const c = response.notification.request.content as { title?: unknown } | null;
  return typeof c?.title === "string" && c.title ? c.title : "Chat";
}

// ---------------------------------------------------------------------------------------------
// The background task

export async function handleChatTask(payload: unknown) {
  try {
    if (payload && typeof payload === "object" && "actionIdentifier" in payload) {
      await handleChatActionResponse(payload as ActionResponse);
      return;
    }
    const wrapped = (payload as { data?: unknown } | null)?.data;
    const clear = parseClear(wrapped) ?? parseClear(payload);
    if (clear) {
      await clearChatNotification(clear);
      return;
    }
    const msg = parseRichMessage(wrapped) ?? parseRichMessage(payload);
    if (msg) await presentRich(msg);
  } catch {
    // The task must never throw: nothing useful can be done with the error here.
  }
}
