import AsyncStorage from "@react-native-async-storage/async-storage";
import { isNetworkError } from "@/src/lib/offline";
import { supabase } from "@/src/lib/supabase";

/** Real past questions (ALOC) served by the `past-questions` edge function. */

export type PQExam = {
  key: string;
  label: string;
  subjects: PQSubject[];
};

export type PQSubject = {
  key: string;
  label: string;
  aliases: string[];
  min: number | null;
  max: number | null;
};

export type PQQuestion = {
  id: string;
  exam: string;
  subject: string;
  year: number;
  number?: number;
  section?: string;
  group?: string;
  topic?: string;
  question: string;
  options: Record<string, string>;
  image?: string;
  answer: string;
  solution?: string;
};

export type PQYear = "all" | "random" | number;
export type PQMode = "practice" | "timed";

export type PQSession = {
  v: 1;
  exam: string;
  subject: string;
  subjectLabel: string;
  year: PQYear;
  count: number;
  mode: PQMode;
  questions: PQQuestion[];
  passages: Record<string, string>;
  picks: Record<string, string>;
  flags: string[];
  idx: number;
  startedAt: number;
  /** Timed mode: when the paper ends (ms since epoch). */
  deadline: number | null;
};

export class PQError extends Error {
  code: string;
  offline: boolean;
  constructor(message: string, code = "unavailable", offline = false) {
    super(message);
    this.code = code;
    this.offline = offline;
  }
}

export const OFFLINE_MESSAGE = "You're offline. Past questions need a connection to load.";

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("past-questions", { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try {
        const j = (await ctx.json()) as { error?: string; code?: string };
        throw new PQError(j.error || "Past questions are unavailable right now. Try again shortly.", j.code || "unavailable");
      } catch (e) {
        if (e instanceof PQError) throw e;
      }
    }
    if (isNetworkError(error)) throw new PQError(OFFLINE_MESSAGE, "offline", true);
    throw new PQError("Past questions are unavailable right now. Try again shortly.");
  }
  return data as T;
}

const META_KEY = "pq:meta:v1";

export async function loadMeta(): Promise<{ exams: PQExam[]; offline: boolean }> {
  try {
    const out = await invoke<{ exams: PQExam[] }>({ action: "meta" });
    const exams = (out.exams ?? []).map((e) => ({
      ...e,
      subjects: e.subjects.map((s) => ({ ...s, aliases: s.aliases ?? [] })),
    }));
    void AsyncStorage.setItem(META_KEY, JSON.stringify(exams)).catch(() => undefined);
    return { exams, offline: false };
  } catch (e) {
    const raw = await AsyncStorage.getItem(META_KEY).catch(() => null);
    if (raw) {
      try {
        return { exams: JSON.parse(raw) as PQExam[], offline: true };
      } catch {
        /* fall through */
      }
    }
    throw e;
  }
}

const yearsMemo = new Map<string, { year: number; count: number }[]>();

export async function loadYears(exam: string, subject: string) {
  const k = `${exam}:${subject}`;
  const hit = yearsMemo.get(k);
  if (hit) return hit;
  const out = await invoke<{ years: { year: number; count: number }[] }>({ action: "years", exam, subject });
  yearsMemo.set(k, out.years ?? []);
  return out.years ?? [];
}

export async function fetchQuestions(args: {
  exam: string;
  subject: string;
  year: PQYear;
  count: number;
  mode: PQMode;
  exclude?: string[];
}) {
  const out = await invoke<{
    questions: PQQuestion[];
    passages?: Record<string, string>;
    pool?: { unseen_left: number; short: boolean; requested: number };
  }>({
    action: "fetch",
    exam: args.exam,
    subject: args.subject,
    year: args.year,
    count: args.count,
    mode: args.mode,
    exclude_ids: args.exclude?.slice(0, 200),
  });
  return { questions: out.questions ?? [], passages: out.passages ?? {}, short: !!out.pool?.short };
}

/* ------------------------------------------------------------------ subject matching */

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** True when a subject the student picked in their exam goals (e.g. "Financial Accounting") is this ALOC subject. */
export function subjectMatches(goal: string, s: PQSubject) {
  const g = norm(goal);
  if (!g) return false;
  return g === s.key || g === norm(s.label) || s.aliases.some((a) => a === g);
}

/* ------------------------------------------------------------------ in-progress attempt */

const sessionKey = (uid: string) => `pq:session:v1:${uid}`;

export async function saveSession(uid: string, s: PQSession) {
  try {
    await AsyncStorage.setItem(sessionKey(uid), JSON.stringify(s));
  } catch {
    /* best effort */
  }
}

export async function loadSession(uid: string): Promise<PQSession | null> {
  try {
    const raw = await AsyncStorage.getItem(sessionKey(uid));
    if (!raw) return null;
    const s = JSON.parse(raw) as PQSession;
    if (s?.v !== 1 || !Array.isArray(s.questions) || !s.questions.length) return null;
    // A paper started more than a day ago is stale.
    if (Date.now() - s.startedAt > 24 * 3600_000) return null;
    return s;
  } catch {
    return null;
  }
}

export async function clearSession(uid: string) {
  await AsyncStorage.removeItem(sessionKey(uid)).catch(() => undefined);
}

/* ------------------------------------------------------------------ attempts */

export type PQAnswerItem = {
  id: string;
  y: number;
  n?: number;
  t?: string;
  q: string;
  o: Record<string, string>;
  a: string;
  p: string | null;
  f?: boolean;
  s?: string;
  g?: string;
  /** Passage text, stored once on the first question of its group. */
  ps?: string;
  img?: string;
  sol?: string;
};

export type PQAttempt = {
  id: string;
  exam: string;
  subject: string;
  year: number | null;
  mode: PQMode;
  score: number;
  total: number;
  duration_s: number;
  created_at: string;
  answers?: PQAnswerItem[];
};

export function buildAnswerItems(session: PQSession): PQAnswerItem[] {
  const seenGroup = new Set<string>();
  return session.questions.map((q) => {
    const item: PQAnswerItem = {
      id: q.id,
      y: q.year,
      q: q.question,
      o: q.options,
      a: q.answer,
      p: session.picks[q.id] ?? null,
    };
    if (q.number) item.n = q.number;
    if (q.topic) item.t = q.topic;
    if (session.flags.includes(q.id)) item.f = true;
    if (q.section) item.s = q.section;
    if (q.image) item.img = q.image;
    if (q.solution) item.sol = q.solution;
    if (q.group) {
      item.g = q.group;
      if (!seenGroup.has(q.group) && session.passages[q.group]) {
        item.ps = session.passages[q.group];
        seenGroup.add(q.group);
      }
    }
    return item;
  });
}

/** Attempts that could not be saved (offline) wait here and are sent next time the picker opens. */
const pendingKey = (uid: string) => `pq:pending:v1:${uid}`;

type NewAttempt = Omit<PQAttempt, "id" | "created_at" | "answers"> & { answers: PQAnswerItem[] };

export async function insertAttempt(row: NewAttempt) {
  const { error } = await supabase.from("past_question_attempts").insert(row);
  return error;
}

export async function queueAttempt(uid: string, row: NewAttempt) {
  try {
    const raw = await AsyncStorage.getItem(pendingKey(uid));
    const list = raw ? (JSON.parse(raw) as NewAttempt[]) : [];
    list.push(row);
    await AsyncStorage.setItem(pendingKey(uid), JSON.stringify(list.slice(-10)));
  } catch {
    /* best effort */
  }
}

export async function flushAttempts(uid: string) {
  try {
    const raw = await AsyncStorage.getItem(pendingKey(uid));
    if (!raw) return;
    const list = JSON.parse(raw) as NewAttempt[];
    const left: NewAttempt[] = [];
    for (const row of list) {
      const err = await insertAttempt(row);
      if (err && isNetworkError(err)) left.push(row);
    }
    if (left.length) await AsyncStorage.setItem(pendingKey(uid), JSON.stringify(left));
    else await AsyncStorage.removeItem(pendingKey(uid));
  } catch {
    /* try again next time */
  }
}

/** "english-language" -> "English Language" for history rows (the picker has proper labels while online). */
export function prettySubject(key: string) {
  return key
    .split("-")
    .map((w) => (["in", "of", "and"].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

export const examShort = (label: string) => label.split(" ")[0];

export function formatClock(totalSeconds: number) {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export const pct = (score: number, total: number) => (total > 0 ? Math.round((score / total) * 100) : 0);
