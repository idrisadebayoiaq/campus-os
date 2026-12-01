// Sends phone push (FCM v1) for a new notification row or chat message.
// Called by the notifications_push / messages_push triggers through pg_net.
// Auth: header x-push-token must match internal_secrets.push_token (no JWT).
// Secret: firebase_service_account (service account JSON for the Firebase project).

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

type ServiceAccount = { project_id: string; client_email: string; private_key: string };
type Push = {
  title: string;
  body: string;
  data: Record<string, string>;
  tag?: string;
  image?: string;
  channel?: string;
  sound?: string;
  // WhatsApp-style chat push for phones that registered rich_chat (see sendAll "data" mode).
  // These are data-only: the app's background task builds the stacked notification itself.
  // Keys must avoid the ones expo-notifications presents by itself (title, message, body, sound, tag ...).
  rich?: Record<string, string>;
};

const STUDENT_APP = "com.campusos.app";
const BUSINESS_APP = "com.campusos.business";

// The student app (1.2.3+) creates these channels, each with its CampusOS sound in res/raw.
// Older installs don't know them, so Android shows those pushes on the app's default channel.
// Ids and sounds must match student-app/src/lib/push.ts.
const GENERAL_CHANNEL = "campusos_general_s2";
const CHANNELS: Record<string, { id: string; sound: string }> = {
  general: { id: GENERAL_CHANNEL, sound: "campusos_other" },
  chat: { id: "campusos_chat_s2", sound: "campusos_message" },
  rooms: { id: "campusos_rooms_s2", sound: "campusos_message" },
  mentions: { id: "campusos_chat_s2", sound: "campusos_message" },
  call: { id: "campusos_call_s3", sound: "campusos_call_long" },
  money: { id: "campusos_money_s2", sound: "campusos_money" },
  school: { id: "campusos_school_s2", sound: "campusos_other" },
  study: { id: "campusos_study_s1", sound: "campusos_other" },
  streak: { id: "campusos_study_s1", sound: "campusos_other" },
  celebration: { id: GENERAL_CHANNEL, sound: "campusos_other" },
  // Emergency SOS: high-importance channel, alarm-style sound (set on the channel in push.ts).
  sos: { id: "campusos_sos_s1", sound: "default" },
};
const studentChannel = (category?: string | null) => (category && CHANNELS[category]) || CHANNELS.general;

let cachedToken: { value: string; expires: number } | null = null;

function serviceAccount(): ServiceAccount {
  const raw = Deno.env.get("firebase_service_account") || Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
  if (!raw) throw new Error("Missing firebase_service_account secret");
  const sa = JSON.parse(raw) as ServiceAccount;
  sa.private_key = sa.private_key.replace(/\\n/g, "\n");
  return sa;
}

function b64url(data: ArrayBuffer | string) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function accessToken(sa: ServiceAccount) {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const pem = sa.private_key.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claim}`));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claim}.${b64url(sig)}`,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) throw new Error(`oauth_failed ${JSON.stringify(json).slice(0, 200)}`);
  cachedToken = { value: json.access_token, expires: Date.now() + 3500_000 };
  return cachedToken.value;
}

// "classic": FCM notification block (the system shows it, even with the app closed).
// "data": high-priority data-only message handled by the app's background task (rich chat pushes).
type Mode = "classic" | "data";

async function sendAll(tokens: string[], push: Push, mode: Mode = "classic") {
  const sa = serviceAccount();
  const auth = await accessToken(sa);
  const dead: string[] = [];
  let sent = 0;
  const errors: string[] = [];
  for (const token of tokens) {
    if (mode === "data" && push.rich) {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: { token, data: push.rich, android: { priority: "HIGH", ttl: push.rich.c_clear ? "3600s" : "86400s" } },
        }),
      });
      if (res.ok) {
        sent++;
        continue;
      }
      const text = await res.text().catch(() => "");
      errors.push(`${res.status} ${text.slice(0, 200)}`);
      if (res.status === 404 || text.includes("UNREGISTERED") || text.includes("registration token is not a valid")) {
        dead.push(token);
        continue;
      }
      // Any other FCM error: fall back to the classic notification for this phone, so the
      // message is not lost (a clear message has no classic form).
      if (push.rich.c_clear) continue;
    }
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: push.title, body: push.body, ...(push.image ? { image: push.image } : {}) },
          data: push.data,
          android: {
            priority: "HIGH",
            // A ringing call is worthless a minute later.
            ttl: push.channel === CHANNELS.call.id ? "60s" : push.channel === CHANNELS.sos.id ? "3600s" : "86400s",
            notification: {
              channel_id: push.channel || GENERAL_CHANNEL,
              sound: push.sound || "default",
              ...(push.channel === CHANNELS.call.id || push.channel === CHANNELS.sos.id
                ? { notification_priority: "PRIORITY_MAX", visibility: "PUBLIC" }
                : {}),
              ...(push.tag ? { tag: push.tag } : {}),
            },
          },
        },
      }),
    });
    if (res.ok) {
      sent++;
      continue;
    }
    const text = await res.text().catch(() => "");
    errors.push(`${res.status} ${text.slice(0, 200)}`);
    if (res.status === 404 || text.includes("UNREGISTERED") || text.includes("registration token is not a valid")) {
      dead.push(token);
    }
  }
  return { sent, failed: tokens.length - sent, dead, errors };
}

const preview = (type: string, body: string | null) => {
  const caption = (body ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
  if (type === "image") return caption ? `Photo: ${caption}` : "Photo";
  if (type === "video") return caption ? `Video: ${caption}` : "Video";
  if (type === "audio") return "Voice message";
  if (type === "file") return caption ? `File: ${caption}` : "File";
  if (type === "location") return "Location";
  if (type === "contact") return "Contact";
  return caption || "New message";
};

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: secretRow } = await admin.from("internal_secrets").select("value").eq("key", "push_token").maybeSingle();
  if (!secretRow?.value || req.headers.get("x-push-token") !== secretRow.value) {
    return new Response("Forbidden", { status: 403 });
  }

  const {
    kind,
    id,
    test_token,
    conversation_id: body_conversation,
    user_id: body_user,
  } = (await req.json().catch(() => ({}))) as {
    kind?: string;
    id?: string;
    test_token?: string;
    conversation_id?: string;
    user_id?: string;
  };

  let users: string[] = [];
  let push: Push | null = null;
  let apps: string[] | null = null; // which app(s) should get it (null = any)

  if (kind === "test" && test_token) {
    const result = await sendAll([test_token], { title: "CampusOS", body: "Push test", data: {} }).catch((e) => ({
      error: e instanceof Error ? e.message : String(e),
    }));
    return Response.json(result);
  }

  if (kind === "notification" && id) {
    const { data: n } = await admin
      .from("notifications")
      .select("user_id, title, body, link, category, image_url, group_key, app_audience, priority, data")
      .eq("id", id)
      .maybeSingle();
    if (!n) return Response.json({ skipped: "not_found" });
    users = [n.user_id];
    const extra: Record<string, string> = {};
    for (const [k, v] of Object.entries((n.data ?? {}) as Record<string, unknown>)) extra[k] = typeof v === "string" ? v : JSON.stringify(v);
    const forBusiness = n.app_audience === "business";
    if (forBusiness) apps = [BUSINESS_APP];
    else if (n.app_audience === "student") apps = [STUDENT_APP];
    push = {
      title: n.title || "CampusOS",
      body: n.body || "",
      data: {
        ...extra,
        link: n.link || "/notifications",
        notification_id: id,
        category: n.category || "general",
        priority: n.priority || "normal",
        app_audience: n.app_audience || "student",
      },
      tag: n.group_key || undefined,
      image: n.image_url || undefined,
      // The Business app creates its own channels, so it can always use the loud one.
      channel: forBusiness ? (n.priority === "alert" ? "campusos_alert" : "campusos_business") : studentChannel(n.category === "sos" && n.priority !== "alert" ? "general" : n.category).id,
      sound: forBusiness ? "default" : studentChannel(n.category === "sos" && n.priority !== "alert" ? "general" : n.category).sound,
    };
  } else if (kind === "message" && id) {
    const { data: m } = await admin
      .from("messages_readable")
      .select("conversation_id, sender_id, body, message_type, created_at")
      .eq("id", id)
      .maybeSingle();
    if (!m?.sender_id) return Response.json({ skipped: "not_found" });
    const [{ data: conv }, { data: parts }, { data: sender }] = await Promise.all([
      admin.from("conversations").select("kind, subject, business_id").eq("id", m.conversation_id).maybeSingle(),
      admin.from("conversation_participants").select("user_id, muted").eq("conversation_id", m.conversation_id),
      admin.from("profiles").select("preferred_name, first_name, full_name").eq("id", m.sender_id).maybeSingle(),
    ]);
    if (!conv) return Response.json({ skipped: "no_conversation" });
    users = (parts ?? []).filter((p) => p.user_id !== m.sender_id && !p.muted).map((p) => p.user_id);
    // Respect each person's own "push notifications" preference (the trigger only checks that
    // at least one participant wants them).
    if (users.length) {
      const { data: off } = await admin.from("notification_preferences").select("user_id").in("user_id", users).eq("channel_push", false);
      if (off?.length) {
        const muted = new Set(off.map((r: { user_id: string }) => r.user_id));
        users = users.filter((u) => !muted.has(u));
      }
    }

    let name =
      sender?.preferred_name?.trim() || sender?.first_name?.trim() || sender?.full_name?.trim()?.split(" ")[0] || "New message";
    if (conv.business_id) {
      const { data: biz } = await admin
        .from("business_profiles")
        .select("display_name, owner_user_id")
        .eq("id", conv.business_id)
        .maybeSingle();
      if (biz && biz.owner_user_id === m.sender_id) name = biz.display_name || name;
    }
    const text = preview(m.message_type, m.body);
    const group = ["group", "class", "room"].includes(conv.kind) && conv.subject;
    const chatChannel = studentChannel(group ? "rooms" : "chat");
    const link = `/inbox/${m.conversation_id}`;
    push = {
      title: group ? String(conv.subject) : name,
      body: group ? `${name}: ${text}` : text,
      data: { link, conversation_id: m.conversation_id, category: "chat" },
      tag: m.conversation_id,
      channel: chatChannel.id,
      sound: chatChannel.sound,
      // Same facts in data-only form for phones whose app builds the stacked WhatsApp-style
      // notification (student-app/src/lib/chat-push.ts). Never use the keys title/message/body/
      // sound/tag/categoryId/color/badge here: expo-notifications would show those by itself.
      rich: {
        rich: "1",
        link,
        conversation_id: m.conversation_id,
        category: "chat",
        c_conv: m.conversation_id,
        c_mid: String(id),
        c_title: group ? String(conv.subject) : name,
        c_sender: name,
        c_text: text,
        c_group: group ? "1" : "0",
        c_channel: chatChannel.id,
        c_ts: String(Date.parse(m.created_at as string) || Date.now()),
      },
    };
  } else if (kind === "read" && body_conversation && body_user) {
    // The user read a chat on one device: clear its tray notification on their other rich phones.
    const { data: on } = await admin.rpc("setting_bool", { p_key: "push_chat_rich", p_default: true });
    if (on !== true) return Response.json({ skipped: "rich_off" });
    const { data: rows } = await admin
      .from("device_push_tokens")
      .select("token")
      .eq("user_id", body_user)
      .eq("app_id", STUDENT_APP)
      .eq("rich_chat", true);
    const toks = (rows ?? []).map((r: { token: string }) => r.token);
    if (!toks.length) return Response.json({ skipped: "no_tokens" });
    try {
      const result = await sendAll(toks, { title: "", body: "", data: {}, rich: { rich: "1", c_clear: body_conversation } }, "data");
      if (result.dead.length) await admin.from("device_push_tokens").delete().in("token", result.dead);
      if (result.errors.length) console.error("push_errors", result.errors.slice(0, 3).join(" | "));
      return Response.json({ cleared: result.sent, failed: result.failed });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error("push_failed", message);
      return Response.json({ error: message }, { status: 500 });
    }
  }

  if (!push || !users.length) return Response.json({ skipped: "nothing_to_send" });

  let { data: tokens } = await admin.rpc("push_tokens_for", { p_users: users, p_apps: apps });
  // Nobody has the right app yet (for example no Business app installed): use any phone they have.
  if (apps && !((tokens as string[] | null) ?? []).length) {
    ({ data: tokens } = await admin.rpc("push_tokens_for", { p_users: users, p_apps: null }));
  }
  // SOS ignores the study lock: an emergency must always get through.
  if (push.channel === CHANNELS.sos.id) {
    const { data: rows } = await admin.from("device_push_tokens").select("token").in("user_id", users);
    tokens = (rows ?? []).map((r: { token: string }) => r.token);
  }
  const list = (tokens as string[] | null) ?? [];
  if (!list.length) return Response.json({ skipped: "no_tokens" });

  try {
    // Chat messages: phones that declared rich_chat get the data-only WhatsApp-style payload,
    // unless the push_chat_rich switch is off (then everyone gets the classic notification).
    let richList: string[] = [];
    let classicList = list;
    if (push.rich) {
      const { data: on } = await admin.rpc("setting_bool", { p_key: "push_chat_rich", p_default: true });
      if (on === true) {
        const { data: rows, error: richErr } = await admin
          .from("device_push_tokens")
          .select("token")
          .in("token", list)
          .eq("rich_chat", true)
          .eq("platform", "android")
          .eq("app_id", STUDENT_APP);
        if (!richErr) {
          const richSet = new Set((rows ?? []).map((r: { token: string }) => r.token));
          richList = list.filter((t) => richSet.has(t));
          classicList = list.filter((t) => !richSet.has(t));
        }
      }
    }
    const results = [];
    if (classicList.length) results.push(await sendAll(classicList, push));
    if (richList.length) results.push(await sendAll(richList, push, "data"));
    const dead = results.flatMap((r) => r.dead);
    const errors = results.flatMap((r) => r.errors);
    if (dead.length) await admin.from("device_push_tokens").delete().in("token", dead);
    if (errors.length) console.error("push_errors", errors.slice(0, 3).join(" | "));
    return Response.json({
      sent: results.reduce((n, r) => n + r.sent, 0),
      failed: results.reduce((n, r) => n + r.failed, 0),
      ...(push.rich ? { rich: richList.length, classic: classicList.length } : {}),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("push_failed", message);
    return Response.json({ error: message }, { status: 500 });
  }
});
