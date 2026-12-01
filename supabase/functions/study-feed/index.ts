// Study feed: short AI tips, topics and questions for each department (or exam subject).
//
// action "generate" (daily at 06:30 Lagos, pg_cron through pg_net; later catch-up runs only fill
//   scopes the first run missed): header x-feed-token must match internal_secrets.study_feed_token.
//   Writes one tip, one topic and one Q&A per scope that has students, then one push per student
//   (study_feed_daily_push -> notifications -> push-dispatch, channel "study").
//   Body options: wait (answer after the run), force (ignore the 18-hour guard), notify (ignore quiet
//   hours), dry (write cards, send no push), only (list of scope keys to run).
// action "detail" { id } (signed-in student): writes the full "Learn more" guide once and stores it.
// action "cbt_topup" { subject, exam } (signed-in student): adds AI-written CBT questions to
//   prep_cbt_questions when a subject's bank is small; at most one batch per subject every 2 hours.
//
// AI keys: same lookup as study-tutor (GROQ_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY;
// Groq and Gemini keys may live in public.internal_secrets).

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

type Admin = ReturnType<typeof createClient>;
type Kind = "tip" | "topic" | "question";
type Answer = { text: string; model: string; promptTokens: number; completionTokens: number };
type Ask = { system: string; prompt: string; maxTokens: number; json?: boolean; temperature?: number };
type Scope = { scope_key: string; label: string; exam: boolean; users: string[]; exams?: string[] };

const KINDS: Kind[] = ["tip", "topic", "question"];
const MAX_SCOPES = 40;
const RUN_BUDGET_MS = 110_000;
const DAY_GUARD_MS = 18 * 3600_000;

const stored: Record<string, string> = {};
let storedAt = 0;
const STORED_KEYS: Record<string, string> = { GEMINI_API_KEY: "gemini_api_key", GROQ_API_KEY: "groq_api_key" };

const clean = (v?: string | null) => v?.trim().replace(/^["']|["']$/g, "") || "";
const secret = (name: string) => clean(Deno.env.get(name)) || stored[name] || "";

async function loadStoredKeys(admin: Admin) {
  if (Date.now() - storedAt < 5 * 60_000) return;
  const missing = Object.keys(STORED_KEYS).filter((k) => !clean(Deno.env.get(k)));
  storedAt = Date.now();
  if (!missing.length) return;
  const { data } = await admin
    .from("internal_secrets")
    .select("key, value")
    .in("key", missing.map((k) => STORED_KEYS[k]));
  for (const row of (data ?? []) as { key: string; value: string }[]) {
    const name = missing.find((k) => STORED_KEYS[k] === row.key);
    if (name) stored[name] = clean(row.value);
  }
}

async function askModel(ask: Ask, budgetMs: number): Promise<Answer> {
  const attempts: { name: string; run: (s: AbortSignal) => Promise<Answer> }[] = [];
  if (secret("GROQ_API_KEY")) attempts.push({ name: "groq", run: (s) => askGroq(ask, s) });
  if (secret("GEMINI_API_KEY")) attempts.push({ name: "gemini", run: (s) => askGemini(ask, s) });
  if (secret("OPENAI_API_KEY")) attempts.push({ name: "openai", run: (s) => askOpenAI(ask, s) });
  if (secret("OPENROUTER_API_KEY")) attempts.push({ name: "openrouter", run: (s) => askOpenRouter(ask, s) });
  if (!attempts.length) throw new Error("not_configured");

  const deadline = Date.now() + budgetMs;
  let lastError = "model_error";
  for (const a of attempts) {
    const left = deadline - Date.now();
    if (left < 3_000) {
      lastError = "timeout";
      break;
    }
    try {
      return await a.run(AbortSignal.timeout(Math.min(30_000, left)));
    } catch (e) {
      lastError = e instanceof Error ? (e.name === "TimeoutError" || e.name === "AbortError" ? "timeout" : e.message) : "model_error";
      console.error(`feed_provider_failed ${a.name} ${lastError}`);
    }
  }
  throw new Error(lastError);
}

async function askGroq(ask: Ask, signal: AbortSignal): Promise<Answer> {
  const key = secret("GROQ_API_KEY");
  const models = [Deno.env.get("GROQ_TUTOR_MODEL") || "openai/gpt-oss-20b", Deno.env.get("GROQ_TUTOR_FALLBACK") || "llama-3.1-8b-instant"];
  let last = "model_error";
  for (const model of models) {
    if (signal.aborted) break;
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: ask.temperature ?? 0.8,
        max_tokens: ask.maxTokens,
        ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}),
        ...(ask.json ? { response_format: { type: "json_object" } } : {}),
        messages: [
          { role: "system", content: ask.system },
          { role: "user", content: ask.prompt },
        ],
      }),
    });
    if (res.status === 401 || res.status === 403) throw new Error("provider_auth");
    if (!res.ok) {
      last = `model_${res.status}`;
      console.error(`groq_${res.status} ${model}`, (await res.text().catch(() => "")).slice(0, 200));
      continue;
    }
    const data = await res.json();
    const text: string | undefined = data?.choices?.[0]?.message?.content;
    if (!text?.trim()) {
      last = "empty";
      continue;
    }
    return {
      text: text.trim(),
      model: (data?.model as string) || model,
      promptTokens: Number(data?.usage?.prompt_tokens ?? 0),
      completionTokens: Number(data?.usage?.completion_tokens ?? 0),
    };
  }
  throw new Error(last);
}

async function askGemini(ask: Ask, signal: AbortSignal): Promise<Answer> {
  const key = secret("GEMINI_API_KEY");
  const models = [Deno.env.get("GEMINI_TUTOR_MODEL") || "gemini-3.5-flash", Deno.env.get("GEMINI_TUTOR_FALLBACK") || "gemini-3.5-flash-lite"];
  let last = "model_error";
  for (const model of models) {
    if (signal.aborted) break;
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: ask.system }] },
        contents: [{ role: "user", parts: [{ text: ask.prompt }] }],
        // Thinking tokens count against the limit, so leave room for them.
        generationConfig: {
          temperature: ask.temperature ?? 0.8,
          maxOutputTokens: ask.maxTokens * 2,
          ...(ask.json ? { responseMimeType: "application/json" } : {}),
        },
      }),
    });
    if (res.status === 401 || res.status === 403) throw new Error("provider_auth");
    if (!res.ok) {
      last = `model_${res.status}`;
      console.error(`gemini_${res.status} ${model}`, (await res.text().catch(() => "")).slice(0, 300));
      continue;
    }
    const data = await res.json();
    const text: string | undefined = data?.candidates?.[0]?.content?.parts
      ?.filter((p: { thought?: boolean }) => !p.thought)
      .map((p: { text?: string }) => p.text ?? "")
      .join("");
    if (!text?.trim()) {
      last = "empty";
      continue;
    }
    return {
      text: text.trim(),
      model,
      promptTokens: Number(data?.usageMetadata?.promptTokenCount ?? 0),
      completionTokens: Number(data?.usageMetadata?.candidatesTokenCount ?? 0),
    };
  }
  throw new Error(last);
}

async function askOpenAI(ask: Ask, signal: AbortSignal): Promise<Answer> {
  const base = (Deno.env.get("AI_BASE_URL") || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = Deno.env.get("OPENAI_TUTOR_MODEL") || "gpt-4o-mini";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret("OPENAI_API_KEY")}` },
    body: JSON.stringify({
      model,
      temperature: ask.temperature ?? 0.8,
      max_tokens: ask.maxTokens,
      ...(ask.json ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: ask.system },
        { role: "user", content: ask.prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(res.status === 401 || res.status === 402 || res.status === 403 ? "provider_auth" : `model_${res.status}`);
  const data = await res.json();
  const text: string | undefined = data?.choices?.[0]?.message?.content;
  if (!text?.trim()) throw new Error("empty");
  return {
    text: text.trim(),
    model: (data?.model as string) || model,
    promptTokens: Number(data?.usage?.prompt_tokens ?? 0),
    completionTokens: Number(data?.usage?.completion_tokens ?? 0),
  };
}

async function askOpenRouter(ask: Ask, signal: AbortSignal): Promise<Answer> {
  const model = Deno.env.get("TUTOR_MODEL") || "deepseek/deepseek-v4.1-flash";
  const fallback = Deno.env.get("TUTOR_FALLBACK_MODEL") || "qwen/qwen3.7-flash";
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${secret("OPENROUTER_API_KEY")}`,
      "HTTP-Referer": "https://campusos-stud.vercel.app",
      "X-Title": "CampusOS Study Feed",
    },
    body: JSON.stringify({
      model,
      models: [model, fallback],
      temperature: ask.temperature ?? 0.8,
      max_tokens: ask.maxTokens,
      reasoning: { effort: "low", exclude: true },
      provider: { sort: "price", allow_fallbacks: true },
      messages: [
        { role: "system", content: ask.system },
        { role: "user", content: ask.prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(res.status === 401 || res.status === 402 || res.status === 403 ? "provider_auth" : `model_${res.status}`);
  const data = await res.json();
  const text: string | undefined = data?.choices?.[0]?.message?.content;
  if (!text?.trim()) throw new Error("empty");
  return {
    text: text.trim(),
    model: (data?.model as string) || model,
    promptTokens: Number(data?.usage?.prompt_tokens ?? 0),
    completionTokens: Number(data?.usage?.completion_tokens ?? 0),
  };
}

const EXAM_NAMES: Record<string, string> = {
  jamb: "JAMB UTME",
  waec: "WAEC (WASSCE)",
  neco: "NECO",
  post_utme: "Post-UTME screening",
  other: "GCE or a similar exam",
};

function examList(exams?: string[]) {
  const names = (exams ?? []).map((e) => EXAM_NAMES[e] ?? e.toUpperCase()).filter(Boolean);
  if (!names.length) return "JAMB, WAEC or NECO";
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function audience(scope: { label: string; exam: boolean; key: string; exams?: string[] }) {
  if (scope.key.startsWith("examgoal:")) return `Nigerian students preparing for the ${scope.label} exam`;
  if (scope.exam) return `Nigerian secondary school leavers preparing for ${examList(scope.exams)} in ${scope.label}, following that exam's syllabus`;
  return `Nigerian university and polytechnic students in the ${scope.label} department`;
}

const KIND_BRIEF: Record<Kind, string> = {
  tip: "one practical, specific tip that helps them study, pass exams or build skills in this field (not generic advice like 'sleep well')",
  topic: "one important concept or topic from this field's syllabus that every student should understand, explained in a nutshell",
  question: "one exam-style question from this field that students should be able to answer, with its correct answer",
};

const cleanLine = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\s+/g, " ").replace(/^["'\s]+|["'\s]+$/g, "").slice(0, max).trim() : "";

function parseJson(text: string): Record<string, unknown> | null {
  const match = text.replace(/<think>[\s\S]*?<\/think>/gi, "").match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function cardFrom(raw: unknown) {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = cleanLine(r.title, 140);
  const summary = cleanLine(r.summary, 400);
  const answer = cleanLine(r.answer, 600);
  if (title.length < 3 || !summary) return null;
  return { title, summary, answer: answer || null };
}

/** The day's three cards from one reply: { tip, topic, question }. */
function parseCards(text: string) {
  const raw = parseJson(text);
  if (!raw) return null;
  const cards = KINDS.map((kind) => ({ kind, card: cardFrom(raw[kind]) })).filter((c) => c.card);
  return cards.length ? (cards as { kind: Kind; card: NonNullable<ReturnType<typeof cardFrom>> }[]) : null;
}

async function quietNow(admin: Admin) {
  const num = async (key: string, fallback: number) => {
    const { data } = await admin.rpc("setting_num", { p_key: key, p_default: fallback });
    return Number(data ?? fallback);
  };
  const [from, to] = await Promise.all([num("study_feed_quiet_from", 23), num("study_feed_quiet_to", 6)]);
  if (from === to) return false;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

async function generate(admin: Admin, opts: { force: boolean; notify: boolean; dry: boolean; only: string[] }) {
  const started = Date.now();
  const { data, error } = await admin.rpc("study_feed_scopes");
  if (error) throw error;
  const all = ((data ?? []) as Scope[]).filter((s) => !opts.only.length || opts.only.includes(s.scope_key));
  const bySize = (a: Scope, b: Scope) => b.users.length - a.users.length;
  const dept = all.filter((s) => !s.exam).sort(bySize);
  const exam = all.filter((s) => s.exam).sort(bySize);
  // Exam-subject scopes are small; alternate them with departments so the cap never crowds them out.
  const scopes: Scope[] = [];
  for (let i = 0; scopes.length < MAX_SCOPES && (i < dept.length || i < exam.length); i++) {
    if (i < dept.length) scopes.push(dept[i]);
    if (i < exam.length && scopes.length < MAX_SCOPES) scopes.push(exam[i]);
  }
  const quiet = opts.notify ? false : await quietNow(admin).catch(() => false);
  const results: { scope: string; cards?: number; skipped?: string; error?: string }[] = [];

  for (const scope of scopes) {
    if (Date.now() - started > RUN_BUDGET_MS) {
      results.push({ scope: scope.scope_key, skipped: "time" });
      continue;
    }
    try {
      const { data: recent } = await admin
        .from("study_feed_items")
        .select("title, created_at")
        .eq("scope_key", scope.scope_key)
        .order("created_at", { ascending: false })
        .limit(45);
      const last = (recent ?? [])[0] as { created_at: string } | undefined;
      if (!opts.force && last && Date.now() - new Date(last.created_at).getTime() < DAY_GUARD_MS) {
        results.push({ scope: scope.scope_key, skipped: "today" });
        continue;
      }
      const avoid = (recent ?? []).map((r) => `- ${r.title}`).join("\n");
      const out = await askModel(
        {
          system: "You write short study cards for CampusOS, a study app for Nigerian students. Be accurate; never invent facts or statistics. Reply with one JSON object only.",
          prompt: [
            `Audience: ${audience({ label: scope.label, exam: scope.exam, key: scope.scope_key, exams: scope.exams })}.`,
            `Write today's three cards: "tip" is ${KIND_BRIEF.tip}; "topic" is ${KIND_BRIEF.topic}; "question" is ${KIND_BRIEF.question}. Cover three different parts of the syllabus.`,
            avoid ? `Pick things different from these recent cards:\n${avoid}` : "",
            `JSON shape: {"tip": CARD, "topic": CARD, "question": CARD}. Each CARD has "title" (catchy, at most 70 characters; for the question, the question itself), "summary" (1 or 2 plain sentences, at most 200 characters; for the question, context or a hint, not the answer) and "answer" (for the question, the correct answer in 1 to 3 sentences; otherwise null). No markdown.`,
          ]
            .filter(Boolean)
            .join("\n"),
          maxTokens: 1400,
          json: true,
        },
        Math.max(5_000, Math.min(45_000, RUN_BUDGET_MS - (Date.now() - started))),
      );
      const cards = parseCards(out.text);
      if (!cards) {
        results.push({ scope: scope.scope_key, error: "bad_json" });
        continue;
      }
      // Topic first, Q&A last, so the question is the newest card of the day.
      const order: Kind[] = ["topic", "tip", "question"];
      cards.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
      const base = Date.now();
      const { error: insErr } = await admin.from("study_feed_items").insert(
        cards.map((c, i) => ({
          scope_key: scope.scope_key,
          scope_label: scope.label,
          kind: c.kind,
          title: c.card.title,
          summary: c.card.summary,
          answer: c.kind === "question" ? c.card.answer : null,
          model: out.model,
          created_at: new Date(base + i * 1000).toISOString(),
        })),
      );
      if (insErr) throw insErr;
      results.push({ scope: scope.scope_key, cards: cards.length });
    } catch (e) {
      const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
      console.error("feed_scope_failed", scope.scope_key, message);
      results.push({ scope: scope.scope_key, error: message });
    }
  }

  let notified = 0;
  if (!quiet && !opts.dry) {
    const { data: n, error: pushErr } = await admin.rpc("study_feed_daily_push", {
      p_since: new Date(started - DAY_GUARD_MS).toISOString(),
    });
    if (pushErr) console.error("study_feed_push_failed", pushErr.message);
    notified = Number(n ?? 0);
  }
  console.log("study_feed_run", JSON.stringify({ scopes: scopes.length, quiet, notified, ms: Date.now() - started }));
  return { scopes: scopes.length, quiet, notified, results };
}

const DETAIL_SHAPE: Record<Kind, string> = {
  tip: "## Why it matters (2 to 3 bullets), ## How to do it (3 to 6 numbered steps; each step starts with a short **bold action**, optionally followed by at most two short sub-points), ## Example (a short realistic example from this field, as a normal paragraph or a blockquote), ## Mistakes to avoid (3 to 4 bullets)",
  topic: "## What it is (one short paragraph, then a > **Definition:** blockquote), ## Key ideas (3 to 6 numbered points, each a short **bold name** and one sentence), ## Example (a short paragraph), ## In the exam (2 to 4 bullets on how it is tested)",
  question: "## The answer (worked as numbered steps), ## Why it works (a short paragraph or 2 to 4 bullets), ## Common mistakes (2 to 4 bullets), ## Try this (one similar practice question, then its answer in a > **Answer:** blockquote)",
};

const FORMAT = `FORMAT: the app renders simple Markdown. Follow these rules exactly:
- Start with one or two plain sentences that sum up the idea. Never repeat the title.
- Section headings use "## " only: 2 to 5 words, no bold, numbers or emojis inside them.
- Paragraphs are 1 to 3 short sentences, separated by a blank line.
- Steps are a flat numbered list "1.", "2.", "3." with no blank lines between steps. Under a step you may add at most two sub-points, each on its own line indented with three spaces and "- ". Never nest deeper and never number sub-points.
- Other points use "- " bullets, one level only. Put **bold** on key terms only, never on whole sentences.
- Put the key rule, definition or memory trick in a blockquote with a bold label, for example "> **Remember:** ...". At most two blockquotes.
- No tables, no diagrams, no HTML, no emojis, no horizontal rules.
- Write examples as normal sentences or a blockquote, never in a code block. Use a fenced code block only for real computer code, or maths worked line by line in plain text (x^2 + 3x = 10). Never use LaTeX or dollar signs.
- Finish with "## Key takeaways": 3 to 5 short bullets.
- About 300 to 600 words.`;

const CODE_LANGS = /^(js|jsx|ts|tsx|javascript|typescript|python|py|java|c|cpp|c\+\+|cs|csharp|go|rust|php|ruby|kotlin|swift|sql|html|css|bash|sh|shell|json|xml|yaml|r|matlab|dart|vb|pascal|fortran|flow|mindmap)$/;

function proseBlock(lines: string[]) {
  const text = lines.join("\n");
  const filled = lines.filter((l) => l.trim());
  if (!filled.length) return false;
  const words = filled.reduce((n, l) => n + l.trim().split(/\s+/).length, 0) / filled.length;
  const symbols = (text.match(/[{}();=<>[\]^\\/_|]/g) ?? []).length / Math.max(1, text.length);
  return words >= 4 && symbols < 0.02;
}

function tableToList(rows: string[]) {
  const cells = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  const head = cells(rows[0]);
  return rows.slice(2).map((r) => {
    const c = cells(r);
    const rest = head
      .slice(1)
      .map((h, k) => (c[k + 1] ? `${h}: ${c[k + 1]}` : ""))
      .filter(Boolean)
      .join("; ");
    return `- **${c[0] || head[0]}**${rest ? ` - ${rest}` : ""}`;
  });
}

const LIST_LINE = /^(\s*)(?:[-*+•–]|(\d{1,2})[.)])\s+(.*)$/;
const indentWidth = (s: string) => s.replace(/\t/g, "    ").length;

/**
 * Cleans a model-written guide before it is stored: "## "/"### " headings only, numbered steps with at
 * most one level of "- " sub-points, tables turned into bullets, prose "code" blocks turned into quotes,
 * and stray HTML, LaTeX delimiters, lone symbols and unbalanced bold markers removed.
 */
function tidyGuide(raw: string, title: string) {
  const norm = (s: string) => s.replace(/[#*_`>"'“”‘’.:!?]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const lines = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/\r/g, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?[a-z][^>\n]*>/gi, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\$\$([^$]+?)\$\$/g, "$1")
    .replace(/\$([^$\n]+?)\$/g, "$1")
    .replace(/\\[()[\]]/g, "")
    .split("\n");

  const out: string[] = [];
  let top: "ol" | "ul" | null = null;
  const isListOut = () => {
    for (let k = out.length - 1; k >= 0; k--) if (out[k].trim()) return LIST_LINE.test(out[k]);
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/[ \t]+$/, "");

    const fence = line.match(/^\s*```\s*([\w+-]*)\s*$/);
    if (fence) {
      const lang = fence[1].toLowerCase();
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !/^\s*```\s*$/.test(lines[j])) body.push(lines[j++].replace(/[ \t]+$/, ""));
      i = j;
      top = null;
      if (!CODE_LANGS.test(lang) && proseBlock(body)) out.push("", ...body.map((l) => (l.trim() ? `> ${l.trim()}` : ">")), "");
      else out.push("```" + lang, ...body, "```");
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && lines[i + 1].includes("-") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const rows = [line];
      let j = i + 1;
      while (j < lines.length && lines[j].includes("|") && lines[j].trim()) rows.push(lines[j++]);
      out.push(...tableToList(rows));
      i = j - 1;
      top = "ul";
      continue;
    }

    if (!line.trim()) {
      // Keep sub-points glued to their step: drop blank lines inside a list.
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const next = j < lines.length ? lines[j].match(LIST_LINE) : null;
      if (top && next && isListOut() && (indentWidth(next[1]) >= 2 || (top === "ol") === !!next[2])) continue;
      if (out.length && out[out.length - 1] !== "") out.push("");
      continue;
    }

    // Lone symbols and horizontal rules.
    if (/^\s*([*_#•–-]{1,3}|([-*_])(\s*\2){2,})\s*$/.test(line)) continue;

    const h = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      const text = h[2].replace(/^\d+[.)]\s+/, "").replace(/^\*\*(.*)\*\*$/, "$1").trim();
      if (text) out.push("", `${h[1].length <= 2 ? "##" : "###"} ${text}`, "");
      top = null;
      continue;
    }

    const m = line.match(LIST_LINE);
    if (m) {
      const nested = indentWidth(m[1]) >= 2 && top !== null;
      if (nested) out.push(`${top === "ol" ? "   " : "  "}- ${m[3]}`);
      else {
        top = m[2] ? "ol" : "ul";
        out.push(m[2] ? `${m[2]}. ${m[3]}` : `- ${m[3]}`);
      }
      continue;
    }

    if (top && indentWidth(line.match(/^\s*/)![0]) >= 2) {
      out.push(`${top === "ol" ? "   " : "  "}${line.trim()}`);
      continue;
    }
    top = null;
    out.push(line);
  }

  // Unbalanced bold markers break the rest of the line.
  const fixed = out.map((l) => ((l.match(/\*\*/g) ?? []).length % 2 ? l.replace(/\*\*(?!.*\*\*)/, "") : l));
  const first = fixed.findIndex((l) => l.trim());
  if (first >= 0 && norm(fixed[first]) === norm(title)) fixed.splice(first, 1);
  return fixed.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function detail(req: Request, admin: Admin, id: string) {
  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user) return json({ error: "Sign in first." }, 401);

  // The student's own RPC decides whether they may see this item.
  const { data: item, error } = await userClient.rpc("study_feed_item", { p_id: id });
  if (error || !item) return json({ error: "Not found" }, 404);
  if (item.detail_md) return json({ item });

  const { data: row } = await admin.from("study_feed_items").select("scope_key").eq("id", id).maybeSingle();
  const key = String(row?.scope_key ?? "");
  const kind = (KINDS.includes(item.kind) ? item.kind : "tip") as Kind;

  let out: Answer;
  try {
    out = await askModel(
      {
        system: [
          "You are CampusOS Tutor, writing a full study guide card for Nigerian students. Be accurate and practical; if something varies by school, say so. Never invent references or statistics.",
          FORMAT,
        ].join("\n"),
        prompt: [
          `Audience: ${audience({ label: item.scope_label, exam: key.startsWith("exam"), key })}.`,
          `Write the full "Learn more" guide for this ${kind}.`,
          `Title: ${item.title}`,
          `Summary: ${item.summary}`,
          item.answer ? `Short answer: ${item.answer}` : "",
          `Sections: ${DETAIL_SHAPE[kind]}, then ## Key takeaways.`,
        ]
          .filter(Boolean)
          .join("\n"),
        maxTokens: 2400,
      },
      50_000,
    );
  } catch (e) {
    const code = e instanceof Error ? e.message : "";
    return json(
      { error: code === "not_configured" || code === "provider_auth" ? "AI is unavailable right now. Try again later." : "AI is busy. Try again in a moment." },
      503,
    );
  }

  const md = tidyGuide(out.text, item.title);
  await admin
    .from("study_feed_items")
    .update({ detail_md: md, detail_model: out.model, detail_at: new Date().toISOString() })
    .eq("id", id)
    .is("detail_md", null);
  await admin.from("ai_usage_events").insert({
    user_id: user.id,
    feature: "study_feed",
    model: out.model,
    prompt_tokens: out.promptTokens,
    completion_tokens: out.completionTokens,
  });
  const { data: fresh } = await userClient.rpc("study_feed_item", { p_id: id });
  return json({ item: fresh ?? { ...item, detail_md: md } });
}

// Same list as EXAM_SUBJECTS in the student app.
const CBT_SUBJECTS = [
  "English Language", "Mathematics", "Physics", "Chemistry", "Biology", "Further Mathematics", "Economics",
  "Government", "Literature in English", "Commerce", "Financial Accounting", "Geography", "Agricultural Science",
  "Christian Religious Studies", "Islamic Studies", "Civic Education", "Computer Studies", "History",
  "Yoruba", "Igbo", "Hausa",
];
const CBT_BANK_CAP = 400;
const CBT_BATCH = 12;
const CBT_TOPUP_EVERY_MS = 2 * 3600_000;

type CbtDraft = { topic: string | null; prompt: string; options: string[]; correct_index: number; explanation: string | null };

function parseCbt(text: string): CbtDraft[] {
  const raw = parseJson(text);
  const list = Array.isArray(raw?.questions) ? (raw!.questions as unknown[]) : [];
  const out: CbtDraft[] = [];
  for (const q of list) {
    if (!q || typeof q !== "object") continue;
    const r = q as Record<string, unknown>;
    const prompt = cleanLine(r.prompt, 500);
    const options = Array.isArray(r.options) ? r.options.map((o) => cleanLine(o, 150)) : [];
    const idx = Number(r.answer_index);
    if (prompt.length < 10 || options.length !== 4 || options.some((o) => !o)) continue;
    if (new Set(options.map((o) => o.toLowerCase())).size !== 4) continue;
    if (!Number.isInteger(idx) || idx < 0 || idx > 3) continue;
    out.push({
      topic: cleanLine(r.topic, 60) || null,
      prompt,
      options,
      correct_index: idx,
      explanation: cleanLine(r.explanation, 300) || null,
    });
  }
  return out;
}

async function cbtTopup(req: Request, admin: Admin, subject: string, exam: string) {
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user) return json({ error: "Sign in first." }, 401);
  if (!CBT_SUBJECTS.includes(subject)) return json({ error: "Unknown subject" }, 400);
  const examType = ["jamb", "waec", "neco"].includes(exam) ? exam : "general";

  const { count: total } = await admin
    .from("prep_cbt_questions")
    .select("id", { count: "exact", head: true })
    .eq("subject", subject)
    .eq("is_active", true);
  if ((total ?? 0) >= CBT_BANK_CAP) return json({ added: 0, skipped: "full" });
  const { count: lately } = await admin
    .from("prep_cbt_questions")
    .select("id", { count: "exact", head: true })
    .eq("subject", subject)
    .eq("source", "ai")
    .gte("created_at", new Date(Date.now() - CBT_TOPUP_EVERY_MS).toISOString());
  if ((lately ?? 0) > 0) return json({ added: 0, skipped: "recent" });

  const { data: recent } = await admin
    .from("prep_cbt_questions")
    .select("prompt")
    .eq("subject", subject)
    .order("created_at", { ascending: false })
    .limit(60);
  const avoid = ((recent ?? []) as { prompt: string }[]).map((r) => `- ${r.prompt.slice(0, 90)}`).join("\n");

  let out: Answer;
  try {
    out = await askModel(
      {
        system:
          "You write multiple-choice CBT practice questions for Nigerian secondary school leavers. Every question must have exactly one correct option; double-check each answer and any calculation before you reply. Stay inside the official syllabus. Reply with one JSON object only.",
        prompt: [
          `Subject: ${subject}. Exam: ${examList(examType === "general" ? [] : [examType])}.`,
          `Write ${CBT_BATCH} new questions across different topics of the syllabus, mixing easy, medium and hard.`,
          avoid ? `Do not repeat or rephrase these existing questions:\n${avoid}` : "",
          `JSON shape: {"questions": [{"topic": "short topic", "prompt": "the question", "options": ["A", "B", "C", "D"], "answer_index": 0-3, "explanation": "one sentence on why"}]}. Plain text, no markdown, no "all of the above".`,
        ]
          .filter(Boolean)
          .join("\n"),
        maxTokens: 3200,
        json: true,
        temperature: 0.4,
      },
      55_000,
    );
  } catch {
    return json({ added: 0, skipped: "ai_unavailable" });
  }

  const drafts = parseCbt(out.text);
  if (!drafts.length) return json({ added: 0, skipped: "bad_json" });
  const { data: rows, error } = await admin
    .from("prep_cbt_questions")
    .upsert(
      drafts.map((d) => ({ ...d, exam_type: examType, subject, source: "ai" })),
      { onConflict: "exam_type,subject,prompt", ignoreDuplicates: true },
    )
    .select("id");
  if (error) return json({ error: error.message }, 500);
  await admin.from("ai_usage_events").insert({
    user_id: user.id,
    feature: "cbt_bank",
    model: out.model,
    prompt_tokens: out.promptTokens,
    completion_tokens: out.completionTokens,
  });
  return json({ added: (rows ?? []).length });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    id?: string;
    wait?: boolean;
    force?: boolean;
    notify?: boolean;
    dry?: boolean;
    only?: unknown;
    subject?: string;
    exam?: string;
  };
  await loadStoredKeys(admin).catch(() => undefined);

  if (body.action === "generate") {
    const { data: secretRow } = await admin.from("internal_secrets").select("value").eq("key", "study_feed_token").maybeSingle();
    if (!secretRow?.value || req.headers.get("x-feed-token") !== secretRow.value) return json({ error: "Forbidden" }, 403);
    const only = Array.isArray(body.only) ? body.only.map(String) : [];
    const run = generate(admin, { force: body.force === true, notify: body.notify === true, dry: body.dry === true, only });
    if (body.wait) {
      try {
        return json(await run);
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 500);
      }
    }
    // pg_net does not need the result; keep working after answering.
    EdgeRuntime.waitUntil(run.catch((e) => console.error("study_feed_run_failed", e instanceof Error ? e.message : String(e))));
    return json({ started: true }, 202);
  }

  if (body.action === "detail") {
    const id = String(body.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Bad request" }, 400);
    try {
      return await detail(req, admin, id);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "Something went wrong" }, 500);
    }
  }

  if (body.action === "cbt_topup") {
    try {
      return await cbtTopup(req, admin, String(body.subject ?? "").trim(), String(body.exam ?? "").trim().toLowerCase());
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "Something went wrong" }, 500);
    }
  }

  return json({ error: "Unknown action" }, 400);
});
