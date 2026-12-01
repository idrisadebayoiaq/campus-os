// CampusOS AI: study notes, room files, catch-me-up, class recaps, debate summaries, quiz drafts.
//
// Secrets (Supabase > Edge Functions > Secrets), same ones the AI tutor uses. The first one set is tried first:
//   GROQ_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY
// Photos of notes (OCR) need GEMINI_API_KEY or OPENAI_API_KEY.
//
// POST { action, ... } with the signed-in user's JWT. Actions:
//   extract       { note_id }                       read text out of an uploaded PDF or photo
//   generate      { note_id, kind, count? }         summary | flashcards | questions | revise | quiz_draft
//   ask           { note_id, question, history? }   chat about one note ("Revise with me")
//   ask_file      { room_file_id, question }        ask about a room file (members only)
//   catch_up      { conversation_id }               what happened while the student was away
//   recap         { session_id }                    recap of a live class they missed (room members)
//   debate_summary{ debate_id }                     room owner only, saves the summary on the debate
//   quiz_from_text{ text, count? }                  tutors only: draft quiz questions (portal)

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const secret = (name: string) => Deno.env.get(name)?.trim().replace(/^["']|["']$/g, "") || "";

type Turn = { role: "user" | "assistant"; content: string };
type Opts = { json?: boolean; maxTokens?: number; temperature?: number };

class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Models (first working provider wins)
// ---------------------------------------------------------------------------
async function ask(system: string, turns: Turn[], opts: Opts = {}): Promise<string> {
  const attempts: { name: string; run: () => Promise<string> }[] = [];
  if (secret("GROQ_API_KEY")) attempts.push({ name: "groq", run: () => viaOpenAICompatible("https://api.groq.com/openai/v1", secret("GROQ_API_KEY"), Deno.env.get("GROQ_STUDY_MODEL") || "llama-3.3-70b-versatile", system, turns, opts) });
  if (secret("GEMINI_API_KEY")) attempts.push({ name: "gemini", run: () => viaGemini(system, turns, opts) });
  if (secret("OPENAI_API_KEY")) attempts.push({ name: "openai", run: () => viaOpenAICompatible((Deno.env.get("AI_BASE_URL") || "https://api.openai.com/v1").replace(/\/$/, ""), secret("OPENAI_API_KEY"), Deno.env.get("OPENAI_STUDY_MODEL") || "gpt-4o-mini", system, turns, opts) });
  if (secret("OPENROUTER_API_KEY")) attempts.push({ name: "openrouter", run: () => viaOpenAICompatible("https://openrouter.ai/api/v1", secret("OPENROUTER_API_KEY"), Deno.env.get("TUTOR_MODEL") || "deepseek/deepseek-v4.1-flash", system, turns, opts) });
  if (!attempts.length) throw new UserError("The AI is not set up yet.", 503);
  let last = "model_error";
  for (const a of attempts) {
    try {
      return await a.run();
    } catch (e) {
      last = e instanceof Error ? e.message : "model_error";
      console.error(`campus_ai_provider_failed ${a.name} ${last}`);
    }
  }
  throw new UserError(`The AI is busy right now. Try again in a minute. (${last})`, 503);
}

async function viaOpenAICompatible(base: string, key: string, model: string, system: string, turns: Turn[], opts: Opts) {
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: opts.temperature ?? 0.4,
      max_tokens: opts.maxTokens ?? 3000,
      messages: [{ role: "system", content: system }, ...turns],
      ...(opts.json ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (!res.ok) {
    console.error(`provider_${res.status}`, (await res.text().catch(() => "")).slice(0, 200));
    throw new Error(`model_${res.status}`);
  }
  const data = await res.json();
  const text: string | undefined = data?.choices?.[0]?.message?.content;
  if (!text?.trim()) throw new Error("empty");
  return text.trim();
}

async function viaGemini(system: string, turns: Turn[], opts: Opts) {
  const model = Deno.env.get("GEMINI_STUDY_MODEL") || "gemini-3.5-flash";
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": secret("GEMINI_API_KEY") },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: turns.map((t) => ({ role: t.role === "user" ? "user" : "model", parts: [{ text: t.content }] })),
      generationConfig: {
        temperature: opts.temperature ?? 0.4,
        maxOutputTokens: opts.maxTokens ?? 3000,
        ...(opts.json ? { responseMimeType: "application/json" } : {}),
      },
    }),
  });
  if (!res.ok) {
    console.error(`gemini_${res.status}`, (await res.text().catch(() => "")).slice(0, 200));
    throw new Error(`model_${res.status}`);
  }
  const data = await res.json();
  const text: string | undefined = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
  if (!text?.trim()) throw new Error("empty");
  return text.trim();
}

// deno-lint-ignore no-explicit-any
function parseJson(text: string): any {
  const clean = text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(clean);
  } catch {
    const start = clean.indexOf("{");
    const end = clean.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(clean.slice(start, end + 1));
      } catch {
        /* fall through */
      }
    }
  }
  throw new UserError("The AI gave a messy answer. Please try again.", 502);
}

// ---------------------------------------------------------------------------
// Reading files
// ---------------------------------------------------------------------------
const MAX_CHARS = 60000;
const fileCache = new Map<string, string>();

function toBase64(bytes: Uint8Array) {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

async function ocrImage(bytes: Uint8Array, mime: string): Promise<string> {
  const prompt = "Copy all the text and formulas from this photo of study notes exactly. If there are diagrams, describe them in one line. Reply with the text only.";
  if (secret("GEMINI_API_KEY")) {
    const model = Deno.env.get("GEMINI_STUDY_MODEL") || "gemini-3.5-flash";
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": secret("GEMINI_API_KEY") },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: toBase64(bytes) } }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 4000 },
      }),
    });
    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
      if (text?.trim()) return text.trim();
    } else console.error(`ocr_gemini_${res.status}`);
  }
  if (secret("OPENAI_API_KEY")) {
    const base = (Deno.env.get("AI_BASE_URL") || "https://api.openai.com/v1").replace(/\/$/, "");
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret("OPENAI_API_KEY")}` },
      body: JSON.stringify({
        model: Deno.env.get("OPENAI_STUDY_MODEL") || "gpt-4o-mini",
        max_tokens: 4000,
        messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: `data:${mime};base64,${toBase64(bytes)}` } }] }],
      }),
    });
    if (res.ok) {
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      if (text?.trim()) return text.trim();
    } else console.error(`ocr_openai_${res.status}`);
  }
  throw new UserError("Reading photos is not available right now. Paste the text instead.", 503);
}

async function readBytes(bytes: Uint8Array, mime: string, name: string): Promise<string> {
  const lower = name.toLowerCase();
  if (mime.includes("pdf") || lower.endsWith(".pdf")) {
    const { extractText, getDocumentProxy } = await import("npm:unpdf");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    const out = (Array.isArray(text) ? text.join("\n") : text).trim();
    if (out.length < 40) throw new UserError("This PDF has no readable text (it may be a scan). Upload photos of the pages instead.");
    return out.slice(0, MAX_CHARS);
  }
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|heic)$/.test(lower)) {
    return (await ocrImage(bytes, mime.startsWith("image/") ? mime : "image/jpeg")).slice(0, MAX_CHARS);
  }
  if (mime.startsWith("text/") || /\.(txt|md|csv)$/.test(lower)) {
    return new TextDecoder().decode(bytes).slice(0, MAX_CHARS);
  }
  throw new UserError("I can read PDFs, photos and text files for now.");
}

type Admin = ReturnType<typeof createClient>;

async function readStored(admin: Admin, bucket: string, path: string, mime: string, name: string) {
  const key = `${bucket}/${path}`;
  const cached = fileCache.get(key);
  if (cached) return cached;
  const { data, error } = await admin.storage.from(bucket).download(path);
  if (error || !data) throw new UserError("That file could not be opened.", 404);
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.length > 20 * 1024 * 1024) throw new UserError("That file is too big for the AI (20 MB limit).");
  const text = await readBytes(bytes, mime, name);
  if (fileCache.size > 30) fileCache.clear();
  fileCache.set(key, text);
  return text;
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------
const BASE_RULES =
  "You are CampusOS AI, a study helper for Nigerian students. Use only the material you are given; if something is not in it, say so. Be accurate and concise. Never invent facts, page numbers or quotes.";

const clamp = (n: unknown, lo: number, hi: number, d: number) => Math.min(Math.max(Number(n) || d, lo), hi);

const KINDS: Record<string, (count: number) => { system: string; user: string }> = {
  summary: () => ({
    system: `${BASE_RULES} Summarise the notes for fast revision. Reply as JSON: {"title": string, "bullets": string[] (6-12 short bullets, most important first), "key_terms": [{"term": string, "meaning": string}] (up to 10)}.`,
    user: "Summarise these notes.",
  }),
  flashcards: (n) => ({
    system: `${BASE_RULES} Make ${n} flashcards from the notes. Each card tests one idea. Reply as JSON: {"cards": [{"front": string, "back": string}]}.`,
    user: "Make flashcards.",
  }),
  questions: (n) => ({
    system: `${BASE_RULES} Write ${n} practice questions (exam style, multiple choice with 4 options) from the notes. Mix easy and hard. Reply as JSON: {"questions": [{"q": string, "options": string[4], "answer_index": number (0-3), "explanation": string}]}.`,
    user: "Write practice questions.",
  }),
  revise: (n) => ({
    system: `${BASE_RULES} Plan a short revision session as ${n} steps. Each step teaches one idea in 2-4 simple sentences, then checks understanding with one multiple-choice question. Reply as JSON: {"steps": [{"heading": string, "explain": string, "check": {"q": string, "options": string[4], "answer_index": number, "explanation": string}}]}.`,
    user: "Revise this with me.",
  }),
  quiz_draft: (n) => ({
    system: `${BASE_RULES} Draft ${n} quiz questions for a tutor from the notes. Use multiple choice (kind "mcq", exactly one right answer) and a few true/false (kind "truefalse", options [{"id":"t","text":"True"},{"id":"f","text":"False"}]). Reply as JSON: {"questions": [{"kind": "mcq"|"truefalse", "body": string, "options": [{"id": "a"|"b"|"c"|"d"|"t"|"f", "text": string}], "answer": [string] (the right option id), "points": 1, "explanation": string}]}.`,
    user: "Draft the quiz.",
  }),
};

function tidy(kind: string, out: any) {
  if (kind === "flashcards" && !Array.isArray(out?.cards)) throw new UserError("The AI gave a messy answer. Please try again.", 502);
  if ((kind === "questions" || kind === "quiz_draft") && !Array.isArray(out?.questions)) throw new UserError("The AI gave a messy answer. Please try again.", 502);
  if (kind === "revise" && !Array.isArray(out?.steps)) throw new UserError("The AI gave a messy answer. Please try again.", 502);
  if (kind === "summary" && !Array.isArray(out?.bullets)) throw new UserError("The AI gave a messy answer. Please try again.", 502);
  return out;
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user) return json({ error: "Sign in to use CampusOS AI." }, 401);

  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Bad request" }, 400);
  }
  const action = String(body.action ?? "");
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  try {
    if (!(await admin.rpc("setting_bool", { p_key: "ai_enabled", p_default: true })).data) {
      return json({ error: "CampusOS AI is paused right now." }, 503);
    }
    const cost = action === "extract" ? 1 : action === "generate" || action === "quiz_from_text" ? 2 : 1;
    const { data: allowed } = await admin.rpc("ai_consume", { p_user: user.id, p_feature: action || "misc", p_cost: cost });
    if (allowed === false) return json({ error: "You have used today's AI allowance. It resets at midnight." }, 429);

    // ---- notes ----
    const loadNote = async (id: string) => {
      const { data: note } = await admin.from("study_notes").select("*").eq("id", id).eq("user_id", user.id).maybeSingle();
      if (!note) throw new UserError("Note not found", 404);
      return note;
    };
    const noteText = async (note: any) => {
      if (note.text_content?.trim()) return String(note.text_content).slice(0, MAX_CHARS);
      if (note.source_path && note.source_bucket) {
        const text = await readStored(admin, note.source_bucket, note.source_path, note.mime ?? "", note.source_path);
        await admin.from("study_notes").update({ text_content: text, extracted: true, char_count: text.length, updated_at: new Date().toISOString() }).eq("id", note.id);
        return text;
      }
      throw new UserError("This note has no text yet.");
    };

    if (action === "extract") {
      const note = await loadNote(String(body.note_id ?? ""));
      const text = await noteText(note);
      return json({ ok: true, chars: text.length });
    }

    if (action === "generate") {
      const kind = String(body.kind ?? "");
      if (!KINDS[kind]) return json({ error: "Unknown study tool" }, 400);
      const note = await loadNote(String(body.note_id ?? ""));
      const text = await noteText(note);
      const count = clamp(body.count, 3, 25, kind === "revise" ? 6 : kind === "flashcards" ? 12 : 8);
      const p = KINDS[kind](count);
      const raw = await ask(p.system, [{ role: "user", content: `NOTES:\n${text}\n\n${p.user}` }], { json: true, maxTokens: 4000 });
      const content = tidy(kind, parseJson(raw));
      const { data: saved } = await admin
        .from("study_note_outputs")
        .insert({ note_id: note.id, user_id: user.id, kind, content })
        .select("id, kind, content, created_at")
        .single();
      return json({ output: saved });
    }

    if (action === "ask") {
      const note = await loadNote(String(body.note_id ?? ""));
      const text = await noteText(note);
      const question = String(body.question ?? "").trim().slice(0, 1000);
      if (!question) return json({ error: "Ask a question" }, 400);
      const history: Turn[] = (Array.isArray(body.history) ? body.history : [])
        .slice(-8)
        .map((h: any) => ({ role: h.role === "assistant" ? "assistant" : "user", content: String(h.content ?? "").slice(0, 1500) }));
      const answer = await ask(
        `${BASE_RULES} Answer the student's question from their notes. Explain simply, give a short example when it helps, and tell them if the notes do not cover it.\n\nNOTES:\n${text}`,
        [...history, { role: "user", content: question }],
        { maxTokens: 1500 },
      );
      return json({ answer });
    }

    // ---- room files ----
    if (action === "ask_file") {
      const { data: file } = await admin.from("room_files").select("id, room_id, name, path, mime").eq("id", String(body.room_file_id ?? "")).maybeSingle();
      if (!file) return json({ error: "File not found" }, 404);
      const [{ data: member }, { data: manager }] = await Promise.all([
        admin.rpc("is_room_member", { p_room: file.room_id, p_user: user.id }),
        userClient.rpc("can_manage_room", { p_room: file.room_id }),
      ]);
      if (!member && !manager) return json({ error: "Join this room to ask about its files." }, 403);
      const question = String(body.question ?? "").trim().slice(0, 1000);
      if (!question) return json({ error: "Ask a question" }, 400);
      const text = await readStored(admin, "room-files", file.path, file.mime ?? "", file.name);
      const answer = await ask(
        `${BASE_RULES} Answer using this file only (${file.name}). Keep it short.\n\nFILE:\n${text}`,
        [{ role: "user", content: question }],
        { maxTokens: 1500 },
      );
      return json({ answer });
    }

    // ---- chats ----
    const readMessages = async (conversationId: string, since: string | null, until: string | null, limit: number) => {
      let q = admin
        .from("messages_readable")
        .select("sender_id, body, message_type, created_at")
        .eq("conversation_id", conversationId)
        .is("deleted_at", null)
        .in("message_type", ["text", "image", "file", "audio", "video"])
        .order("created_at", { ascending: false })
        .limit(limit);
      if (since) q = q.gt("created_at", since);
      if (until) q = q.lt("created_at", until);
      const { data } = await q;
      const rows = (data ?? []).reverse();
      const ids = [...new Set(rows.map((r) => r.sender_id).filter(Boolean))] as string[];
      const { data: profs } = ids.length ? await admin.from("profiles").select("id, preferred_name, first_name, full_name").in("id", ids) : { data: [] };
      const names = new Map((profs ?? []).map((p: any) => [p.id, p.preferred_name || p.first_name || (p.full_name ?? "").split(" ")[0] || "Someone"]));
      const lines = rows.map((r: any) => {
        const who = r.sender_id === user.id ? "You" : names.get(r.sender_id) || "Someone";
        const what = r.message_type === "text" ? r.body : `[${r.message_type}] ${r.body ?? ""}`;
        return `${who}: ${String(what ?? "").replace(/\s+/g, " ").slice(0, 400)}`;
      });
      return lines;
    };

    if (action === "catch_up") {
      const cid = String(body.conversation_id ?? "");
      const { data: part } = await admin.from("conversation_participants").select("last_read_at, cleared_at").eq("conversation_id", cid).eq("user_id", user.id).maybeSingle();
      if (!part) return json({ error: "Chat not found" }, 404);
      const since = [part.last_read_at, part.cleared_at].filter(Boolean).sort().pop() ?? null;
      const lines = await readMessages(cid, since, null, 150);
      if (lines.length < 3) return json({ summary: "There is not much to catch up on.", points: [], for_you: [], count: lines.length });
      const raw = await ask(
        `${BASE_RULES} Summarise a busy chat for someone who was away. Keep names. Reply as JSON: {"summary": string (2-3 sentences), "points": string[] (up to 6 key points), "for_you": string[] (questions or tasks aimed at "You", empty if none)}.`,
        [{ role: "user", content: lines.join("\n") }],
        { json: true, maxTokens: 1500 },
      );
      const out = parseJson(raw);
      return json({ ...out, count: lines.length });
    }

    if (action === "recap") {
      const { data: s } = await admin.from("room_sessions").select("id, room_id, title, scheduled_at, ends_at, started_at, ended_at, notes").eq("id", String(body.session_id ?? "")).maybeSingle();
      if (!s) return json({ error: "Class not found" }, 404);
      const [{ data: member }, { data: manager }] = await Promise.all([
        admin.rpc("is_room_member", { p_room: s.room_id, p_user: user.id }),
        userClient.rpc("can_manage_room", { p_room: s.room_id }),
      ]);
      if (!member && !manager) return json({ error: "Join this room to read its recap." }, 403);
      const { data: room } = await admin.from("rooms").select("title, conversation_id").eq("id", s.room_id).maybeSingle();
      if (!room?.conversation_id) return json({ error: "This room has no chat to recap." }, 404);
      const from = new Date(new Date(s.started_at ?? s.scheduled_at).getTime() - 10 * 60_000).toISOString();
      const to = new Date(new Date(s.ended_at ?? s.ends_at).getTime() + 60 * 60_000).toISOString();
      const lines = await readMessages(room.conversation_id, from, to, 200);
      if (lines.length < 3 && !s.notes) return json({ recap: "No notes or chat were shared during this class.", points: [], homework: [] });
      const raw = await ask(
        `${BASE_RULES} Write a recap of a live class for a student who missed it, from the class chat and the tutor's notes. Reply as JSON: {"recap": string (3-5 sentences), "points": string[] (key points), "homework": string[] (tasks or deadlines mentioned, empty if none)}.`,
        [{ role: "user", content: `Class: ${s.title} (${room.title})\nTutor notes: ${s.notes ?? "none"}\n\nChat during class:\n${lines.join("\n") || "none"}` }],
        { json: true, maxTokens: 1500 },
      );
      return json(parseJson(raw));
    }

    if (action === "debate_summary") {
      const { data: d } = await admin.from("room_debates").select("*").eq("id", String(body.debate_id ?? "")).maybeSingle();
      if (!d) return json({ error: "Debate not found" }, 404);
      const { data: manager } = await userClient.rpc("can_manage_room", { p_room: d.room_id });
      if (!manager) return json({ error: "Only the room owner can do this." }, 403);
      const { data: room } = await admin.from("rooms").select("conversation_id").eq("id", d.room_id).maybeSingle();
      const [{ data: turns }, { data: speakers }] = await Promise.all([
        admin.from("room_debate_turns").select("seq, user_id, side, status").eq("debate_id", d.id).order("seq"),
        admin.from("room_debate_speakers").select("user_id, side").eq("debate_id", d.id),
      ]);
      const ids = [...new Set((speakers ?? []).map((x: any) => x.user_id))];
      const { data: profs } = ids.length ? await admin.from("profiles").select("id, preferred_name, first_name, full_name").in("id", ids) : { data: [] };
      const names = new Map((profs ?? []).map((p: any) => [p.id, p.preferred_name || p.first_name || p.full_name || "Speaker"]));
      let chat: string[] = [];
      if (room?.conversation_id && d.started_at) chat = await readMessages(room.conversation_id, d.started_at, d.voting_ends_at ?? null, 120);
      const text = await ask(
        `${BASE_RULES} Write a fair, neutral 4-6 sentence summary of a classroom debate for the tutor to post. Mention the motion, how each side argued only if the chat shows it, and the vote result. Do not invent arguments.`,
        [{
          role: "user",
          content: `Motion: ${d.motion}\nSpeakers: ${(speakers ?? []).map((x: any) => `${names.get(x.user_id)} (${x.side})`).join(", ")}\nTurns held: ${(turns ?? []).filter((t: any) => t.status === "done").length}\nVotes: for ${d.votes_for}, against ${d.votes_against}\nWinner: ${d.winner ?? "not decided"}\n\nRoom chat during the debate:\n${chat.join("\n") || "none"}`,
        }],
        { maxTokens: 700 },
      );
      await admin.from("room_debates").update({ summary: text }).eq("id", d.id);
      return json({ summary: text });
    }

    if (action === "quiz_from_text") {
      const [{ data: biz }, { data: roles }] = await Promise.all([
        admin.from("business_profiles").select("id").eq("owner_user_id", user.id).limit(1),
        admin.from("business_members").select("business_id").eq("user_id", user.id).limit(1),
      ]);
      if (!biz?.length && !roles?.length) return json({ error: "Only tutors can draft quizzes." }, 403);
      const text = String(body.text ?? "").trim().slice(0, MAX_CHARS);
      if (text.length < 80) return json({ error: "Paste at least a paragraph of notes." }, 400);
      const p = KINDS.quiz_draft(clamp(body.count, 3, 25, 8));
      const raw = await ask(p.system, [{ role: "user", content: `NOTES:\n${text}\n\n${p.user}` }], { json: true, maxTokens: 4000 });
      return json(tidy("quiz_draft", parseJson(raw)));
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, e.status);
    console.error("campus_ai_failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
