import { supabase } from "@/src/lib/supabase";
import type { PickedFile } from "@/src/lib/chat-media";
import { isFullUrl, uploadLocalFile } from "@/src/lib/upload";

/* ------------------------------ helpers ------------------------------ */

export async function rpc<T = unknown>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args ?? {});
  if (error) throw new Error(error.message || "Something went wrong");
  return data as T;
}

export function errorText(e: unknown, fallback = "Something went wrong. Try again.") {
  if (e instanceof Error && e.message) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return fallback;
}

export function timeAgo(iso: string | null | undefined) {
  if (!iso) return "";
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

export function formatWhen(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  const tomorrow = new Date(today.getTime() + 86400000).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" });
  if (same) return `Today, ${time}`;
  if (tomorrow) return `Tomorrow, ${time}`;
  return `${d.toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function naira(n: number | string | null | undefined) {
  const v = Number(n ?? 0);
  return `₦${v.toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
}

function uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function extOf(name: string, mime: string) {
  const fromName = name.includes(".") ? name.split(".").pop() : "";
  if (fromName && fromName.length <= 5) return fromName.toLowerCase();
  const fromMime = mime.split("/")[1];
  return (fromMime || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 5).toLowerCase() || "bin";
}

/** Uploads one picked file to `<folder>/<random>.<ext>` and returns the path. */
export async function uploadPicked(bucket: string, folder: string, f: PickedFile) {
  const path = `${folder}/${uuid()}.${extOf(f.name, f.mime)}`;
  return uploadLocalFile(bucket, path, f.uri, f.mime);
}

export function publicMediaUrl(bucket: string, path: string | null | undefined) {
  if (!path) return null;
  if (isFullUrl(path)) return path;
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

export async function signedFileUrl(bucket: string, path: string) {
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

/* ------------------------------ rooms ------------------------------ */

export const ROOM_CATEGORIES = [
  { value: "all", label: "All" },
  { value: "exam_prep", label: "Exam prep" },
  { value: "course", label: "Courses" },
  { value: "skill", label: "Skills" },
  { value: "language", label: "Languages" },
  { value: "career", label: "Career" },
  { value: "other", label: "Other" },
];

export const ROOM_SECTIONS = [
  { value: "all", label: "All" },
  { value: "for_you", label: "For you" },
  { value: "featured", label: "Featured" },
  { value: "popular", label: "Popular" },
  { value: "new", label: "New" },
  { value: "free", label: "Free" },
  { value: "mine", label: "My rooms" },
];

export type RoomCard = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  cover_url: string | null;
  category: string;
  subject: string | null;
  price: number;
  billing: "free" | "monthly";
  member_count: number;
  capacity: number | null;
  rating_avg: number;
  rating_count: number;
  tutor_name: string;
  tutor_logo: string | null;
  verification_level: string | null;
  featured: boolean;
  audience_type: string;
  joined: boolean;
  full: boolean;
  next_session: string | null;
  created_at: string;
};

export type RoomDetail = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  description: string;
  cover_url: string | null;
  category: string;
  subject: string | null;
  topics: string[];
  format: string;
  audience_type: string;
  level: string | null;
  billing: "free" | "monthly";
  price: number;
  capacity: number | null;
  member_count: number;
  rating_avg: number;
  rating_count: number;
  rules: string;
  chat_policy: "all" | "admins";
  files_policy: "all" | "admins";
  status: string;
  paused_reason: string | null;
  members_can_group: boolean;
  invite_code: string | null;
  conversation_id: string | null;
  full: boolean;
  tutor: { id: string; name: string; logo: string | null; level: string; verification: string | null };
  me: {
    status: "none" | "active" | "waitlist" | "left" | "removed" | "banned" | "expired";
    role: "owner" | "admin" | "member" | null;
    joined_at: string | null;
    auto_renew: boolean | null;
    period_end: string | null;
    sub_status?: "active" | "past_due" | null;
    can_refund: boolean;
    offer_until?: string | null;
    waitlist_position?: number | null;
    refund_hours?: number;
    attended: boolean;
    reviewed: boolean;
  };
  can_manage: boolean;
  problem: string | null;
  schedule: { id: string; title: string; weekday: number | null; on_date: string | null; start_time: string; duration_min: number; mode: "voice" | "video" }[];
};

export type RoomSession = {
  id: string;
  room_id: string;
  title: string;
  mode: "voice" | "video";
  scheduled_at: string;
  ends_at: string;
  status: "scheduled" | "live" | "ended" | "cancelled";
  notes: string | null;
};

export const categoryLabel = (c: string) => ROOM_CATEGORIES.find((x) => x.value === c)?.label ?? c;

export const levelLabel = (l: string | null | undefined) =>
  l === "top" ? "Top tutor" : l === "trusted" ? "Trusted tutor" : l === "verified" ? "Verified tutor" : null;

/* ------------------------------ social ------------------------------ */

export type Author = {
  id: string;
  name: string;
  label: string | null;
  handle: string | null;
  headline: string | null;
  avatar_url: string | null;
};

export type PostMedia = { kind: "image" | "video"; path: string; width: number | null; height: number | null; duration_ms: number | null };

export type Post = {
  id: string;
  kind: "post" | "reply" | "quote" | "repost";
  body: string;
  created_at: string;
  edited_at: string | null;
  parent_id: string | null;
  root_id: string | null;
  audience: "public" | "school" | "followers";
  reply_policy: string;
  is_official: boolean;
  status: string;
  like_count: number;
  reply_count: number;
  repost_count: number;
  quote_count: number;
  bookmark_count: number;
  view_count: number;
  hashtags: string[];
  author: Author;
  liked: boolean;
  bookmarked: boolean;
  reposted: boolean;
  media: PostMedia[];
  inner: Post | null;
};

export type ProfileLink = { label: string; url: string };

export type Person = {
  id: string;
  handle: string | null;
  name: string;
  avatar_url: string | null;
  banner_url?: string | null;
  label: string | null;
  headline: string;
  bio: string;
  interests: string[];
  links?: ProfileLink[];
  hometown?: string | null;
  school: string | null;
  department: string | null;
  faculty?: string | null;
  programme?: string | null;
  level?: string | null;
  relationship?: string | null;
  verified_student?: boolean;
  joined_at?: string | null;
  connections_count?: number;
  followers_count: number;
  following_count: number;
  posts_count: number;
  following: boolean;
  follows_me: boolean;
  connection: "pending" | "accepted" | "declined" | null;
  connection_requested_by_me: boolean;
  can_message: "ok" | "request" | "blocked";
  muted: boolean;
  is_me: boolean;
  badges?: { kind: string; label: string; detail: string | null }[];
  roles?: {
    is_lecturer?: boolean;
    is_authority?: boolean;
    has_office?: boolean;
    tutor_business_id?: string | null;
  };
  mutual_groups?: { id: string; name: string; avatar_url: string | null; members: number }[];
  mutual_classes?: { id: string; course_code: string; course_title: string }[];
  privacy?: {
    who_can_message: "everyone" | "connections" | "nobody";
    profile_visibility: "public" | "school" | "connections";
    show_school: boolean;
    searchable: boolean;
    read_receipts: boolean;
    show_online: boolean;
  };
};

export const REPLY_POLICIES = [
  { value: "everyone", label: "Everyone" },
  { value: "followers", label: "People I follow" },
  { value: "connections", label: "My connections" },
  { value: "mentioned", label: "Only people I mention" },
  { value: "nobody", label: "Nobody" },
];

/* ------------------------------ AI ------------------------------ */

/** Older function versions appended codes like "(model_401)" to messages; students never need them. */
function aiMessage(raw: string) {
  return raw.replace(/\s*\((?:model|provider|gemini|groq|openai|openrouter)_[\w-]*\)\s*$/i, "").trim() || "The AI is not available right now. Try again soon.";
}

export async function callAi<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("campus-ai", { body });
  if (error) {
    // The function sends { error } with a readable message; the client wraps it.
    let message = "The AI is not available right now. Try again soon.";
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") {
        const j = await ctx.json();
        if (j?.error) message = String(j.error);
      }
    } catch {
      /* keep default */
    }
    throw new Error(aiMessage(message));
  }
  if (data && typeof data === "object" && "error" in data && (data as { error?: string }).error) {
    throw new Error(aiMessage(String((data as { error: string }).error)));
  }
  return data as T;
}

/* ------------------------------ feed ------------------------------ */

export type FeedKind = "for_you" | "following" | "school" | "official" | "bookmarks";

export const AUDIENCES = [
  { value: "public", label: "Everyone" },
  { value: "school", label: "My school" },
  { value: "followers", label: "My followers" },
];

export const audienceLabel = (a: string) => AUDIENCES.find((x) => x.value === a)?.label ?? "Everyone";

export const REPORT_REASONS = [
  { value: "spam", label: "Spam" },
  { value: "harassment", label: "Bullying or harassment" },
  { value: "abuse", label: "Hate or abuse" },
  { value: "scam", label: "Scam or fake" },
  { value: "adult", label: "Nudity or sexual content" },
  { value: "misinformation", label: "False information" },
  { value: "other", label: "Something else" },
];

export type SocialContext = {
  institution_id: string | null;
  school_name: string | null;
  space: "main" | "prep";
  can_post_official: boolean;
  official_institution_id: string | null;
  posting_enabled: boolean;
  require_approval: boolean;
  restricted_until: string | null;
};

let contextCache: { key: string; at: number; value: Promise<SocialContext> } | null = null;

/** Who I am in the community (school, posting rules). Cached for a few minutes. */
export function socialContext(userId: string, force = false): Promise<SocialContext> {
  if (!force && contextCache && contextCache.key === userId && Date.now() - contextCache.at < 5 * 60_000) return contextCache.value;
  const value = rpc<SocialContext>("social_context");
  contextCache = { key: userId, at: Date.now(), value };
  value.catch(() => {
    if (contextCache?.value === value) contextCache = null;
  });
  return value;
}

export function forgetSocialContext() {
  contextCache = null;
}

export type FeedEvent = { type: "created"; post: Post } | { type: "changed"; post: Post } | { type: "removed"; id: string };

const feedListeners = new Set<(e: FeedEvent) => void>();

/** Lets every open feed react to a new, edited or deleted post. */
export function onFeedEvent(fn: (e: FeedEvent) => void) {
  feedListeners.add(fn);
  return () => {
    feedListeners.delete(fn);
  };
}

export function emitFeedEvent(e: FeedEvent) {
  feedListeners.forEach((fn) => fn(e));
}

export const EDIT_WINDOW_MS = 30 * 60_000;

export function canEditPost(p: Post, me: string | null | undefined) {
  return !!me && p.author.id === me && p.kind !== "repost" && p.status !== "removed" && Date.now() - new Date(p.created_at).getTime() < EDIT_WINDOW_MS;
}

export function compactCount(n: number) {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`;
}

/** Exact @handle lookup; null when the profile isn't reachable. */
export function profileIdByHandle(handle: string) {
  return rpc<string | null>("profile_id_by_handle", { p_handle: handle });
}

export const ROOM_PRICES = [
  { value: "any", label: "All prices" },
  { value: "free", label: "Free" },
  { value: "paid", label: "Paid" },
];
