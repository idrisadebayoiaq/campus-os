import type { SupabaseClient } from "@supabase/supabase-js";

export const CATEGORIES = [
  { value: "exam_prep", label: "Exam prep (WAEC, JAMB, NECO)" },
  { value: "course", label: "University course" },
  { value: "skill", label: "Skill" },
  { value: "language", label: "Language" },
  { value: "career", label: "Career" },
  { value: "other", label: "Other" },
] as const;

export const AUDIENCES = [
  { value: "everyone", label: "Everyone on CampusOS" },
  { value: "school", label: "One school" },
  { value: "campus", label: "One campus" },
  { value: "department", label: "One department" },
  { value: "level", label: "One level in a school" },
  { value: "prep", label: "Exam-prep students only" },
] as const;

export const LEVELS = ["100", "200", "300", "400", "500", "600"];
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type RoomRow = {
  id: string;
  business_id: string;
  slug: string;
  invite_code: string;
  title: string;
  summary: string;
  description: string;
  cover_url: string | null;
  category: string;
  subject: string | null;
  topics: string[];
  format: string;
  audience_type: string;
  institution_id: string | null;
  campus_id: string | null;
  department_id: string | null;
  level: string | null;
  allow_prep: boolean;
  billing: "free" | "monthly";
  price: number;
  capacity: number | null;
  rules: string;
  chat_policy: "all" | "admins";
  files_policy: "all" | "admins";
  status: "draft" | "published" | "paused" | "closed";
  paused_reason: string | null;
  member_count: number;
  rating_avg: number;
  rating_count: number;
  members_can_group: boolean;
  featured_until: string | null;
  conversation_id: string | null;
  created_at: string;
};

export const ROOM_COLUMNS =
  "id, business_id, slug, invite_code, title, summary, description, cover_url, category, subject, topics, format, audience_type, institution_id, campus_id, department_id, level, allow_prep, billing, price, capacity, rules, chat_policy, files_policy, status, paused_reason, member_count, rating_avg, rating_count, members_can_group, featured_until, conversation_id, created_at";

export function naira(n: number | string | null | undefined) {
  return `₦${Number(n ?? 0).toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
}

export function when(iso: string | null | undefined) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function statusLabel(status: string, reason?: string | null) {
  if (status === "paused") return reason === "plan" ? "Paused: plan unpaid" : reason === "staff" ? "Paused by CampusOS" : "Paused";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

/** Readable message from a Supabase/Postgres error. */
export function messageOf(error: unknown, fallback = "Something went wrong. Try again.") {
  if (error && typeof error === "object" && "message" in error) {
    const m = String((error as { message?: unknown }).message ?? "");
    if (m) return m;
  }
  return fallback;
}

export async function rpc<T = unknown>(supabase: SupabaseClient, fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** The AI helper for tutors (quiz drafts from pasted notes). */
export async function draftQuizFromText(supabase: SupabaseClient, text: string, count: number) {
  const { data, error } = await supabase.functions.invoke("campus-ai", { body: { action: "quiz_from_text", text, count } });
  if (error) {
    let message = "The AI is not available right now.";
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") {
        const j = await ctx.json();
        if (j?.error) message = String(j.error);
      }
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(String(data.error));
  return data as { questions: DraftQuestion[] };
}

export type DraftQuestion = {
  kind: "mcq" | "multi" | "truefalse" | "short";
  body: string;
  options: { id: string; text: string }[];
  answer: string[];
  points: number;
  explanation: string;
};
