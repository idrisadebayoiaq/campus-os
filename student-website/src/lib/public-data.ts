import { createClient } from "@supabase/supabase-js";
import { cacheLife } from "next/cache";

/** Read-only, no-sign-in data for the share pages. Cached for a few minutes. */
function anon() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type PublicPost = {
  id: string;
  body: string;
  created_at: string;
  like_count: number;
  reply_count: number;
  author: { name: string; handle: string | null; avatar_url: string | null };
  media: { kind: "image" | "video" | "audio" | "file"; path: string }[];
};

export type PublicRoom = {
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
  rating_avg: number;
  rating_count: number;
  tutor: string;
  tutor_logo: string | null;
  invite_code: string;
  audience_type: string;
};

export type PublicProfile = {
  handle: string;
  name: string;
  avatar_url: string | null;
  banner_url: string | null;
  headline: string | null;
  bio: string | null;
  interests: string[];
  links: { label: string; url: string }[];
  school: string | null;
  department: string | null;
  badges: { kind: string; label: string; detail: string | null }[];
  followers_count: number;
  posts_count: number;
};

export async function getPublicPost(id: string): Promise<PublicPost | null> {
  "use cache";
  cacheLife("minutes");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await anon().rpc("public_post", { p_id: id });
  const post = (data as PublicPost | null) ?? null;
  if (!post) return null;
  return { ...post, author: { ...post.author, avatar_url: publicMediaUrl("avatars", post.author?.avatar_url) } };
}

export async function getPublicRoom(key: string): Promise<PublicRoom | null> {
  "use cache";
  cacheLife("minutes");
  if (!/^[a-z0-9-]{3,120}$/i.test(key)) return null;
  const { data } = await anon().rpc("public_room", { p_key: key });
  const room = (data as PublicRoom | null) ?? null;
  if (!room) return null;
  return {
    ...room,
    cover_url: publicMediaUrl("room-covers", room.cover_url),
    tutor_logo: publicMediaUrl("business-media", room.tutor_logo),
  };
}

export async function getPublicProfile(handle: string): Promise<PublicProfile | null> {
  "use cache";
  cacheLife("minutes");
  if (!/^[a-z0-9_.]{2,30}$/i.test(handle)) return null;
  const { data } = await anon().rpc("public_profile", { p_handle: handle });
  const profile = (data as PublicProfile | null) ?? null;
  if (!profile) return null;
  return {
    ...profile,
    avatar_url: publicMediaUrl("avatars", profile.avatar_url),
    banner_url: publicMediaUrl("avatars", profile.banner_url),
    interests: Array.isArray(profile.interests) ? profile.interests : [],
    links: Array.isArray(profile.links) ? profile.links : [],
    badges: Array.isArray(profile.badges) ? profile.badges : [],
  };
}

/** Media columns hold either a full URL (Cloudinary) or a path in a public Supabase bucket. */
export function publicMediaUrl(bucket: string, ref: string | null | undefined) {
  if (!ref) return null;
  if (/^https?:\/\//i.test(ref)) return ref;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${bucket}/${ref.replace(/^\/+/, "")}`;
}

export function postMediaUrl(path: string) {
  return publicMediaUrl("post-media", path) ?? "";
}

export const ROOM_CATEGORY_LABEL: Record<string, string> = {
  exam_prep: "Exam prep",
  course: "University course",
  skill: "Skill",
  language: "Language",
  career: "Career",
  other: "Other",
};

export function naira(n: number | string) {
  return `₦${Number(n).toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
}
