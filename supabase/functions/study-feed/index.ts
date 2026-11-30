// Study feed: short AI tips, topics and questions for each department (or exam subject).
//
// action "generate" (hourly, pg_cron through pg_net): header x-feed-token must match
//   internal_secrets.study_feed_token. Writes one new item per scope that has students and
//   notifies them (study_feed_notify -> notifications -> push-dispatch, channel "study").
//   Body options: wait (answer after the run), force (ignore the 50-minute guard), notify (ignore quiet hours).
// action "detail" { id } (signed-in student): writes the full "Learn more" guide once and stores it.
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
type Ask = { system: string; prompt: string; maxTokens: number; json?: boolean };
type Scope = { scope_key: string; label: string; exam: boolean; users: string[] };

const KINDS: Kind[] = ["tip", "topic", "question"];
const MAX_SCOPES = 40;
const RUN_BUDGET_MS = 110_000;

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
        temperature: 0.8,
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
          temperature: 0.8,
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
      temperature: 0.8,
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
      temperature: 0.8,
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

function audience(scope: { label: string; exam: boolean; key: string }) {
  if (scope.key.startsWith("examgoal:")) return `Nigerian students preparing for the ${scope.label} exam`;
  if (scope.exam) return `Nigerian students preparing for JAMB, WAEC or NECO in ${scope.label}`;
  return `Nigerian university and polytechnic students in the ${scope.label} department`;
}

const KIND_BRIEF: Record<Kind, string> = {
  tip: "one practical, specific tip that helps them study, pass exams or build skills in this field (not generic advice like 'sleep well')",
  topic: "one important concept or topic from this field's syllabus that every student should understand, explained in a nutshell",
  question: "one exam-style question from this field that students should be able to answer, with its correct answer",
};

const cleanLine = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\s+/g, " ").replace(/^["'\s]+|["'\s]+$/g, "").slice(0, max).trim() : "";

function parseCard(text: string) {
  const match = text.replace(/<think>[\s\S]*?<\/think>/gi, "").match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[0]) as Record<string, unknown>;
    const title = cleanLine(raw.title, 140);
    const summary = cleanLine(raw.summary, 400);
    const answer = cleanLine(raw.answer, 600);
    if (title.length < 3 || !summary) return null;
    return { title, summary, answer: answer || null };
  } catch {
    return null;
  }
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

async function generate(admin: Admin, opts: { force: boolean; notify: boolean }) {
  const started = Date.now();
  const { data, error } = await admin.rpc("study_feed_scopes");
  if (error) throw error;
  const all = (data ?? []) as Scope[];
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
  const notified = new Set<string>();
  const results: { scope: string; title?: string; kind?: Kind; notified?: number; skipped?: string; error?: string }[] = [];

  for (const scope of scopes) {
    if (Date.now() - started > RUN_BUDGET_MS) {
      results.push({ scope: scope.scope_key, skipped: "time" });
      continue;
    }
    try {
      const { data: recent } = await admin
        .from("study_feed_items")
        .select("title, kind, created_at")
        .eq("scope_key", scope.scope_key)
        .order("created_at", { ascending: false })
        .limit(30);
      const last = (recent ?? [])[0] as { kind: Kind; created_at: string } | undefined;
      if (!opts.force && last && Date.now() - new Date(last.created_at).getTime() < 50 * 60_000) {
        results.push({ scope: scope.scope_key, skipped: "recent" });
        continue;
      }
      const kind = KINDS[last ? (KINDS.indexOf(last.kind) + 1) % KINDS.length : Math.floor(Math.random() * KINDS.length)];
      const avoid = (recent ?? []).map((r) => `- ${r.title}`).join("\n");
      const out = await askModel(
        {
          system: "You write short study cards for CampusOS, a study app for Nigerian students. Be accurate; never invent facts or statistics. Reply with one JSON object only.",
          prompt: [
            `Audience: ${audience({ label: scope.label, exam: scope.exam, key: scope.scope_key })}.`,
            `Write ${KIND_BRIEF[kind]}.`,
            avoid ? `Pick something different from these recent cards:\n${avoid}` : "",
            `JSON keys: "title" (catchy, at most 70 characters${kind === "question" ? ", the question itself" : ""}), "summary" (1 or 2 plain sentences, at most 200 characters${kind === "question" ? ", context or a hint, not the answer" : ""}), "answer" (${kind === "question" ? "the correct answer in 1 to 3 sentences" : "null"}). No markdown.`,
          ]
            .filter(Boolean)
            .join("\n"),
          maxTokens: 700,
          json: true,
        },
        Math.max(5_000, Math.min(45_000, RUN_BUDGET_MS - (Date.now() - started))),
      );
      const card = parseCard(out.text);
      if (!card) {
        results.push({ scope: scope.scope_key, error: "bad_json" });
        continue;
      }
      const { data: item, error: insErr } = await admin
        .from("study_feed_items")
        .insert({
          scope_key: scope.scope_key,
          scope_label: scope.label,
          kind,
          title: card.title,
          summary: card.summary,
          answer: kind === "question" ? card.answer : null,
          model: out.model,
        })
        .select("id")
        .single();
      if (insErr || !item) throw insErr ?? new Error("insert_failed");

      let sent = 0;
      if (!quiet) {
        // Exam candidates can be in several subject scopes: one push per student per run.
        const users = scope.users.filter((u) => !notified.has(u));
        if (users.length) {
          const { data: n } = await admin.rpc("study_feed_notify", { p_item: item.id, p_users: users });
          sent = Number(n ?? 0);
          users.forEach((u) => notified.add(u));
        }
      }
      results.push({ scope: scope.scope_key, kind, title: card.title, notified: sent });
    } catch (e) {
      const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
      console.error("feed_scope_failed", scope.scope_key, message);
      results.push({ scope: scope.scope_key, error: message });
    }
  }
  console.log("study_feed_run", JSON.stringify({ scopes: scopes.length, quiet, ms: Date.now() - started }));
  return { scopes: scopes.length, quiet, results };
}

const DETAIL_SHAPE: Record<Kind, string> = {
  tip: "## Why it matters, ## How to do it (numbered steps), ## Example (a realistic one from this field), ## Mistakes to avoid",
  topic: "## What it is (with a > **Definition:** blockquote), ## Key ideas, ## Example, ## How it shows up in exams",
  question: "## The answer (worked step by step), ## Why it works, ## Common mistakes, ## Try this (one similar practice question with its answer)",
};

const FORMAT = `FORMAT: the app renders Markdown.
- Open with a one or two line summary. Do not repeat the title as a heading.
- Use "## " headings, short paragraphs (1 to 3 sentences), numbered lists for steps and "- " bullets for points. Put **bold** on key terms.
- Put definitions, formulas, rules and memory tricks in a blockquote that starts with a bold label, for example "> **Remember:** ...".
- Use a Markdown table when comparing things (at most 4 columns).
- When a process or relationship is easier to see, add a diagram in a fenced block: \`\`\`flow with one chain per line using "->" (at most 8 steps), or \`\`\`mindmap with the topic on the first line and sub-topics indented by two spaces. Never use mermaid.
- Show maths step by step in a plain fenced block in plain text (x^2 + 3x = 10). Never use LaTeX or dollar signs. No HTML, no images.
- Finish with "## Key takeaways" (3 to 5 bullets).
- About 350 to 700 words.`;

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

  const md = out.text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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
  };
  await loadStoredKeys(admin).catch(() => undefined);

  if (body.action === "generate") {
    const { data: secretRow } = await admin.from("internal_secrets").select("value").eq("key", "study_feed_token").maybeSingle();
    if (!secretRow?.value || req.headers.get("x-feed-token") !== secretRow.value) return json({ error: "Forbidden" }, 403);
    const run = generate(admin, { force: body.force === true, notify: body.notify === true });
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

  return json({ error: "Unknown action" }, 400);
});
