import Link from "next/link";
import { redirect } from "next/navigation";
import { Container, EmptyState } from "@/components/ui";
import { businessTypeLabel } from "@/lib/business-types";
import { naira } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Admin dashboard" };
export const instant = false;

type Stats = {
  users: number;
  businesses: number;
  pending_business: number;
  pending_lecturers: number;
  pending_verifications: number;
  open_reports: number;
  schools: number;
  published_properties: number;
  active_listings: number;
  orders: number;
  roommate_open: number;
  groups: number;
  public_groups: number;
  pending_join_requests: number;
  sos_active: number;
  sos_7d: number;
  sos_false_alarms_30d: number;
  emergency_contact_users: number;
};

type Payouts = {
  paid_total: number;
  paid_today: number;
  paid_7d: number;
  paid_30d: number;
  claims_7d: number;
  claimers_7d: number;
  held_by_students: number;
  moved_to_wallet: number;
};

export default async function AdminHomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin");

  const { data: isStaff } = await supabase.rpc("is_staff");
  if (!isStaff) {
    return (
      <Container>
        <div className="py-8 sm:py-12">
          <EmptyState
            title="Staff only"
            description="Your account needs an admin or moderator role to open the admin dashboard."
          />
        </div>
      </Container>
    );
  }

  const [{ data: statsData }, { data: pending }, { data: recentUsers }, { data: payoutData }] = await Promise.all([
    supabase.rpc("admin_dashboard_stats"),
    supabase
      .from("business_applications")
      .select("id, business_name, business_type, status, submitted_at")
      .in("status", ["submitted", "under_review"])
      .order("submitted_at", { ascending: false })
      .limit(6),
    supabase.rpc("admin_list_users", { search: null }),
    supabase.rpc("admin_platform_payouts"),
  ]);

  const stats = (statsData ?? {}) as Partial<Stats>;
  const payouts = (payoutData ?? {}) as Partial<Payouts>;
  const n = (v: number | undefined) => Number(v ?? 0);

  const queues = [
    { href: "/admin/applications", label: "Business applications", value: n(stats.pending_business), hot: true },
    { href: "/admin/lecturers", label: "Lecturer applications", value: n(stats.pending_lecturers), hot: true },
    { href: "/school/verifications", label: "Student ID reviews", value: n(stats.pending_verifications), hot: true },
    { href: "/admin/reports", label: "Open reports", value: n(stats.open_reports), hot: true },
  ];

  const totals = [
    { label: "Users", value: n(stats.users) },
    { label: "Businesses", value: n(stats.businesses) },
    { label: "Schools", value: n(stats.schools) },
    { label: "Published rooms", value: n(stats.published_properties) },
    { label: "Market listings", value: n(stats.active_listings) },
    { label: "Food orders", value: n(stats.orders) },
    { label: "Groups", value: n(stats.groups) },
    { label: "Public groups", value: n(stats.public_groups) },
    { label: "Join requests waiting", value: n(stats.pending_join_requests) },
    { label: "Open roommate posts", value: n(stats.roommate_open) },
  ];

  const safety = [
    { label: "SOS active now", value: n(stats.sos_active) },
    { label: "SOS last 7 days", value: n(stats.sos_7d) },
    { label: "False alarms (30 days)", value: n(stats.sos_false_alarms_30d) },
    { label: "Students with contacts", value: n(stats.emergency_contact_users) },
  ];

  const money = [
    { label: "Paid today", value: naira(n(payouts.paid_today)) },
    { label: "Last 7 days", value: naira(n(payouts.paid_7d)) },
    { label: "Last 30 days", value: naira(n(payouts.paid_30d)) },
    { label: "All time", value: naira(n(payouts.paid_total)) },
    { label: "Held by students", value: naira(n(payouts.held_by_students)) },
    { label: "Moved to wallets", value: naira(n(payouts.moved_to_wallet)) },
  ];

  const tools = [
    { href: "/admin/users", title: "Users & roles", body: "Search accounts, grant or revoke roles." },
    { href: "/admin/applications", title: "Businesses", body: "Approve, reject, or request changes." },
    { href: "/admin/lecturers", title: "Lecturers", body: "Review lecturer applications." },
    { href: "/admin/verifications", title: "CAC badges", body: "Verify business registration uploads." },
    { href: "/admin/boosts", title: "Boosts", body: "Activate featured listing requests." },
    { href: "/admin/payments", title: "Money", body: "Paystack, balances, settings and withdrawals." },
    { href: "/admin/disputes", title: "Disputes", body: "Rule on held marketplace escrow orders." },
    { href: "/school/verifications", title: "Student IDs", body: "Verify campus ID uploads." },
    { href: "/admin/listings", title: "Listings", body: "Moderate housing and marketplace inventory." },
    { href: "/admin/reports", title: "Reports", body: "Clear fraud and listing reports." },
    { href: "/school/moderation", title: "Community posts", body: "Review flagged student posts." },
    { href: "/admin/rooms", title: "Rooms", body: "Feature, pause or close tutor rooms." },
    { href: "/admin/roommates", title: "Roommate posts", body: "Close abusive roommate posts." },
    { href: "/admin/schools", title: "Schools", body: "Register and manage institutions." },
    { href: "/support-desk", title: "Support desk", body: "Reply to tickets and manage saved answers." },
    { href: "/admin/support-team", title: "Support team", body: "Add or remove support agents." },
    { href: "/inbox", title: "Inbox", body: "Messages from students and businesses." },
  ];

  return (
    <Container className="space-y-8 py-8">
      <section className="rounded-3xl bg-hero-bg p-6 text-hero-fg sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-hero-muted">
          CampusOS Admin
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
          Admin dashboard
        </h1>
        <p className="mt-2 max-w-xl text-sm text-hero-muted">
          Signed in as {user.email}. Everything waiting for review is below.
        </p>
      </section>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {queues.map((q) => (
          <Link
            key={q.href}
            href={q.href}
            className={`rounded-2xl border p-4 transition hover:border-accent ${
              q.value > 0 ? "border-accent bg-accent-soft" : "border-border bg-surface"
            }`}
          >
            <p className="text-3xl font-semibold tracking-tight">{q.value}</p>
            <p className="mt-1 text-sm text-muted">{q.label}</p>
            <p className="mt-2 text-xs font-semibold text-fg">
              {q.value > 0 ? "Review now →" : "All clear"}
            </p>
          </Link>
        ))}
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {totals.map((t) => (
          <div key={t.label} className="rounded-2xl border border-border bg-surface px-4 py-3">
            <p className="text-xl font-semibold">{t.value}</p>
            <p className="text-xs text-muted">{t.label}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <div>
            <h2 className="text-lg font-medium">Streak payouts</h2>
            <p className="text-xs text-muted">
              Paid by CampusOS · {n(payouts.claims_7d)} claims by {n(payouts.claimers_7d)} students this week
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {money.map((m) => (
              <div key={m.label} className="rounded-2xl border border-border bg-surface px-4 py-3">
                <p className="text-xl font-semibold">{m.value}</p>
                <p className="text-xs text-muted">{m.label}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-3">
          <div>
            <h2 className="text-lg font-medium">Safety</h2>
            <p className="text-xs text-muted">Counts only. Locations stay with the student and their contacts.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {safety.map((s) => (
              <div key={s.label} className="rounded-2xl border border-border bg-surface px-4 py-3">
                <p className="text-xl font-semibold">{s.value}</p>
                <p className="text-xs text-muted">{s.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-medium">Waiting for review</h2>
            <Link href="/admin/applications" className="text-sm text-muted hover:text-fg">
              View all
            </Link>
          </div>
          {!pending?.length ? (
            <EmptyState title="Nothing pending" description="New business applications appear here." />
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
              {pending.map((app) => (
                <Link
                  key={app.id}
                  href={`/admin/applications/${app.id}`}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-surface"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{app.business_name}</span>
                    <span className="block truncate text-xs text-muted">
                      {businessTypeLabel(app.business_type)}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold">
                    {app.status}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-medium">Newest users</h2>
            <Link href="/admin/users" className="text-sm text-muted hover:text-fg">
              Manage roles
            </Link>
          </div>
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            {(recentUsers ?? []).slice(0, 6).map((u: { id: string; email: string; roles: string[] }) => (
              <div key={u.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="truncate">{u.email}</span>
                <span className="shrink-0 text-xs text-muted">{u.roles.join(", ")}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Admin tools</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tools.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              className="rounded-2xl border border-border bg-surface p-4 transition hover:border-accent"
            >
              <p className="text-sm font-semibold">{t.title}</p>
              <p className="mt-1 text-xs leading-5 text-muted">{t.body}</p>
            </Link>
          ))}
        </div>
      </section>
    </Container>
  );
}
