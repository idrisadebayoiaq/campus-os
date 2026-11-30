import { redirect } from "next/navigation";
import { ReportQueue, ReportStatusSelect, type Report } from "@/components/report-queue";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Reports" };
export const instant = false;

const FILTERS: Record<string, string[] | null> = {
  open: ["open", "reviewing"],
  closed: ["resolved", "dismissed"],
  all: null,
};

export default async function AdminReportsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status: raw } = await searchParams;
  const status = raw && raw in FILTERS ? raw : "open";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", user.id);
  const isStaff = (roles ?? []).some((r) => ["admin", "moderator"].includes(r.role));
  if (!isStaff) {
    return (
      <Container>
        <div className="py-8 sm:py-12">
          <EmptyState title="Staff only" description="Only admins and moderators can see reports." />
        </div>
      </Container>
    );
  }

  let query = supabase.from("reports").select("*, business_profiles(display_name)").order("created_at", { ascending: false }).limit(100);
  const statuses = FILTERS[status];
  if (statuses) query = query.in("status", statuses);
  const { data: rawReports, error } = await query;

  const rows = rawReports ?? [];
  const idsOf = (...types: string[]) => [...new Set(rows.filter((r) => types.includes(r.entity_type)).map((r) => r.entity_id as string))];
  const [people, units, listings, businesses, roommates] = await Promise.all([
    idsOf("user").length ? supabase.from("profiles").select("id, preferred_name, full_name").in("id", idsOf("user")) : Promise.resolve({ data: [] }),
    idsOf("property_unit", "unit").length ? supabase.from("property_units").select("id, title").in("id", idsOf("property_unit", "unit")) : Promise.resolve({ data: [] }),
    idsOf("marketplace_listing", "listing").length
      ? supabase.from("marketplace_listings").select("id, title").in("id", idsOf("marketplace_listing", "listing"))
      : Promise.resolve({ data: [] }),
    idsOf("business").length ? supabase.from("business_profiles").select("id, display_name").in("id", idsOf("business")) : Promise.resolve({ data: [] }),
    idsOf("roommate_post").length ? supabase.rpc("admin_roommate_posts", { p_status: "", p_limit: 200 }) : Promise.resolve({ data: [] }),
  ]);
  const titles = new Map<string, string>();
  for (const p of (people.data ?? []) as { id: string; preferred_name: string | null; full_name: string | null }[]) titles.set(p.id, p.preferred_name || p.full_name || "");
  for (const u of (units.data ?? []) as { id: string; title: string }[]) titles.set(u.id, u.title);
  for (const l of (listings.data ?? []) as { id: string; title: string }[]) titles.set(l.id, l.title);
  for (const b of (businesses.data ?? []) as { id: string; display_name: string }[]) titles.set(b.id, b.display_name);
  for (const m of (roommates.data ?? []) as { id: string; poster: string | null; area: string | null; status: string }[]) {
    titles.set(m.id, [m.poster, m.area, m.status === "open" ? null : m.status].filter(Boolean).join(" · "));
  }

  const reports: Report[] = rows.map((r) => {
    const biz = Array.isArray(r.business_profiles) ? r.business_profiles[0] : r.business_profiles;
    return { ...r, business_name: biz?.display_name ?? null, title: titles.get(r.entity_id) || null };
  });

  return (
    <Container>
      <div className="space-y-6 py-8 sm:py-12">
        <PageHeader title="Reports" description="Reporters stay anonymous." />
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted">{reports.length} shown</p>
          <ReportStatusSelect value={status} />
        </div>
        {error ? <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-danger">{error.message}</p> : null}
        {!reports.length ? <EmptyState title="No reports" description={status === "open" ? "You're all caught up." : "Nothing here."} /> : <ReportQueue reports={reports} />}
      </div>
    </Container>
  );
}
