// Real past questions for the student app, served from ALOC Station (https://aloc.com.ng, API v1).
//
// Actions (POST, signed-in student; verify_jwt is on):
//   meta   {}                          -> { exams: [{ key, label, subjects: [{ key, label, years }] }] }
//   years  { exam, subject }           -> { years: [{ year, count }] }
//   fetch  { exam, subject, year?, count, exclude_ids?, mode? }
//            year: a number, "all" / "mixed" (every year) or "random" (one random year)
//            -> { questions: [...], pool: { unseen_left, short } }
//
// Answers travel with the questions: past papers are public, practice mode needs instant feedback and
// timed mode must keep working offline once the paper is loaded, so no grading round trip is needed.
//
// ALOC costs 1 credit per request (free tier: 1,000 credits a month, 30 requests a minute; cursor paging
// is billed at 25 credits a page, so it is never used). Every question is cached in public.aloc_questions
// (service role only). When a student would run short of unseen cached questions, up to 4 random draws
// (10 questions, 1 credit each) top the cache up, and nothing is fetched once the cache holds ~all of a
// paper. Catalog calls (subjects, years) are free but also cached.
// A per-user limit (30 fetches an hour) is enforced in SQL. The API key lives in public.internal_secrets
// ('aloc_access_token', or the ALOC_API_KEY function secret) and is never logged or returned.
//
// Questions are supplied by ALOC; the app shows the attribution.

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

// deno-lint-ignore no-explicit-any
type Admin = ReturnType<typeof createClient<any>>;
// deno-lint-ignore no-explicit-any
type Json = any;

const BASE = "https://dev.aloc.com.ng/api/v1";
const UNAVAILABLE = "Past questions are unavailable right now. Try again shortly.";
const FETCH_LIMIT_PER_HOUR = 30;
const MAX_DRAWS_PER_CALL = 4;
const MIN_CREDITS = 15; // below this, serve from the cache only
const SOFT_CREDITS = 150; // below this, only top up when the student would run short
const SUBJECTS_TTL = 24 * 3600_000;
const YEARS_TTL = 7 * 24 * 3600_000;

const EXAMS: { key: string; label: string; aliases: string[] }[] = [
  { key: "jamb", label: "JAMB / UTME", aliases: ["jamb", "utme", "jamb-utme"] },
  { key: "waec", label: "WAEC / WASSCE", aliases: ["waec", "wassce", "ssce"] },
  { key: "neco", label: "NECO", aliases: ["neco"] },
  { key: "post_utme", label: "Post-UTME", aliases: ["post_utme", "post-utme", "postutme", "post utme"] },
];
const EXAM_KEYS = EXAMS.map((e) => e.key);

class Upstream extends Error {
  kind: "unavailable" | "limited";
  constructor(kind: "unavailable" | "limited", detail: string) {
    super(detail);
    this.kind = kind;
  }
}

/* ------------------------------------------------------------------ key + upstream */

let keyCache = "";
let keyAt = 0;
async function apiKey(admin: Admin) {
  if (keyCache && Date.now() - keyAt < 5 * 60_000) return keyCache;
  let key = (Deno.env.get("ALOC_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "");
  if (!key) {
    const { data } = await admin.from("internal_secrets").select("value").eq("key", "aloc_access_token").maybeSingle();
    key = String((data as { value?: string } | null)?.value ?? "").trim().replace(/^["']|["']$/g, "");
  }
  keyCache = key;
  keyAt = Date.now();
  return key;
}

async function kvGet(admin: Admin, key: string): Promise<{ value: Json; age: number } | null> {
  const { data } = await admin.from("aloc_kv").select("value, updated_at").eq("key", key).maybeSingle();
  if (!data) return null;
  return { value: data.value, age: Date.now() - new Date(data.updated_at).getTime() };
}
async function kvSet(admin: Admin, key: string, value: Json) {
  await admin.from("aloc_kv").upsert({ key, value, updated_at: new Date().toISOString() });
}

/** One GET against ALOC. Throws Upstream for anything the student should only see as "unavailable". */
async function aloc(admin: Admin, path: string, params: Record<string, string | number | undefined> = {}) {
  const cool = await kvGet(admin, "cooldown");
  if (cool && Number(cool.value?.until ?? 0) > Date.now()) throw new Upstream("limited", "cooldown");
  const key = await apiKey(admin);
  if (!key) throw new Upstream("unavailable", "not_configured");

  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { "X-API-Key": key, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new Upstream("unavailable", e instanceof Error && e.name === "TimeoutError" ? "timeout" : "network");
  }

  const credits = Number(res.headers.get("x-credits-remaining")?.replace(/,/g, ""));
  if (Number.isFinite(credits)) await kvSet(admin, "credits", { remaining: credits }).catch(() => undefined);

  if (res.status === 429) {
    const wait = Math.min(Math.max(Number(res.headers.get("retry-after")) || 60, 5), 900);
    await kvSet(admin, "cooldown", { until: Date.now() + wait * 1000 }).catch(() => undefined);
    throw new Upstream("limited", "429");
  }
  if (res.status === 401 || res.status === 403) {
    console.error(`aloc_auth_${res.status} ${path}`);
    throw new Upstream("unavailable", `auth_${res.status}`);
  }
  if (!res.ok) {
    console.error(`aloc_${res.status} ${path}`);
    throw new Upstream(res.status === 404 ? "limited" : "unavailable", `http_${res.status}`);
  }
  try {
    return (await res.json()) as Json;
  } catch {
    throw new Upstream("unavailable", "bad_json");
  }
}

async function creditsLeft(admin: Admin) {
  const c = await kvGet(admin, "credits");
  const n = Number(c?.value?.remaining);
  return Number.isFinite(n) ? n : 1e9;
}

/* ------------------------------------------------------------------ text cleaning */

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
  ndash: "–", mdash: "—", hellip: "…", times: "×", divide: "÷", deg: "°", plusmn: "±", frac12: "½", frac14: "¼",
  frac34: "¾", pound: "£", cent: "¢", euro: "€", copy: "©", pi: "π", theta: "θ", alpha: "α", beta: "β",
  gamma: "γ", delta: "δ", lambda: "λ", mu: "μ", sigma: "σ", omega: "ω", ohm: "Ω", infin: "∞", ne: "≠", le: "≤",
  ge: "≥", radic: "√", sum: "∑", rarr: "→", larr: "←", sup2: "²", sup3: "³", middot: "·", bull: "•", micro: "µ",
};

const SUP: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", x: "ˣ", i: "ⁱ",
};
const SUB: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎", n: "ₙ", x: "ₓ", a: "ₐ", e: "ₑ", o: "ₒ",
};
function script(s: string, map: Record<string, string>, fallback: string) {
  const t = s.trim();
  return [...t].every((c) => c in map) ? [...t].map((c) => map[c]).join("") : `${fallback}${t.length > 1 ? `(${t})` : t}`;
}

const LATEX: Record<string, string> = {
  times: "×", div: "÷", pm: "±", mp: "∓", cdot: "·", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠",
  approx: "≈", infty: "∞", pi: "π", theta: "θ", alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ",
  lambda: "λ", mu: "μ", sigma: "σ", omega: "ω", Omega: "Ω", phi: "φ", rho: "ρ", epsilon: "ε", eta: "η", tau: "τ",
  rightarrow: "→", to: "→", leftarrow: "←", degree: "°", circ: "°", therefore: "∴", sum: "∑", angle: "∠",
  perp: "⊥", parallel: "∥", in: "∈", cup: "∪", cap: "∩", subset: "⊂", emptyset: "∅", ldots: "…", dots: "…",
  cdots: "…", quad: " ", qquad: " ", ",": " ", ";": " ", ":": " ", "!": "", left: "", right: "", displaystyle: "",
  textstyle: "", mathrm: "", text: "", mathbf: "", mathit: "", rm: "", bf: "", it: "",
};

/** Question text from the API: HTML, entities, literal "\n", simple LaTeX and stray control characters removed. */
function cleanText(raw: unknown, multiline = true): string {
  if (typeof raw !== "string") return "";
  // Literal "\n" / "\t" left in the text, but not LaTeX such as \neq, \nu, \rho, \times, \theta.
  let s = raw
    .replace(/\r/g, "")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n(?!eq\b|u\b|e\b|ot\b|abla\b|i\b)/g, "\n")
    .replace(/\\r(?!ho\b|ightarrow\b|ight\b|m\b|angle\b)/g, "\n")
    .replace(/\\t(?!imes\b|heta\b|au\b|o\b|ext\b|herefore\b|an\b|riangle\b|ilde\b)/g, " ");
  s = s.replace(/<\s*br\s*\/?\s*>/gi, "\n").replace(/<\/(p|div|li|tr|h[1-6])\s*>/gi, "\n");
  s = s.replace(/<\s*li[^>]*>/gi, "• ");
  s = s.replace(/<\s*sup[^>]*>([\s\S]*?)<\s*\/\s*sup\s*>/gi, (_, t) => script(String(t).replace(/<[^>]*>/g, ""), SUP, "^"));
  s = s.replace(/<\s*sub[^>]*>([\s\S]*?)<\s*\/\s*sub\s*>/gi, (_, t) => script(String(t).replace(/<[^>]*>/g, ""), SUB, "_"));
  s = s.replace(/<\s*(script|style)[\s\S]*?<\s*\/\s*\1\s*>/gi, "");
  s = s.replace(/<\/?[a-z][^>]*>/gi, "");
  // LaTeX-ish
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, "$1").replace(/\$([^$\n]+?)\$/g, "$1").replace(/\\[()[\]]/g, "");
  s = s.replace(/\\?begin\{([pbv]?)matrix\}([\s\S]*?)\\?end\{\1matrix\}/g, (_, kind, body) => {
    const rows = String(body)
      .split(/\\\\/)
      .map((r) => r.split("&").map((c) => c.trim()).filter(Boolean).join("  "))
      .filter(Boolean)
      .join(" ; ");
    return kind === "v" ? `|${rows}|` : `[${rows}]`;
  });
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a, b) => `(${a})/(${b})`.replace(/^\(([^()\s]+)\)\/\(([^()\s]+)\)$/, "$1/$2"));
    s = s.replace(/\\sqrt\s*\[([^\]]*)\]\s*\{([^{}]*)\}/g, "$1√($2)").replace(/\\sqrt\s*\{([^{}]*)\}/g, "√($1)");
    s = s.replace(/\^\s*\{([^{}]*)\}/g, (_, t) => script(t, SUP, "^")).replace(/_\s*\{([^{}]*)\}/g, (_, t) => script(t, SUB, "_"));
  }
  s = s.replace(/\\([a-zA-Z]+|[,;:!])/g, (m, n) => (n in LATEX ? LATEX[n] : n.length > 1 ? n : m));
  s = s.replace(/\\([{}%&#_$])/g, "$1");
  // entities
  s = s.replace(/&#x([0-9a-f]+);/gi, (m, h) => safeChar(parseInt(h, 16), m));
  s = s.replace(/&#(\d+);/g, (m, d) => safeChar(Number(d), m));
  s = s.replace(/&([a-z0-9]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
  // control + zero-width characters, odd spaces
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g, "").replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ");
  if (multiline) {
    s = s.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  } else {
    s = s.replace(/\s+/g, " ").trim();
  }
  return s;
}
function safeChar(code: number, fallback: string) {
  if (!Number.isFinite(code) || code < 32 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return fallback;
  return String.fromCodePoint(code);
}

function cleanImage(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let v = raw.trim();
  if (!v || v.length > 600) return undefined;
  const m = v.match(/src=["']([^"']+)["']/i);
  if (m) v = m[1];
  if (v.startsWith("//")) v = `https:${v}`;
  if (v.startsWith("http://")) v = `https://${v.slice(7)}`;
  try {
    const u = new URL(v);
    return u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ normalising ALOC questions */

type Question = {
  id: string;
  exam: string;
  subject: string;
  year: number;
  number?: number;
  section?: string;
  passage?: string;
  group?: string;
  question: string;
  options: Record<string, string>;
  image?: string;
  topic?: string;
  answer: string;
  solution?: string;
};

const LETTERS = ["a", "b", "c", "d", "e"];

function pickOptions(raw: Json): Record<string, string> | null {
  const out: Record<string, string> = {};
  if (Array.isArray(raw)) {
    raw.slice(0, 5).forEach((o, i) => {
      const t = cleanText(typeof o === "object" && o ? (o.text ?? o.value ?? o.label) : o, false);
      if (t) out[LETTERS[i]] = t;
    });
  } else if (raw && typeof raw === "object") {
    for (const l of LETTERS) {
      const v = raw[l] ?? raw[l.toUpperCase()];
      const t = cleanText(typeof v === "object" && v ? (v.text ?? v.value) : v, false);
      if (t) out[l] = t;
    }
  }
  // Need at least a, b and every option present must be in order.
  const keys = Object.keys(out);
  return keys.length >= 2 && keys[0] === "a" && keys[1] === "b" ? out : null;
}

/** ALOC question -> cached payload (without our id). Returns null for anything unusable. */
function normalise(raw: Json, exam: string, subject: string, fallbackYear: number): { sourceId: string; year: number; q: Omit<Question, "id"> } | null {
  if (!raw || typeof raw !== "object") return null;
  const sourceId = String(raw.id ?? raw.questionId ?? "").trim();
  const question = cleanText(raw.text ?? raw.question ?? raw.prompt);
  const options = pickOptions(raw.options ?? raw.option);
  const answer = String(raw.correctAnswer ?? raw.answer ?? raw.correct_answer ?? "").trim().toLowerCase().slice(0, 1);
  if (!sourceId || question.length < 3 || !options || !(answer in options)) return null;
  const year = Number(raw.year ?? raw.examYear ?? raw.examyear ?? fallbackYear) || fallbackYear;

  const sectionRaw = cleanText(raw.section);
  const hasPassage = raw.hasPassage === true || raw.hasPassage === 1 || sectionRaw.length > 240;
  const q: Omit<Question, "id"> = { exam, subject, year, question, options, answer };
  const number = Number(raw.questionNumber ?? raw.questionNub ?? raw.number);
  if (Number.isFinite(number) && number > 0) q.number = number;
  if (sectionRaw) {
    if (hasPassage) q.passage = sectionRaw.slice(0, 6000);
    else q.section = sectionRaw.slice(0, 240);
  }
  if (hasPassage && raw.category) q.group = cleanText(raw.category, false).slice(0, 60) || undefined;
  const image = cleanImage(raw.imageUrl ?? raw.image ?? raw.image_url ?? raw.diagram);
  if (image) q.image = image;
  const topic = cleanText(raw.metadata?.topic, false);
  if (topic) q.topic = topic.slice(0, 60);
  const solution = cleanText(raw.solution ?? raw.explanation);
  if (solution) q.solution = solution.slice(0, 4000);
  return { sourceId, year, q };
}

/* ------------------------------------------------------------------ catalog (cached) */

type CatSubject = { key: string; label: string; aliases: string[]; exams: string[]; min?: number; max?: number; count?: number };

const SMALL = new Set(["in", "of", "and", "the"]);
const titleCase = (s: string) =>
  s.toLowerCase().replace(/[a-z0-9]+/g, (w, i) => (i > 0 && SMALL.has(w) ? w : w[0].toUpperCase() + w.slice(1)));

function examKey(v: unknown): string | null {
  const s = String(v ?? "").trim().toLowerCase();
  return EXAMS.find((e) => e.aliases.includes(s))?.key ?? null;
}

async function catalog(admin: Admin): Promise<CatSubject[]> {
  const cached = await kvGet(admin, "subjects");
  if (cached && cached.age < SUBJECTS_TTL) return cached.value as CatSubject[];
  try {
    const res = await aloc(admin, "/subjects");
    const list: Json[] = Array.isArray(res?.data) ? res.data : [];
    const subjects: CatSubject[] = [];
    for (const s of list) {
      const key = String(s?.name ?? "").trim().toLowerCase();
      if (!/^[a-z0-9_-]{2,40}$/.test(key)) continue;
      const exams = Array.from(new Set((Array.isArray(s.examTypes) ? s.examTypes : []).map(examKey).filter(Boolean))) as string[];
      if (!exams.length) continue;
      subjects.push({
        key,
        label: titleCase(cleanText(s.displayName ?? s.name, false) || key),
        aliases: (Array.isArray(s.aliases) ? s.aliases : []).map((a: unknown) => String(a).toLowerCase()).filter((a: string) => /^[a-z0-9_-]{2,40}$/.test(a)).slice(0, 8),
        exams,
        min: Number(s.yearRange?.min) || undefined,
        max: Number(s.yearRange?.max) || undefined,
        count: Number(s.questionCount) || undefined,
      });
    }
    if (subjects.length) await kvSet(admin, "subjects", subjects);
    else if (cached) return cached.value as CatSubject[];
    return subjects;
  } catch (e) {
    if (cached) return cached.value as CatSubject[]; // stale beats nothing
    throw e;
  }
}

type YearRow = { year: number; count: number; exams: Record<string, number> };

async function yearsFor(admin: Admin, subject: string): Promise<YearRow[]> {
  const kvKey = `years:${subject}`;
  const cached = await kvGet(admin, kvKey);
  if (cached && cached.age < YEARS_TTL) return cached.value as YearRow[];
  try {
    const res = await aloc(admin, `/subjects/${encodeURIComponent(subject)}/years`);
    const list: Json[] = Array.isArray(res?.data) ? res.data : [];
    const rows: YearRow[] = [];
    for (const r of list) {
      const year = Number(r?.year);
      if (!Number.isInteger(year) || year < 1980 || year > 2100) continue;
      const exams: Record<string, number> = {};
      if (r.breakdown && typeof r.breakdown === "object") {
        for (const [k, v] of Object.entries(r.breakdown)) {
          const ek = examKey(k);
          if (ek) exams[ek] = (exams[ek] ?? 0) + (Number(v) || 0);
        }
      } else {
        for (const k of Array.isArray(r.examTypes) ? r.examTypes : []) {
          const ek = examKey(k);
          if (ek) exams[ek] = Number(r.questionCount) || 0;
        }
      }
      if (Object.keys(exams).length) rows.push({ year, count: Number(r.questionCount) || 0, exams });
    }
    if (rows.length) await kvSet(admin, kvKey, rows);
    else if (cached) return cached.value as YearRow[];
    return rows;
  } catch (e) {
    if (cached) return cached.value as YearRow[];
    throw e;
  }
}

/* ------------------------------------------------------------------ pools */

/**
 * Draws a random batch (max 10, 1 credit) from ALOC into the cache. Cursor paging is deliberately not used:
 * ALOC bills deep pages at 25 credits, while a random draw costs 1. Returns how many rows were new.
 */
async function drawRandom(admin: Admin, exam: string, subject: string, year: number | null): Promise<number> {
  const res = await aloc(admin, "/questions", {
    subject,
    examType: exam,
    year: year ?? undefined,
    random: "true",
    limit: 10,
  });
  const items: Json[] = Array.isArray(res?.data) ? res.data : [];
  const rows: { exam: string; subject: string; year: number; source_id: string; payload: Json }[] = [];
  for (const item of items) {
    const n = normalise(item, exam, subject, year ?? 0);
    // Keep only what was asked for (the API should already filter, but never trust the filter blindly).
    if (n && n.year > 0 && (year == null || n.year === year)) rows.push({ exam, subject, year: n.year, source_id: n.sourceId, payload: n.q });
  }
  if (!rows.length) return 0;
  const { data, error } = await admin
    .from("aloc_questions")
    .upsert(rows, { onConflict: "exam,subject,year,source_id", ignoreDuplicates: true })
    .select("id");
  if (error) {
    console.error("aloc_cache_write", error.message);
    return 0;
  }
  return (data ?? []).length;
}

async function cachedCount(admin: Admin, exam: string, subject: string, year: number | null) {
  let q = admin.from("aloc_questions").select("id", { count: "exact", head: true }).eq("exam", exam).eq("subject", subject);
  if (year != null) q = q.eq("year", year);
  const { count } = await q;
  return count ?? 0;
}

async function unseen(admin: Admin, user: string, exam: string, subject: string, years: number[] | null, exclude: string[]) {
  const { data, error } = await admin.rpc("past_question_unseen", {
    p_user: user,
    p_exam: exam,
    p_subject: subject,
    p_years: years,
    p_exclude: exclude.length ? exclude : null,
  });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

/* ------------------------------------------------------------------ actions */

async function signedIn(req: Request) {
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const {
    data: { user },
  } = await userClient.auth.getUser();
  return user;
}

async function meta(admin: Admin) {
  const subjects = await catalog(admin);
  const exams = EXAMS.map((e) => ({
    key: e.key,
    label: e.label,
    subjects: subjects
      .filter((s) => s.exams.includes(e.key))
      .map((s) => ({ key: s.key, label: s.label, aliases: s.aliases, min: s.min ?? null, max: s.max ?? null }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  })).filter((e) => e.subjects.length);
  return json({ exams });
}

async function yearsAction(admin: Admin, exam: string, subject: string) {
  const cat = await catalog(admin);
  if (!cat.some((s) => s.key === subject && s.exams.includes(exam))) return json({ error: "Unknown subject", code: "bad_request" }, 400);
  const rows = await yearsFor(admin, subject);
  const years = rows
    .filter((r) => exam in r.exams)
    .map((r) => ({ year: r.year, count: r.exams[exam] }))
    .sort((a, b) => b.year - a.year);
  return json({ years });
}

async function fetchAction(
  admin: Admin,
  user: string,
  b: { exam?: string; subject?: string; year?: unknown; count?: unknown; exclude_ids?: unknown },
) {
  const exam = String(b.exam ?? "").toLowerCase();
  const subject = String(b.subject ?? "").toLowerCase();
  const count = Math.min(Math.max(Math.floor(Number(b.count) || 10), 5), 40);
  const exclude = (Array.isArray(b.exclude_ids) ? b.exclude_ids : [])
    .map(String)
    .filter((x) => /^[0-9a-f-]{36}$/i.test(x))
    .slice(0, 400);
  if (!EXAM_KEYS.includes(exam) || !/^[a-z0-9_-]{2,40}$/.test(subject)) return json({ error: "Bad request", code: "bad_request" }, 400);

  const state: { down: Upstream | null } = { down: null };
  const guard = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Upstream) {
        state.down ??= e;
        return fallback;
      }
      throw e;
    }
  };

  // Same rule as the saved papers: exam-prep students need Premium; students in school do not.
  const [{ data: kind }, { data: paid }] = await Promise.all([
    admin.rpc("student_kind", { p_user: user }),
    admin.rpc("premium_ids", { p_ids: [user] }),
  ]);
  if (kind === "exam_prep" && !(Array.isArray(paid) && paid.includes(user))) {
    return json({ error: "Past questions are included with Premium.", code: "premium" }, 403);
  }

  const [rate, cat, credits] = await Promise.all([
    admin.rpc("past_question_rate_hit", { p_user: user, p_limit: FETCH_LIMIT_PER_HOUR }),
    guard(() => catalog(admin), [] as CatSubject[]),
    creditsLeft(admin),
  ]);
  const hit = Array.isArray(rate.data) ? rate.data[0] : rate.data;
  if (hit && hit.allowed === false) {
    const mins = Math.max(1, Math.ceil(Number(hit.retry_after_s ?? 60) / 60));
    return json({ error: `You've loaded a lot of papers this hour. Try again in ${mins} min.`, code: "rate_limited", retry_after: hit.retry_after_s }, 429);
  }
  if (cat.length && !cat.some((s) => s.key === subject && s.exams.includes(exam))) {
    return json({ error: "That subject isn't available for this exam.", code: "bad_request" }, 400);
  }

  const wanted = b.year;
  let years: number[] | null = null; // null = every cached year
  const wantsRandom = wanted === "random";
  const single = typeof wanted === "number" || (typeof wanted === "string" && /^\d{4}$/.test(wanted));
  // Years list: cached (free) or one free catalog call; only needed to validate or to spread a mix.
  const yearRows = cat.length ? await guard(() => yearsFor(admin, subject), [] as YearRow[]) : [];
  const available = yearRows.filter((r) => exam in r.exams).map((r) => r.year);
  if (single) {
    const y = Number(wanted);
    if (available.length && !available.includes(y)) return json({ error: "No questions for that year.", code: "empty" }, 404);
    years = [y];
  } else if (wantsRandom) {
    let pool = available;
    if (!pool.length) {
      const { data } = await admin.from("aloc_questions").select("year").eq("exam", exam).eq("subject", subject).limit(500);
      pool = Array.from(new Set(((data ?? []) as { year: number }[]).map((r) => r.year)));
    }
    if (pool.length) years = [pool[Math.floor(Math.random() * pool.length)]];
  }

  // Top up the cache when this student would run short of unseen questions. A random draw costs 1 credit
  // and brings up to 10 questions; when the cache already holds ~all of a paper, nothing is fetched.
  const poolYear = years ? years[0] : null;
  const expected = years
    ? (yearRows.find((r) => r.year === years![0])?.exams[exam] ?? 0)
    : yearRows.reduce((n, r) => n + (r.exams[exam] ?? 0), 0);
  if (credits > MIN_CREDITS) {
    const [have, left] = await Promise.all([
      cachedCount(admin, exam, subject, poolYear),
      unseen(admin, user, exam, subject, years, exclude),
    ]);
    const target = Math.max(count * 2, 40);
    const saturated = expected > 0 && have >= expected * 0.9;
    const conserve = credits < SOFT_CREDITS;
    if (!saturated && left < target && (left < count || !conserve)) {
      const calls = Math.min(MAX_DRAWS_PER_CALL, Math.max(1, Math.ceil((target - left) / 8)));
      const run = Promise.all(Array.from({ length: calls }, () => guard(() => drawRandom(admin, exam, subject, poolYear), 0)));
      // Short now: wait for the draws. Enough to answer already: top up after the response.
      if (left < count) await run;
      else EdgeRuntime.waitUntil(run.then(() => undefined));
    }
  }

  const { data: picked, error } = await admin.rpc("past_question_pick", {
    p_user: user,
    p_exam: exam,
    p_subject: subject,
    p_years: years,
    p_exclude: exclude.length ? exclude : null,
    p_count: count,
  });
  if (error) {
    console.error("pick_failed", error.message);
    return json({ error: UNAVAILABLE, code: "unavailable" }, 503);
  }
  const rows = (picked ?? []) as { id: string; year: number; payload: Omit<Question, "id">; unseen_left: number }[];
  if (!rows.length) {
    if (state.down) return json({ error: UNAVAILABLE, code: "unavailable" }, 503);
    return json({ error: "No questions found for that choice. Try another year or subject.", code: "empty" }, 404);
  }

  // Passage questions of one passage sit together (in paper order) at the spot of the first of them; the
  // passage text is sent once in `passages`, keyed by the question's `group`.
  const passages: Record<string, string> = {};
  const items = rows.map((r) => {
    const { passage, group, ...rest } = r.payload;
    const q: Question = { ...rest, id: r.id, year: r.year };
    if (passage) {
      const g = `${r.year}-${group || r.id}`;
      q.group = g;
      passages[g] = passage;
    }
    return q;
  });
  const questions: Question[] = [];
  const placed = new Set<string>();
  for (const q of items) {
    if (!q.group) {
      questions.push(q);
    } else if (!placed.has(q.group)) {
      placed.add(q.group);
      questions.push(...items.filter((x) => x.group === q.group).sort((a, b) => (a.number ?? 0) - (b.number ?? 0)));
    }
  }
  return json({
    questions,
    passages,
    pool: { unseen_left: Number(rows[0].unseen_left ?? 0), short: rows.length < count, requested: count },
  });
}

/* ------------------------------------------------------------------ entry */

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const body = (await req.json().catch(() => ({}))) as Json;
  const action = String(body.action ?? "");

  try {
    // DIAGNOSTIC-PROBE-START (removed after the first live test)
    if (action === "probe") {
      const { data: t } = await admin.from("internal_secrets").select("value").eq("key", "past_questions_diag_token").maybeSingle();
      if (!t?.value || req.headers.get("x-pq-token") !== t.value) return json({ error: "Forbidden" }, 403);
      const path = String(body.path ?? "");
      if (!/^\/(subjects|questions|metrics)(\/[A-Za-z0-9_-]+){0,2}$/.test(path)) return json({ error: "bad path" }, 400);
      const key = await apiKey(admin);
      const url = new URL(BASE + path);
      for (const [k, v] of Object.entries((body.params ?? {}) as Record<string, string>)) url.searchParams.set(k, String(v));
      const res = await fetch(url, { headers: { "X-API-Key": key, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
      const text = await res.text();
      const hdr: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        if (/^(x-ratelimit|x-credits|retry-after|content-type)/.test(k)) hdr[k] = v;
      });
      return json({ status: res.status, headers: hdr, body: text.slice(0, Number(body.max ?? 6000)).split(key).join("[key]") });
    }
    // DIAGNOSTIC-PROBE-END

    const user = await signedIn(req);
    if (!user) return json({ error: "Sign in first.", code: "auth" }, 401);

    if (action === "meta") return await meta(admin);
    if (action === "years") return await yearsAction(admin, String(body.exam ?? "").toLowerCase(), String(body.subject ?? "").toLowerCase());
    if (action === "fetch") return await fetchAction(admin, user.id, body);
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    if (e instanceof Upstream) {
      return json({ error: UNAVAILABLE, code: "unavailable" }, 503);
    }
    console.error("past_questions_failed", e instanceof Error ? e.message : String(e));
    return json({ error: UNAVAILABLE, code: "unavailable" }, 503);
  }
});
