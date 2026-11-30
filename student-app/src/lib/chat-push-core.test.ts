// Run with: node src/lib/chat-push-core.test.ts   (Node 22.6+ strips the types; no test runner needed)
import assert from "node:assert/strict";
import {
  MAX_LINES,
  addIncoming,
  addMine,
  chatNotificationId,
  composeContent,
  emptyBuffer,
  parseClear,
  parseRichMessage,
  uuidFromString,
  // @ts-ignore node needs the .ts extension, the app's tsconfig does not allow it
} from "./chat-push-core.ts";

const CONV = "3a76aafc-7e6b-4515-b378-ffc0a0dfd648";
let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`ok  ${name}`);
};

test("direct chat: one message shows plain text, no count", () => {
  const b = addIncoming(emptyBuffer(CONV, "Ada", false), { id: "m1", who: "Ada", text: "how far", at: 1 });
  assert.deepEqual(composeContent(b), { title: "Ada", subtitle: null, body: "how far" });
});

test("direct chat: three messages stack, newest first, header counts them", () => {
  let b = emptyBuffer(CONV, "Ada", false);
  b = addIncoming(b, { id: "m1", who: "Ada", text: "how far", at: 1 });
  b = addIncoming(b, { id: "m2", who: "Ada", text: "you there?", at: 2 });
  b = addIncoming(b, { id: "m3", who: "Ada", text: "call me", at: 3 });
  const c = composeContent(b);
  assert.equal(c.subtitle, "3 new messages");
  assert.equal(c.body, "call me\nyou there?\nhow far");
  assert.equal(c.title, "Ada");
});

test("group chat: lines carry the sender name", () => {
  let b = emptyBuffer(CONV, "CSC 200 Class", true);
  b = addIncoming(b, { id: "a", who: "Ada", text: "notes?", at: 1 });
  b = addIncoming(b, { id: "b", who: "Tunde", text: "sending now", at: 2 });
  assert.deepEqual(composeContent(b), {
    title: "CSC 200 Class",
    subtitle: "2 new messages",
    body: "Tunde: sending now\nAda: notes?",
  });
});

test("only the last MAX_LINES lines are kept but the count is not capped", () => {
  let b = emptyBuffer(CONV, "Ada", false);
  for (let i = 1; i <= 8; i++) b = addIncoming(b, { id: `m${i}`, who: "Ada", text: `msg ${i}`, at: i });
  assert.equal(b.lines.length, MAX_LINES);
  const c = composeContent(b);
  assert.equal(c.subtitle, "8 new messages");
  assert.equal(c.body.split("\n").length, MAX_LINES);
  assert.ok(c.body.startsWith("msg 8"));
  assert.ok(!c.body.includes("msg 3"));
});

test("the same message delivered twice is ignored (same object returned)", () => {
  const b = addIncoming(emptyBuffer(CONV, "Ada", false), { id: "m1", who: "Ada", text: "hi", at: 1 });
  assert.equal(addIncoming(b, { id: "m1", who: "Ada", text: "hi", at: 1 }), b);
});

test("an inline reply adds 'You: ...' and resets the unread count", () => {
  let b = emptyBuffer(CONV, "Ada", false);
  b = addIncoming(b, { id: "m1", who: "Ada", text: "how far", at: 1 });
  b = addIncoming(b, { id: "m2", who: "Ada", text: "you there?", at: 2 });
  b = addMine(b, { id: "c1", text: "  yes   i am  ", at: 3 });
  assert.equal(b.unread, 0);
  assert.deepEqual(composeContent(b), { title: "Ada", subtitle: null, body: "You: yes i am\nyou there?\nhow far" });
  // and a new message after the reply starts the count again
  b = addIncoming(b, { id: "m3", who: "Ada", text: "ok", at: 4 });
  assert.equal(composeContent(b).subtitle, null);
  assert.equal(composeContent(b).body.split("\n")[0], "ok");
});

test("a reply sent twice (task + app listener) is added once", () => {
  let b = addIncoming(emptyBuffer(CONV, "Ada", false), { id: "m1", who: "Ada", text: "hi", at: 1 });
  b = addMine(b, { id: "c1", text: "hello", at: 2 });
  assert.equal(addMine(b, { id: "c1", text: "hello", at: 2 }), b);
});

test("rev increases on every change", () => {
  let b = emptyBuffer(CONV, "Ada", false);
  const r0 = b.rev;
  b = addIncoming(b, { id: "m1", who: "Ada", text: "hi", at: 1 });
  const r1 = b.rev;
  b = addMine(b, { id: "c1", text: "yo", at: 2 });
  assert.ok(r1 > r0 && b.rev > r1);
});

test("whitespace/newlines in a message are collapsed so one message is one line", () => {
  const b = addIncoming(emptyBuffer(CONV, "Ada", false), { id: "m1", who: "Ada", text: "line1\n\nline2   end", at: 1 });
  assert.equal(composeContent(b).body, "line1 line2 end");
});

test("parseRichMessage reads the push-dispatch data payload", () => {
  const m = parseRichMessage({
    rich: "1",
    link: `/inbox/${CONV}`,
    conversation_id: CONV,
    category: "chat",
    c_conv: CONV,
    c_mid: "11111111-1111-4111-8111-111111111111",
    c_title: "CSC 200 Class",
    c_sender: "Ada",
    c_text: "notes?",
    c_group: "1",
    c_channel: "campusos_rooms_s2",
    c_ts: "1764543600000",
    dataString: null,
  });
  assert.deepEqual(m, {
    conv: CONV,
    messageId: "11111111-1111-4111-8111-111111111111",
    title: "CSC 200 Class",
    sender: "Ada",
    text: "notes?",
    group: true,
    channel: "campusos_rooms_s2",
    link: `/inbox/${CONV}`,
    at: 1764543600000,
  });
});

test("parseRichMessage ignores classic pushes, other categories and bad ids", () => {
  assert.equal(parseRichMessage({ link: `/inbox/${CONV}`, conversation_id: CONV, category: "chat" }), null);
  assert.equal(parseRichMessage({ notification_id: "x", category: "money" }), null);
  assert.equal(parseRichMessage({ rich: "1", c_conv: "not-a-uuid", c_text: "x" }), null);
  assert.equal(parseRichMessage({ rich: "1", c_clear: CONV }), null);
  assert.equal(parseRichMessage(null), null);
  assert.equal(parseRichMessage("x"), null);
});

test("parseClear", () => {
  assert.equal(parseClear({ rich: "1", c_clear: CONV }), CONV);
  assert.equal(parseClear({ rich: "1", c_clear: "nope" }), null);
  assert.equal(parseClear({ c_clear: CONV }), null);
  assert.equal(parseClear({ rich: "1", c_conv: CONV, c_text: "hi" }), null);
});

test("notification identifier is per conversation", () => {
  assert.equal(chatNotificationId(CONV), `chat-${CONV}`);
});

test("uuidFromString is a stable v4-shaped uuid that differs per input", () => {
  const a = uuidFromString(`${CONV}|hello|1764543600`);
  const b = uuidFromString(`${CONV}|hello|1764543600`);
  const c = uuidFromString(`${CONV}|hello!|1764543600`);
  const d = uuidFromString(`${CONV}|hello|1764543601`);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
  for (const u of [a, c, d, uuidFromString(""), uuidFromString("x")]) {
    assert.match(u, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  }
});

console.log(`\n${passed} tests passed`);
