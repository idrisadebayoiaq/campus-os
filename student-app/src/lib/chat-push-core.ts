/**
 * Pure helpers for the WhatsApp-style chat notification (no React Native imports, so they can be
 * unit-tested with plain node). The notification for one conversation keeps a small buffer of the
 * latest lines and is re-posted under the same identifier whenever something changes.
 */

export const MAX_LINES = 5;

/** One line of the stacked notification. */
export type ChatLine = {
  /** message id (or the client id of a message sent from the notification); used to ignore repeats */
  id: string;
  who: string;
  text: string;
  mine: boolean;
  at: number;
};

export type ChatBuffer = {
  conv: string;
  title: string;
  group: boolean;
  lines: ChatLine[];
  /** incoming messages since the user last read / replied (lines only keep the latest few) */
  unread: number;
  /** bumped on every change, lets a delayed clear detect that something newer arrived */
  rev: number;
  /** device time the notification was last posted (Android's list of shown notifications lags a moment) */
  shownAt?: number;
};

export type ChatContent = { title: string; subtitle: string | null; body: string };

/** What push-dispatch puts in the data-only FCM message for a chat message. All values are strings. */
export type RichChatMessage = {
  conv: string;
  messageId: string;
  title: string;
  sender: string;
  text: string;
  group: boolean;
  channel: string | null;
  link: string;
  at: number;
};

export const emptyBuffer = (conv: string, title: string, group: boolean): ChatBuffer => ({
  conv,
  title,
  group,
  lines: [],
  unread: 0,
  rev: 0,
});

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function push(buf: ChatBuffer, line: ChatLine): ChatBuffer {
  const lines = [...buf.lines, line].slice(-MAX_LINES);
  return { ...buf, lines, rev: buf.rev + 1 };
}

/** A message from someone else. Repeats of the same message id are ignored. */
export function addIncoming(buf: ChatBuffer, line: Omit<ChatLine, "mine">): ChatBuffer {
  if (buf.lines.some((l) => l.id === line.id)) return buf;
  return { ...push(buf, { ...line, who: clean(line.who), text: clean(line.text), mine: false }), unread: buf.unread + 1 };
}

/** A reply sent from the notification: shown as "You: ..." and counts as having read the chat. */
export function addMine(buf: ChatBuffer, line: Omit<ChatLine, "mine" | "who">): ChatBuffer {
  if (buf.lines.some((l) => l.id === line.id)) return buf;
  return { ...push(buf, { ...line, who: "You", text: clean(line.text), mine: true }), unread: 0 };
}

/**
 * The text to show. Android uses the first line when the notification is collapsed (banner, lock
 * screen), so the NEWEST line goes first: the banner always shows the message that just arrived.
 * Group chats prefix every line with the sender ("Ada: text"); a one-to-one chat shows the text only.
 */
export function composeContent(buf: ChatBuffer): ChatContent {
  const newestFirst = [...buf.lines].reverse();
  const body = newestFirst
    .map((l) => (l.mine ? `You: ${l.text}` : buf.group ? `${l.who}: ${l.text}` : l.text))
    .join("\n");
  const subtitle = buf.unread > 1 ? `${buf.unread} new messages` : null;
  return { title: buf.title, subtitle, body };
}

const asString = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads a push-dispatch "rich chat" data payload; null for anything else (classic pushes, other categories). */
export function parseRichMessage(data: unknown): RichChatMessage | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.rich !== "1" || d.c_clear) return null;
  const conv = asString(d.c_conv);
  const text = asString(d.c_text);
  if (!conv || !UUID_RE.test(conv) || text === null) return null;
  const at = Number(d.c_ts);
  return {
    conv,
    messageId: asString(d.c_mid) ?? `${conv}:${asString(d.c_ts) ?? text}`,
    title: asString(d.c_title) ?? "New message",
    sender: asString(d.c_sender) ?? asString(d.c_title) ?? "",
    text,
    group: d.c_group === "1",
    channel: asString(d.c_channel),
    link: asString(d.link) ?? `/inbox/${conv}`,
    at: Number.isFinite(at) && at > 0 ? at : Date.now(),
  };
}

/** A "this conversation was read elsewhere" data message: returns the conversation id to clear. */
export function parseClear(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const conv = asString(d.c_clear);
  return d.rich === "1" && conv && UUID_RE.test(conv) ? conv : null;
}

/** `chat-<conversation id>`: the notification identifier (Android tag) for one conversation. */
export const chatNotificationId = (conv: string) => `chat-${conv}`;

/**
 * A stable v4-shaped uuid derived from a string. A reply sent from the notification can be
 * delivered twice (background task + app listener); both derive the same client id, so the second
 * insert hits messages_client_id_uidx instead of posting the message twice.
 */
export function uuidFromString(seed: string): string {
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822507);
    h4 = Math.imul(h4 ^ ch, 3266489909);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  h3 = Math.imul(h3 ^ (h3 >>> 16), 2246822507) ^ Math.imul(h4 ^ (h4 >>> 13), 3266489909);
  h4 = Math.imul(h4 ^ (h4 >>> 16), 2246822507) ^ Math.imul(h3 ^ (h3 >>> 13), 3266489909);
  const hex = [h1, h2, h3, h4].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
  const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
