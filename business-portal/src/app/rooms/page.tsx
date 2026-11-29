import Link from "next/link";
import { redirect } from "next/navigation";
import { TeamOnly } from "@/components/team-only";
import { ButtonLink, Container, EmptyState, PageHeader } from "@/components/ui";
import { canManage, myBusinesses } from "@/lib/business";
import { naira, statusLabel, when } from "@/lib/rooms";
import { tutorContext } from "@/lib/rooms-server";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "My rooms" };
export const instant = false;

type Dash = {
  release_hours: number;
  rooms: number;
  published: number;
  members: number;
  pending: number;
  released: number;
  refunded: number;
  next_class: string | null;
};

export default async function RoomsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/rooms");

  const ctx = await tutorContext(supabase, user.id);
  if (!ctx) {
    const tutorBiz = (await myBusinesses(supabase, user.id)).find((b) => b.business_type === "tutor");
    if (tutorBiz && !canManage(tutorBiz.role)) {
      return <TeamOnly need="manager" what="Managing rooms" links={[{ href: "/inbox", label: "Messages" }]} />;
    }
    redirect("/dashboard");
  }

  const [{ data: rooms }, { data: dash }] = await Promise.all([
    supabase
      .from("rooms")
      .select("id, title, status, paused_reason, billing, price, member_count, capacity, rating_avg, rating_count, category")
      .eq("business_id", ctx.business.id)
      .order("created_at", { ascending: false }),
    supabase.rpc("tutor_dashboard", { p_business: ctx.business.id }),
  ]);
  const d = (dash ?? {}) as Partial<Dash>;

  return (
    <Container>
      <div className="space-y-8 py-8 sm:py-12">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <PageHeader title="My rooms" description="Manage your teaching rooms." />
          <ButtonLink href="/rooms/new">New room</ButtonLink>
        </div>

        {!ctx.planOk ? (
          <div className="rounded-2xl border border-border bg-accent-soft p-5 text-sm">
            <p className="font-medium">Your CampusOS plan is not active</p>
            <p className="mt-1 text-muted">Published rooms are paused until the plan is paid. Students keep their seats.</p>
            <div className="mt-3">
              <ButtonLink href="/plan" variant="secondary">
                Open plan
              </ButtonLink>
            </div>
          </div>
        ) : null}

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Published rooms" value={String(d.published ?? 0)} />
          <Stat label="Students" value={String(d.members ?? 0)} />
          <Stat label="Pending money" value={naira(d.pending)} hint={`Moves to your balance after ${Number(d.release_hours ?? 48)} hours`} />
          <Stat label="Next class" value={d.next_class ? when(d.next_class) : "None"} />
        </section>

        {!rooms?.length ? (
          <EmptyState title="No rooms yet" description="Create your first room, add a class time and share the invite code." />
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {rooms.map((r) => (
              <li key={r.id}>
                <Link href={`/rooms/${r.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-surface sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-medium">{r.title}</p>
                    <p className="text-sm text-muted">
                      {r.billing === "free" ? "Free" : `${naira(r.price)} / month`} · {r.member_count}
                      {r.capacity ? ` of ${r.capacity}` : ""} students
                      {r.rating_count ? ` · ★ ${Number(r.rating_avg).toFixed(1)} (${r.rating_count})` : ""}
                    </p>
                  </div>
                  <span className="w-fit rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold">{statusLabel(r.status, r.paused_reason)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Container>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface px-4 py-4">
      <p className="text-xl font-semibold">{value}</p>
      <p className="text-xs text-muted">{label}</p>
      {hint ? <p className="mt-1 text-[11px] text-muted">{hint}</p> : null}
    </div>
  );
}
