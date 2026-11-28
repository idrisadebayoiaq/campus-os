type Insights = {
  joins_by_week?: { week: string; joined: number }[];
  active_members?: number;
  left_members?: number;
  avg_attendance?: number;
  sessions_held?: number;
  quiz_average?: number;
  rating_avg?: number;
  rating_count?: number;
  rating_breakdown?: Record<string, number>;
  inactive_members?: { user_id: string; last_attended_at: string | null }[];
};

export function RoomInsightsPanel({ insights }: { insights: Insights }) {
  const weeks = insights.joins_by_week ?? [];
  const maxJoin = Math.max(1, ...weeks.map((w) => Number(w.joined)));
  const breakdown = insights.rating_breakdown ?? {};
  const maxRate = Math.max(1, ...Object.values(breakdown).map(Number));

  return (
    <div className="space-y-8">
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Active students" value={String(insights.active_members ?? 0)} />
        <Stat label="Left or expired" value={String(insights.left_members ?? 0)} />
        <Stat label="Classes held" value={String(insights.sessions_held ?? 0)} />
        <Stat label="Average at a class" value={String(insights.avg_attendance ?? 0)} />
        <Stat label="Quiz average" value={`${insights.quiz_average ?? 0}%`} />
        <Stat label="Rating" value={insights.rating_count ? `★ ${Number(insights.rating_avg).toFixed(1)}` : "None yet"} />
        <Stat label="Reviews" value={String(insights.rating_count ?? 0)} />
        <Stat label="Quiet for 14 days" value={String(insights.inactive_members?.length ?? 0)} />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">New students, last 8 weeks</h2>
        {!weeks.length ? (
          <p className="text-sm text-muted">No one has joined yet.</p>
        ) : (
          <div className="space-y-2 rounded-2xl border border-border p-4">
            {weeks.map((w) => (
              <div key={w.week} className="flex items-center gap-3 text-sm">
                <span className="w-24 shrink-0 text-muted">{new Date(w.week).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}</span>
                <div className="h-3 flex-1 rounded-full bg-surface">
                  <div className="h-3 rounded-full bg-accent" style={{ width: `${(Number(w.joined) / maxJoin) * 100}%` }} />
                </div>
                <span className="w-8 text-right">{w.joined}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {insights.rating_count ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Ratings</h2>
          <div className="space-y-2 rounded-2xl border border-border p-4">
            {[5, 4, 3, 2, 1].map((n) => (
              <div key={n} className="flex items-center gap-3 text-sm">
                <span className="w-8 shrink-0">{n} ★</span>
                <div className="h-3 flex-1 rounded-full bg-surface">
                  <div className="h-3 rounded-full bg-accent" style={{ width: `${((Number(breakdown[String(n)]) || 0) / maxRate) * 100}%` }} />
                </div>
                <span className="w-8 text-right">{Number(breakdown[String(n)]) || 0}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {insights.inactive_members?.length ? (
        <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-muted">
          {insights.inactive_members.length} student{insights.inactive_members.length === 1 ? " has" : "s have"} not attended a class in two weeks. Post in the room chat or schedule a catch-up class to bring them back.
        </p>
      ) : null}
    </div>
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
