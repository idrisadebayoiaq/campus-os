import { rpc } from "@/src/lib/community";

export type DayHours = { open?: string; close?: string; closed?: boolean };
export type HoursRecord = Record<string, DayHours>;

export type BusinessPublicProfile = {
  id: string;
  slug: string | null;
  display_name: string;
  business_type: "food_vendor" | "housing_provider" | "campus_service" | "marketplace_seller" | "tutor" | string;
  bio: string | null;
  logo_url: string | null;
  cover_url: string | null;
  campus: {
    id: string;
    name: string;
    city: string | null;
    state: string | null;
    institution_name: string;
    institution_short_name: string | null;
  } | null;
  service_zones: string[];
  discovery_tags: string[];
  address_text: string | null;
  lat: number | null;
  lng: number | null;
  hours: HoursRecord;
  open_now: boolean;
  accepting_orders: boolean;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  show_phone_public: boolean;
  show_whatsapp_public: boolean;
  show_email_public: boolean;
  website_url: string | null;
  social_links: Record<string, string>;
  years_operating: string | null;
  pickup_available: boolean;
  delivery_note: string | null;
  delivery_zones: {
    id: string;
    label: string;
    radius_km: number | null;
    fee: number;
    min_order: number | null;
  }[];
  payment_methods: {
    accepts_card_wallet: boolean;
    cash_on_delivery: boolean;
    pay_in_escrow: boolean;
  };
  verification: {
    level: "basic" | "identity" | "cac" | string;
    label: string | null;
    cac_verified: boolean;
    tutor_level: string | null;
    endorsed: boolean;
    endorsements: { school: string; note: string | null }[];
    has_plan: boolean;
    plan_code?: string | null;
  };
  stats: {
    rating_avg: number | null;
    review_count: number;
    reviews_replied_count: number;
    reply_median_minutes: number | null;
    reply_sample: number;
    team_size: number;
    member_since: string;
    menu_count: number;
    specials_count: number;
    properties_count: number;
    units_count: number;
    listings_count: number;
    rooms_count: number;
  };
  gallery: { url: string; kind: string; caption: string | null }[];
  tutor_rooms: {
    id: string;
    slug: string;
    title: string;
    summary: string;
    category: string;
    subject: string | null;
    billing: "free" | "monthly";
    price: number;
    member_count: number;
    capacity: number | null;
    rating_avg: number;
    rating_count: number;
    cover_url: string | null;
    status: string;
  }[];
  reviews: {
    id: string;
    rating: number;
    comment: string | null;
    business_reply: string | null;
    replied_at: string | null;
    created_at: string;
  }[];
  setup_complete: boolean;
  is_operator: boolean;
};

export type LecturerCourse = {
  id: string;
  course_code: string;
  course_title: string;
  level: string | null;
  semester: string | null;
  academic_session: string | null;
  department: string | null;
  role: string;
  enrolled: number;
  is_enrolled: boolean;
};

export type OfficeHourSlot = {
  id: string;
  day_of_week: number | null;
  start_time: string;
  end_time: string;
  venue: string | null;
  notes: string | null;
  course_code: string | null;
};

export type LecturerPublicProfile = {
  id: string;
  name: string;
  avatar_url: string | null;
  handle: string | null;
  staff_title: string | null;
  status: string;
  verified: boolean;
  institution: { id: string; name: string; short_name: string | null } | null;
  department: { id: string; name: string; faculty: string | null } | null;
  campus: { id: string; name: string; city: string | null; state: string | null } | null;
  bio: string | null;
  qualifications: string | null;
  research_interests: string[];
  office_location: string | null;
  website_url: string | null;
  email: string | null;
  show_email_public: boolean;
  courses: LecturerCourse[];
  office_hours: OfficeHourSlot[];
  badges: { kind: string; label: string; detail: string | null }[];
  tutor_business: { id: string; display_name: string; tutor_level: string } | null;
  can_message: "ok" | "request" | "blocked";
  has_social: boolean;
  posts_count: number;
  member_since: string;
  is_me: boolean;
};

export type AuthorityPublicProfile = {
  id: string;
  name: string;
  avatar_url: string | null;
  handle: string | null;
  is_me: boolean;
  can_message: "ok" | "request" | "blocked";
  has_social: boolean;
  posts_count: number;
  badges: { kind: string; label: string; detail: string | null }[];
  authority: {
    title: string;
    institution_id: string;
    institution_name: string;
    institution_short_name: string | null;
    scope: "school" | "faculty" | "department" | string;
    scope_label: string | null;
    bio: string | null;
    responsibilities: string | null;
    office_location: string | null;
    office_hours: string | null;
    email: string | null;
    phone: string | null;
    show_email_public: boolean;
    show_phone_public: boolean;
    is_primary: boolean;
    since: string;
  } | null;
  offices: {
    id: string;
    office: string;
    title: string;
    scope: string;
    scope_label: string | null;
    institution_id: string;
    institution_name: string;
    institution_short_name: string | null;
    bio: string | null;
    responsibilities: string | null;
    term_starts_on: string;
    term_ends_on: string | null;
  }[];
  class_reps: {
    class_id: string;
    role: string;
    course_code: string;
    course_title: string;
    level: string | null;
    department: string | null;
    institution_name: string;
    term_ends_on: string | null;
    is_enrolled: boolean;
  }[];
  announcements: {
    id: string;
    title: string;
    body: string;
    scope: string;
    author_label: string | null;
    created_at: string;
  }[];
  bio: string | null;
};

export type CampusAuthorities = {
  officials: {
    user_id: string;
    name: string;
    avatar_url: string | null;
    title: string;
    scope_label: string | null;
    office_location: string | null;
    is_primary: boolean;
  }[];
  student_leaders: {
    user_id: string;
    name: string;
    avatar_url: string | null;
    title: string;
    scope: string;
    scope_label: string | null;
  }[];
};

export function loadBusinessProfile(id: string) {
  return rpc<BusinessPublicProfile | null>("business_public_profile", { p_business: id });
}

export function loadLecturerProfile(userId: string) {
  return rpc<LecturerPublicProfile | null>("lecturer_public_profile", { p_user: userId });
}

export function loadAuthorityProfile(userId: string) {
  return rpc<AuthorityPublicProfile | null>("authority_public_profile", { p_user: userId });
}

export function loadCampusAuthorities(institutionId?: string | null) {
  return rpc<CampusAuthorities>("campus_authorities", { p_institution: institutionId ?? null });
}

export function normalizeUrl(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) return t;
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(t)) return `https://${t}`;
  return null;
}

export function socialLinkUrl(platform: string, raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) return t;
  const clean = t.replace(/^@/, "");
  const p = platform.toLowerCase();
  if (p === "instagram") return `https://instagram.com/${clean}`;
  if (p === "x" || p === "twitter") return `https://x.com/${clean}`;
  if (p === "tiktok") return `https://tiktok.com/@${clean}`;
  if (p === "linkedin") return `https://linkedin.com/in/${clean}`;
  if (p === "facebook") return `https://facebook.com/${clean}`;
  return normalizeUrl(t);
}

export function formatMemberSince(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-NG", { month: "short", year: "numeric" });
}
