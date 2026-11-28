import { redirect } from "next/navigation";
import { SchoolRequestForm } from "@/components/school-request-form";
import { PageHeader, Container } from "@/components/ui";
import { SUPPORT_EMAIL } from "@/lib/legal";
import { loadStaffRequest, supportMailto } from "@/lib/staff-request";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Request school access" };
export const instant = false;

export default async function SchoolApplyPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/apply/school");

  const [{ data: profile }, request] = await Promise.all([
    supabase.from("profiles").select("full_name, preferred_name, first_name").eq("id", user.id).maybeSingle(),
    loadStaffRequest(supabase, user.id),
  ]);
  if (request?.kind === "school" && request.status === "pending") redirect("/dashboard");

  const name = profile?.full_name || profile?.preferred_name || profile?.first_name || (user.user_metadata?.full_name as string | undefined) || "";
  const help = supportMailto("School authority request", [
    "School name:",
    "School email:",
    `My portal login email: ${user.email ?? ""}`,
    "My name and title:",
  ]);

  return (
    <Container>
      <div className="mx-auto max-w-2xl space-y-8 py-10">
        <PageHeader
          title="Request school access"
          description="Tell us which school you manage. CampusOS checks it with your official school email, then links your account and unlocks your school tools."
        />

        <ol className="space-y-3 rounded-xl border border-border bg-surface p-5 text-sm">
          <li>
            <span className="font-medium">1. Send this request.</span>{" "}
            <span className="text-muted">Add your school name, official school email and your login email.</span>
          </li>
          <li>
            <span className="font-medium">2. Contact support from your school email.</span>{" "}
            <span className="text-muted">
              Email{" "}
              <a href={help} className="font-medium text-fg underline underline-offset-2">
                {SUPPORT_EMAIL}
              </a>{" "}
              from your official school email so we can confirm the request really comes from the school.
            </span>
          </li>
          <li>
            <span className="font-medium">3. Wait for approval.</span>{" "}
            <span className="text-muted">You'll see a Pending page. When CampusOS links your account, your school tools appear.</span>
          </li>
        </ol>

        {request?.kind === "school" && request.status === "rejected" ? (
          <div className="rounded-xl border border-border bg-surface px-4 py-3 text-sm">
            <p className="font-medium">Your last request wasn't approved</p>
            {request.reviewNote ? <p className="mt-1 text-muted">{request.reviewNote}</p> : null}
            <p className="mt-1 text-muted">Fix the details below and send it again.</p>
          </div>
        ) : null}

        <SchoolRequestForm
          defaultEmail={user.email}
          defaultName={name}
          defaults={
            request?.kind === "school"
              ? { school_name: request.schoolName, school_email: request.schoolEmail, title: request.title ?? undefined, note: request.note ?? undefined }
              : undefined
          }
        />
      </div>
    </Container>
  );
}
