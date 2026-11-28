import type { SupabaseClient } from "@supabase/supabase-js";
import { SUPPORT_EMAIL } from "@/lib/legal";

export type StaffRequest = {
  kind: "school" | "lecturer";
  status: "pending" | "rejected" | "needs_changes";
  schoolName: string;
  schoolEmail: string;
  contactEmail: string;
  fullName: string;
  title: string | null;
  note: string | null;
  reviewNote: string | null;
  submittedAt: string;
};

type Inst = { name?: string } | { name?: string }[] | null;
const instName = (i: Inst) => (Array.isArray(i) ? i[0]?.name : i?.name) ?? "your school";

/**
 * The school authority or lecturer request this (not yet approved) account is waiting on.
 * Returns the newest one, or null when the account has not asked for anything.
 */
export async function loadStaffRequest(supabase: SupabaseClient, userId: string): Promise<StaffRequest | null> {
  const [{ data: school }, { data: lecturer }] = await Promise.all([
    supabase
      .from("school_access_requests")
      .select("school_name, school_email, contact_email, full_name, title, note, status, review_note, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("lecturer_applications")
      .select("full_name, personal_email, school_email, staff_title, note, status, review_note, created_at, institutions(name)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const out: StaffRequest[] = [];
  if (school && school.status !== "approved") {
    out.push({
      kind: "school",
      status: school.status as StaffRequest["status"],
      schoolName: school.school_name,
      schoolEmail: school.school_email,
      contactEmail: school.contact_email,
      fullName: school.full_name,
      title: school.title,
      note: school.note,
      reviewNote: school.review_note,
      submittedAt: school.created_at,
    });
  }
  if (lecturer && lecturer.status !== "approved") {
    const status = lecturer.status === "under_review" ? "pending" : lecturer.status;
    out.push({
      kind: "lecturer",
      status: status as StaffRequest["status"],
      schoolName: instName(lecturer.institutions as Inst),
      schoolEmail: lecturer.school_email,
      contactEmail: lecturer.personal_email,
      fullName: lecturer.full_name,
      title: lecturer.staff_title,
      note: lecturer.note,
      reviewNote: lecturer.review_note,
      submittedAt: lecturer.created_at,
    });
  }
  out.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  return out[0] ?? null;
}

export function supportMailto(subject: string, lines: string[]) {
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
}
