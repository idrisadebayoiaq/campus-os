import { redirect } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { RoomRefundButton } from "@/components/room-refund-button";
import { RouteSelect } from "@/components/room-tab-select";
import { TeamOnly } from "@/components/team-only";
import { ButtonLink, Container, EmptyState, PageHeader } from "@/components/ui";
import { canManage, myBusinesses } from "@/lib/business";
import { naira } from "@/lib/rooms";
import { tutorContext } from "@/lib/rooms-server";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Earnings" };
export const instant = false;

type Statement = {
  month: string;
  rooms: { room_id: string; title: string; payments: number; gross: number; refunded: number; fee?: number; net?: number }[];
  gross: number;
  refunded: number;
  fee?: number;
  net?: number;
  fee_pct: number;
};

function monthStart(offset: number) {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - offset);
  return d.toISOString().slice(0, 10);
}

export default async function EarningsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/earnings");
  const ctx = await tutorContext(supabase, user.id);
  if (!ctx) {
    const tutorBiz = (await myBusinesses(supabase, user.id)).find((b) => b.business_type === "tutor");
    if (tutorBiz && !canManage(tutorBiz.role)) {
      return <TeamOnly need="manager" what="Earnings" links={[{ href: "/inbox", label: "Messages" }]} />;
    }
    redirect("/dashboard");
  }
  const bid = ctx.business.id;

  const months = Array.from({ length: 6 }, (_, i) => monthStart(i));
  const picked = month && /^\d{4}-\d{2}$/.test(month) ? `${month}-01` : months[0];

  const [{ data: dash }, { data: balance }, statements, { data: payments }] = await Promise.all([
    supabase.rpc("tutor_dashboard", { p_business: bid }),
    ctx.business.role === "owner" ? supabase.rpc("business_balance", { p_business: bid }) : Promise.resolve({ data: null }),
    Promise.all(months.map(async (m) => [m, (await supabase.rpc("tutor_statement", { p_business: bid, p_month: m })).data as Statement | null] as const)),
    supabase
      .from("room_payments")
      .select("id, amount, kind, status, release_at, created_at, rooms(title)")
      .eq("business_id", bid)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);
  const d = (dash ?? {}) as {
    pending?: number;
    released?: number;
    refunded?: number;
    fees?: number;
    fee_pct?: number;
    release_hours?: number;
    refund_hours?: number;
  };
  const feePct = Number(d.fee_pct ?? 0);
  const detail = statements.find(([m]) => m === picked)?.[1] ?? null;
  const isOwner = ctx.business.role === "owner";

  return (
    <Container>
      <div className="space-y-8 py-8 sm:py-12">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <PageHeader
            title="Earnings"
            description={`${feePct}% fee · ${Number(d.release_hours ?? 48)}h hold (${Number(d.refund_hours ?? 24)}h refund window)`}
          />
          {isOwner ? (
            <ButtonLink href="/payouts" variant="secondary">
              Withdraw money
            </ButtonLink>
          ) : null}
        </div>

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Balance" value={balance == null ? "Owner only" : naira(balance as number)} />
          <Stat label={`On hold (${Number(d.release_hours ?? 48)}h)`} value={naira(d.pending)} />
          <Stat label="Released so far" value={naira(d.released)} />
          <Stat label="Refunded" value={naira(d.refunded)} />
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-medium">Monthly statements</h2>
            <RouteSelect
              label="Month"
              value={picked}
              options={statements.map(([m, s]) => ({
                value: m,
                label: `${new Date(m).toLocaleDateString("en-NG", { month: "short", year: "numeric" })} · ${naira(s?.gross ?? 0)}`,
                href: `/earnings?month=${m.slice(0, 7)}`,
              }))}
            />
          </div>
          {detail ? (
            <div className="space-y-4 rounded-3xl border border-border p-5 sm:p-6" id="statement">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold">
                    {ctx.business.display_name} · {new Date(picked).toLocaleDateString("en-NG", { month: "long", year: "numeric" })}
                  </h3>
                  <p className="text-sm text-muted">Fee: {Number(detail.fee_pct)}%</p>
                </div>
                <PrintButton />
              </div>
              {!detail.rooms.length ? (
                <p className="text-sm text-muted">No payments this month.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-muted">
                    <tr>
                      <th className="py-2">Room</th>
                      <th className="py-2">Payments</th>
                      <th className="py-2">Received</th>
                      <th className="py-2">Fee</th>
                      <th className="py-2">Net</th>
                      <th className="py-2">Refunded</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.rooms.map((r) => (
                      <tr key={r.room_id} className="border-t border-border">
                        <td className="py-2">{r.title}</td>
                        <td className="py-2">{r.payments}</td>
                        <td className="py-2">{naira(r.gross)}</td>
                        <td className="py-2">{naira(r.fee ?? 0)}</td>
                        <td className="py-2">{naira(r.net ?? r.gross)}</td>
                        <td className="py-2">{naira(r.refunded)}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-border font-semibold">
                      <td className="py-2">Total</td>
                      <td />
                      <td className="py-2">{naira(detail.gross)}</td>
                      <td className="py-2">{naira(detail.fee ?? 0)}</td>
                      <td className="py-2">{naira(detail.net ?? detail.gross)}</td>
                      <td className="py-2">{naira(detail.refunded)}</td>
                    </tr>
                  </tbody>
                </table>
              )}
            </div>
          ) : null}
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-medium">Recent payments</h2>
          {!payments?.length ? (
            <EmptyState title="No payments yet" description="Paid room enrolments appear here." />
          ) : (
            <ul className="divide-y divide-border rounded-2xl border border-border text-sm">
              {payments.map((p) => {
                const room = Array.isArray(p.rooms) ? p.rooms[0] : p.rooms;
                return (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span>
                      {(room as { title?: string } | null)?.title ?? "Room"}{" "}
                      <span className="text-muted">
                        · {p.kind === "renew" ? "renewal" : "joined"} ·{" "}
                        {new Date(p.created_at).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}
                      </span>
                    </span>
                    <span>
                      {naira(p.amount)}{" "}
                      <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold capitalize">
                        {p.status === "pending"
                          ? `held until ${new Date(p.release_at).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}`
                          : p.status}
                      </span>
                      {p.status === "pending" ? (
                        <span className="ml-2">
                          <RoomRefundButton paymentId={p.id} amountLabel={naira(p.amount)} />
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </Container>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface px-4 py-4">
      <p className="text-xl font-semibold">{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
}
