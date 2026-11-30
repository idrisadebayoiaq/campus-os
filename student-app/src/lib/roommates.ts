import type { Ionicons } from "@expo/vector-icons";
import { rpc } from "@/src/lib/community";

export type Icon = keyof typeof Ionicons.glyphMap;
export type Traits = Record<string, string>;

export type TraitDef = {
  key: string;
  icon: Icon;
  label: string;
  own: { value: string; label: string }[];
  want: { value: string; label: string }[];
};

/** Lifestyle traits. `own` = how I am, `want` = what I ask of a room-mate ("any" = don't mind). */
export const TRAITS: TraitDef[] = [
  {
    key: "smoking",
    icon: "flame-outline",
    label: "Smoking",
    own: [
      { value: "no", label: "Non-smoker" },
      { value: "yes", label: "Smoker" },
    ],
    want: [
      { value: "any", label: "Any" },
      { value: "no", label: "Non-smoker" },
    ],
  },
  {
    key: "pets",
    icon: "paw-outline",
    label: "Pets",
    own: [
      { value: "no", label: "No pets" },
      { value: "yes", label: "Has pets" },
    ],
    want: [
      { value: "any", label: "Any" },
      { value: "no", label: "No pets" },
    ],
  },
  {
    key: "clean",
    icon: "sparkles-outline",
    label: "Tidiness",
    own: [
      { value: "neat", label: "Neat" },
      { value: "relaxed", label: "Relaxed" },
    ],
    want: [
      { value: "any", label: "Any" },
      { value: "neat", label: "Neat" },
      { value: "relaxed", label: "Relaxed" },
    ],
  },
  {
    key: "sleep",
    icon: "moon-outline",
    label: "Sleep",
    own: [
      { value: "early", label: "Early bird" },
      { value: "night", label: "Night owl" },
    ],
    want: [
      { value: "any", label: "Any" },
      { value: "early", label: "Early bird" },
      { value: "night", label: "Night owl" },
    ],
  },
  {
    key: "visitors",
    icon: "people-outline",
    label: "Visitors",
    own: [
      { value: "rarely", label: "Few" },
      { value: "sometimes", label: "Some" },
      { value: "often", label: "Many" },
    ],
    want: [
      { value: "any", label: "Any" },
      { value: "rarely", label: "Few" },
      { value: "sometimes", label: "Some" },
    ],
  },
  {
    key: "study",
    icon: "book-outline",
    label: "Study",
    own: [
      { value: "quiet", label: "Quiet" },
      { value: "social", label: "Group" },
    ],
    want: [
      { value: "any", label: "Any" },
      { value: "quiet", label: "Quiet" },
      { value: "social", label: "Group" },
    ],
  },
  {
    key: "faith",
    icon: "heart-outline",
    label: "Faith",
    own: [
      { value: "christian", label: "Christian" },
      { value: "muslim", label: "Muslim" },
      { value: "other", label: "Other" },
    ],
    want: [
      { value: "any", label: "Any" },
      { value: "same", label: "Same as me" },
    ],
  },
];

export const GENDERS = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
  { value: "other", label: "Other" },
];

export const GENDER_PREFS = [
  { value: "any", label: "Anyone" },
  { value: "male", label: "Male only" },
  { value: "female", label: "Female only" },
];

export function traitLabel(key: string, value: string | undefined, want = false) {
  const def = TRAITS.find((t) => t.key === key);
  const opt = (want ? def?.want : def?.own)?.find((o) => o.value === value);
  return opt?.label ?? value ?? "";
}

export type RoommateCard = {
  id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
  level: string | null;
  department: string | null;
  area: string | null;
  budget_min: number | null;
  budget_max: number | null;
  move_in: string | null;
  gender: string;
  gender_pref: string;
  level_pref: string;
  dept_pref: string;
  traits: Traits;
  criteria: Traits;
  note: string | null;
  created_at: string;
  match_pct: number | null;
  my_interest: string | null;
};

export type RoommateMine = {
  id: string;
  area: string | null;
  budget_min: number | null;
  budget_max: number | null;
  move_in: string | null;
  gender: string;
  gender_pref: string;
  level_pref: string;
  dept_pref: string;
  level: string | null;
  department: string | null;
  traits: Traits;
  criteria: Traits;
};

export type RoommateDetail = {
  id: string;
  status: "open" | "found" | "closed";
  is_mine: boolean;
  expired: boolean;
  area: string | null;
  budget_min: number | null;
  budget_max: number | null;
  move_in: string | null;
  gender: string;
  gender_pref: string;
  level_pref: string;
  dept_pref: string;
  traits: Traits;
  criteria: Traits;
  note: string | null;
  created_at: string;
  poster: { id: string; name: string; avatar_url: string | null; level: string | null; department: string | null; campus: string | null };
  match_pct: number | null;
  mine: RoommateMine | null;
  interest: { id: string; status: "pending" | "accepted" | "declined"; message: string | null; conversation_id: string | null } | null;
  incoming_pending: number | null;
};

export type Incoming = {
  interest_id: string;
  post_id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
  level: string | null;
  department: string | null;
  message: string | null;
  status: "pending" | "accepted" | "declined";
  created_at: string;
  conversation_id: string | null;
  match_pct: number | null;
};

export type MyInterest = {
  interest_id: string;
  post_id: string;
  post_status: string;
  poster_id: string;
  name: string;
  avatar_url: string | null;
  area: string | null;
  budget_min: number | null;
  budget_max: number | null;
  status: "pending" | "accepted" | "declined";
  message: string | null;
  created_at: string;
  responded_at: string | null;
  conversation_id: string | null;
};

export type RoommateSummary = { has_post: boolean; nearby: number; pending: number };

export type PostInput = {
  area: string | null;
  budget_min: number | null;
  budget_max: number | null;
  move_in: string | null;
  gender: string;
  gender_pref: string;
  level_pref: string;
  dept_pref: string;
  traits: Traits;
  criteria: Traits;
  note: string | null;
};

const k = (n: number) => `₦${Math.round(n / 1000)}k`;

export function budgetText(min: number | null, max: number | null) {
  if (min == null && max == null) return "";
  if (min == null) return `Up to ${k(max as number)}`;
  if (max == null) return `From ${k(min)}`;
  return `${k(min)}–${k(max)}`;
}

export function moveInText(iso: string | null) {
  if (!iso) return "Flexible";
  return new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

export function saveRoommatePost(p: PostInput) {
  return rpc<string>("save_roommate_post", {
    p_area: p.area,
    p_budget_min: p.budget_min,
    p_budget_max: p.budget_max,
    p_move_in: p.move_in,
    p_gender: p.gender,
    p_gender_pref: p.gender_pref,
    p_level_pref: p.level_pref,
    p_dept_pref: p.dept_pref,
    p_traits: p.traits,
    p_criteria: p.criteria,
    p_note: p.note,
  });
}

export const roommateFeed = (args: { area?: string; gender?: string; budget?: number | null; sort?: string }) =>
  rpc<RoommateCard[]>("roommate_feed", {
    p_area: args.area || null,
    p_gender: args.gender || null,
    p_budget_max: args.budget ?? null,
    p_sort: args.sort || "match",
    p_limit: 40,
  });

export const roommateDetail = (id: string) => rpc<RoommateDetail>("roommate_post_detail", { p_id: id });
export const roommateSummary = () => rpc<RoommateSummary>("roommate_summary");
export const roommateIncoming = () => rpc<Incoming[]>("roommate_incoming");
export const roommateMyInterests = () => rpc<MyInterest[]>("roommate_my_interests");
export const roommateInterest = (id: string, message?: string) =>
  rpc<string>("roommate_express_interest", { p_id: id, p_message: message || null });
export const roommateRespond = (interest: string, accept: boolean) =>
  rpc<string | null>("roommate_respond_interest", { p_interest: interest, p_accept: accept });
export const roommateChat = (id: string) => rpc<string>("roommate_chat", { p_id: id });
export const closeRoommatePost = (id: string, found: boolean) =>
  rpc<null>("close_roommate_post", { p_id: id, p_found: found });

/** Does `theirs` satisfy what `want` asks for? null = nothing asked. */
export function fits(key: string, want: Traits | undefined, mine: Traits | undefined, theirs: Traits | undefined) {
  const v = want?.[key];
  if (!v || v === "any") return null;
  const t = theirs?.[key];
  if (!t) return null;
  if (key === "faith") return !!mine?.faith && mine.faith === t;
  return t === v;
}
