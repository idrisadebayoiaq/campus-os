import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ApplicationEditForm, type EditableApplication, type ExistingAppDoc } from "@/components/application-edit-form";
import { ButtonLink, Container, PageHeader } from "@/components/ui";
import { businessTypeLabel } from "@/lib/business-types";
import { createClient } from "@/lib/supabase/server";

export const instant = false;

const statusCopy: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted — waiting for review",
  under_review: "Under review",
  approved: "Approved",
  rejected: "Rejected",
  needs_changes: "Needs changes",
};

export default async function ApplicationStatusPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: app } = await supabase
    .from("business_applications")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!app) notFound();
  if (app.user_id !== user.id) {
    const { data: isStaff } = await supabase.rpc("is_staff");
    if (!isStaff) notFound();
  }

  const canEdit = app.user_id === user.id && (app.status === "draft" || app.status === "needs_changes");

  const [{ data: business }, { data: docs }, { data: campuses }] = await Promise.all([
    supabase.from("business_profiles").select("id, setup_complete, slug").eq("application_id", id).maybeSingle(),
    supabase
      .from("application_documents")
      .select("id, doc_type, file_name, storage_path, created_at")
      .eq("application_id", id)
      .order("created_at", { ascending: false }),
    canEdit
      ? supabase
          .from("campuses")
          .select("id, name, city, state, lat, lng, institutions(name, short_name)")
          .eq("is_active", true)
          .order("name")
      : Promise.resolve({ data: [] as never[] }),
  ]);

  const docUrls: Record<string, string> = {};
  const docPaths = (docs ?? []).map((d) => d.storage_path).filter(Boolean);
  if (docPaths.length) {
    const { data: signed } = await supabase.storage.from("application-docs").createSignedUrls(docPaths, 3600);
    for (const s of signed ?? []) {
      if (s.path && s.signedUrl) docUrls[s.path] = s.signedUrl;
    }
  }
  const existingDocs: ExistingAppDoc[] = (docs ?? []).map((d) => ({
    id: d.id,
    doc_type: d.doc_type,
    file_name: d.file_name,
    storage_path: d.storage_path,
    url: d.storage_path ? docUrls[d.storage_path] ?? null : null,
  }));

  return (
    <Container>
      <div className="mx-auto max-w-2xl space-y-8 py-8 sm:py-12">
        <PageHeader
          title={app.business_name}
          description={`${businessTypeLabel(app.business_type)} application`}
        />

        <div className="space-y-4 rounded-md border border-border p-5">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Status</p>
            <p className="mt-1 font-medium">{statusCopy[app.status] ?? app.status}</p>
          </div>
          {app.decision_reason ? (
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">Admin note</p>
              <p className="mt-1 text-sm text-muted">{app.decision_reason}</p>
            </div>
          ) : null}
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Submitted</p>
            <p className="mt-1 text-sm text-muted">
              {app.submitted_at
                ? new Date(app.submitted_at).toLocaleString()
                : "—"}
            </p>
          </div>
          {existingDocs.length ? (
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">Documents</p>
              <ul className="mt-1 space-y-1 text-sm">
                {existingDocs.map((doc) => (
                  <li key={doc.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-muted">
                      {doc.doc_type} · {doc.file_name}
                    </span>
                    {doc.url ? (
                      <a href={doc.url} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-medium underline underline-offset-2">
                        View
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        {canEdit ? (
          <ApplicationEditForm
            application={app as unknown as EditableApplication}
            campuses={campuses ?? []}
            docs={existingDocs}
          />
        ) : app.status === "approved" && business ? (
          <div className="space-y-3">
            <p className="text-sm text-success">
              Approved. Complete setup before you can publish listings.
            </p>
            <ButtonLink href={`/setup/${business.id}`}>
              {business.setup_complete ? "Review setup" : "Start setup wizard"}
            </ButtonLink>
          </div>
        ) : (
          <p className="text-sm text-muted">
            Admin will approve, reject, or request changes. Updates appear on this
            page.
          </p>
        )}

        <Link href="/dashboard" className="inline-block text-sm underline underline-offset-2">
          Back to dashboard
        </Link>
      </div>
    </Container>
  );
}
