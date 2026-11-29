import Link from "next/link";
import { redirect } from "next/navigation";
import { LiveTables } from "@/components/live-tables";
import { MaintenanceBoard, type MaintenanceRow } from "@/components/maintenance-board";
import { TeamOnly } from "@/components/team-only";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { canManage, myBusinesses } from "@/lib/business";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Maintenance" };
export const instant = false;

type Rel<T> = T | T[] | null;
const one = <T,>(v: Rel<T>) => (Array.isArray(v) ? v[0] : v) ?? null;

const TABS = [
  { key: "open", label: "To do", statuses: ["open", "in_progress"] },
  { key: "done", label: "Done", statuses: ["resolved", "closed", "cancelled"] },
] as const;

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/maintenance");

  const allHousing = (await myBusinesses(supabase, user.id)).filter((b) => b.business_type === "housing_provider");
  const housing = allHousing.filter((b) => canManage(b.role));
  if (allHousing.length && !housing.length) {
    return (
      <TeamOnly
        need="manager"
        what="Maintenance requests"
        links={[
          { href: "/listings/inspections", label: "Viewings" },
          { href: "/inbox", label: "Messages" },
        ]}
      />
    );
  }
  if (!housing.length) {
    return (
      <Container>
        <div className="py-8 sm:py-12">
          <EmptyState title="No housing business" description="Maintenance requests are for housing providers." />
        </div>
      </Container>
    );
  }

  const active = TABS.find((t) => t.key === tab) ?? TABS[0];
  const { data: rows } = await supabase
    .from("maintenance_requests")
    .select(
      "id, business_id, student_id, category, title, details, urgency, status, business_note, created_at, updated_at, resolved_at, property_units(title, properties(title))",
    )
    .in(
      "business_id",
      housing.map((b) => b.id),
    )
    .in("status", [...active.statuses])
    .order("created_at", { ascending: false })
    .limit(200);

  const studentIds = [...new Set((rows ?? []).map((r) => r.student_id as string))];
  const { data: names } = studentIds.length ? await supabase.rpc("student_first_names", { p_ids: studentIds }) : { data: [] };

  const requests: MaintenanceRow[] = (rows ?? []).map((r) => {
    const unit = one(r.property_units as Rel<{ title: string; properties: Rel<{ title: string }> }>);
    const prop = unit ? one(unit.properties) : null;
    return {
      id: r.id,
      unit: prop ? `${prop.title} · ${unit?.title}` : (unit?.title ?? "Room"),
      tenant: ((names ?? []) as { id: string; first_name: string }[]).find((n) => n.id === r.student_id)?.first_name || "Tenant",
      category: r.category,
      title: r.title,
      details: r.details,
      urgency: r.urgency,
      status: r.status,
      business_note: r.business_note,
      created_at: r.created_at,
      resolved_at: r.resolved_at,
    };
  });

  const tabClass = (on: boolean) => `rounded-full px-4 py-1.5 text-sm font-medium ${on ? "bg-accent text-on-accent" : "border border-border"}`;

  return (
    <Container>
      <div className="space-y-8 py-8 sm:py-12">
        <PageHeader
          title="Maintenance"
          description="Repair requests from your tenants. Update the status and add a note; the tenant is told every time."
        />
        <div className="flex gap-2">
          {TABS.map((t) => (
            <Link key={t.key} href={t.key === "open" ? "/maintenance" : `/maintenance?tab=${t.key}`} className={tabClass(t.key === active.key)}>
              {t.label}
            </Link>
          ))}
        </div>
        {!requests.length ? (
          <EmptyState
            title={active.key === "open" ? "Nothing to fix" : "No finished requests yet"}
            description={
              active.key === "open"
                ? "When a tenant reports a problem from the CampusOS app, it shows up here."
                : "Resolved, closed and cancelled requests appear here."
            }
          />
        ) : (
          <MaintenanceBoard requests={requests} />
        )}
        <LiveTables tables={["maintenance_requests"]} channel="maintenance-live" />
      </div>
    </Container>
  );
}
