import { rpc } from "@/src/lib/community";
import { supabase } from "@/src/lib/supabase";

export type GroupMember = {
  user_id: string;
  role: string | null;
  joined_at: string | null;
  name: string;
  avatar_url: string | null;
};

export type ChatInfo = {
  id: string;
  kind: string;
  name: string | null;
  description: string | null;
  avatar_url: string | null;
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
  send_policy: "all" | "admins" | null;
  my_role: string | null;
  muted: boolean;
  member_count: number;
  members: GroupMember[];
  media: { images: number; videos: number; audio: number; files: number; total: number };
  recent_media: { path: string; kind: "image" | "video" }[];
  starred: number;
};

export type CommonGroup = { id: string; name: string; avatar_url: string | null; members: number };

export type SpaceSession = { id: string; title: string | null; mode: "voice" | "video"; at: string; status: "scheduled" | "live" };

export type ClassRole = "lecturer" | "co_lecturer" | "ta" | "class_rep" | "assistant_rep" | "student";

export type ClassSpace = {
  type: "class";
  id: string;
  course_code: string;
  course_title: string | null;
  level: string | null;
  semester: string | null;
  academic_session: string | null;
  department: string | null;
  school: string | null;
  is_active: boolean;
  join_code: string | null;
  my_role: ClassRole;
  enrolled: number;
  team: { user_id: string; role: ClassRole; name: string; avatar_url: string | null }[];
  timetable: { day: number; start: string; end: string; venue: string | null }[];
  next_session: SpaceSession | null;
  counts: { announcements: number; materials: number; assignments_open: number; past_questions: number };
};

export type RoomSpace = {
  type: "room";
  id: string;
  title: string;
  summary: string | null;
  cover_url: string | null;
  category: string;
  subject: string | null;
  level: string | null;
  format: "live" | "chat_only" | "mixed";
  billing: "free" | "monthly";
  price: number;
  capacity: number | null;
  status: "draft" | "published" | "paused" | "closed";
  member_count: number;
  rating_avg: number;
  rating_count: number;
  chat_policy: "all" | "admins";
  invite_code: string | null;
  my_role: "owner" | "admin" | "member";
  tutor: { id: string; name: string; logo_url: string | null; slug: string | null; verified: boolean; tutor_level: string | null } | null;
  admins: string[];
  renews_at: string | null;
  next_session: SpaceSession | null;
};

export type SpaceInfo = ClassSpace | RoomSpace;

export const loadSpaceInfo = (id: string) => rpc<SpaceInfo | null>("space_info", { p_conversation: id });

export const CLASS_ROLE_LABEL: Record<ClassRole, string> = {
  lecturer: "Lecturer",
  co_lecturer: "Co-lecturer",
  ta: "TA",
  class_rep: "Class rep",
  assistant_rep: "Asst. rep",
  student: "",
};

export const ROOM_CATEGORY_LABEL: Record<string, string> = {
  exam_prep: "Exam prep",
  course: "Course",
  skill: "Skill",
  language: "Language",
  career: "Career",
  other: "Other",
};

export const loadChatInfo = (id: string) => rpc<ChatInfo | null>("group_info", { p_conversation: id });

export const groupsInCommon = (userId: string) => rpc<CommonGroup[]>("groups_in_common", { p_user: userId });

export const updateGroup = (
  id: string,
  patch: { name?: string; description?: string; avatarUrl?: string; sendPolicy?: "all" | "admins" },
) =>
  rpc("group_update", {
    p_conversation: id,
    p_name: patch.name ?? null,
    p_description: patch.description ?? null,
    p_avatar_url: patch.avatarUrl ?? null,
    p_send_policy: patch.sendPolicy ?? null,
  });

export const addGroupMembers = (id: string, users: string[]) =>
  rpc<number>("group_add_members", { p_conversation: id, p_users: users });

export const setGroupAdmin = (id: string, user: string, admin: boolean) =>
  rpc("group_set_admin", { p_conversation: id, p_user: user, p_admin: admin });

export const removeGroupMember = (id: string, user: string) =>
  rpc("group_remove_member", { p_conversation: id, p_user: user });

export const leaveGroup = (id: string) => rpc("leave_group", { p_conversation: id });

export async function setMuted(conversationId: string, userId: string, muted: boolean) {
  await supabase.from("conversation_participants").update({ muted }).eq("conversation_id", conversationId).eq("user_id", userId);
}

export function memberLabel(role: string | null | undefined) {
  if (role === "admin") return "Group admin";
  if (role === "owner_business") return "Business";
  return "";
}

export function formatDay(iso: string | null | undefined) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
}
