import { redirect } from "next/navigation";
import { ProfileForm } from "@/components/profile-form";
import { Container, PageHeader } from "@/components/ui";
import { loadAccess } from "@/lib/access";
import { myBusinesses } from "@/lib/business";
import { publicMediaUrl } from "@/lib/media-url";
import { isAdminOnly, isSupportOnly, PERSONA_LABEL } from "@/lib/persona";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "My profile" };
export const instant = false;

export default async function ProfilePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: profile }, access, businesses, { data: lecturer }, { data: officeHours }, { data: authority }, { data: blockers }] = await Promise.all([
    supabase.from("profiles").select("first_name, last_name, preferred_name, full_name, phone, avatar_url").eq("id", user.id).maybeSingle(),
    loadAccess(supabase, user.id),
    myBusinesses(supabase, user.id),
    supabase
      .from("lecturer_profiles")
      .select("staff_title, bio, qualifications, research_interests, office_location, website_url, show_email_public")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("class_office_hours")
      .select("id, day_of_week, start_time, end_time, venue, notes")
      .eq("lecturer_user_id", user.id)
      .is("class_id", null)
      .order("day_of_week")
      .order("start_time"),
    supabase
      .from("school_authority_profiles")
      .select("title, scope, scope_label, bio, responsibilities, office_location, office_hours, contact_email, show_email_public, show_phone_public")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.rpc("my_account_blockers"),
  ]);

  const minimal = isAdminOnly(access.personas) || isSupportOnly(access.personas);
  let first = profile?.first_name ?? "";
  let last = profile?.last_name ?? "";
  if (!first && !last && profile?.full_name) {
    const parts = String(profile.full_name).trim().split(/\s+/);
    first = parts[0] ?? "";
    last = parts.slice(1).join(" ");
  }

  return (
    <Container>
      <div className="space-y-8 py-8 sm:py-12">
        <PageHeader
          title="My profile"
          description={`${access.personas.map((p) => PERSONA_LABEL[p]).join(" · ")}. ${
            minimal ? "Keep your name, photo and password up to date." : "Your details, password and account."
          }`}
        />
        <ProfileForm
          profile={{
            userId: user.id,
            email: user.email ?? "",
            firstName: first,
            lastName: last,
            preferredName: profile?.preferred_name ?? "",
            phone: profile?.phone ?? "",
            avatarUrl: publicMediaUrl("avatars", profile?.avatar_url),
          }}
          minimal={minimal}
          businesses={businesses.map((b) => ({ id: b.id, name: b.display_name, role: b.role }))}
          lecturer={
            lecturer
              ? {
                  staffTitle: lecturer.staff_title ?? "",
                  bio: lecturer.bio ?? "",
                  qualifications: lecturer.qualifications ?? "",
                  researchInterests: (lecturer.research_interests as string[] | null) ?? [],
                  officeLocation: lecturer.office_location ?? "",
                  websiteUrl: lecturer.website_url ?? "",
                  showEmailPublic: Boolean(lecturer.show_email_public),
                  officeHours: (officeHours ?? []).map((oh) => ({
                    day_of_week: oh.day_of_week ?? 1,
                    start_time: oh.start_time,
                    end_time: oh.end_time,
                    venue: oh.venue ?? "",
                    notes: oh.notes ?? "",
                  })),
                }
              : null
          }
          authority={
            authority
              ? {
                  title: authority.title ?? "",
                  scope: authority.scope ?? "school",
                  scopeLabel: authority.scope_label ?? "",
                  bio: authority.bio ?? "",
                  responsibilities: authority.responsibilities ?? "",
                  officeLocation: authority.office_location ?? "",
                  officeHours: authority.office_hours ?? "",
                  contactEmail: authority.contact_email ?? "",
                  showEmailPublic: Boolean(authority.show_email_public),
                  showPhonePublic: Boolean(authority.show_phone_public),
                }
              : null
          }
          blockers={(blockers as string[] | null) ?? []}
        />
      </div>
    </Container>
  );
}
