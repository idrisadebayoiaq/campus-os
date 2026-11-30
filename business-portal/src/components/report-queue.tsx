"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

export type Report = {
  id: string;
  entity_type: string;
  entity_id: string;
  reason: string;
  details: string | null;
  status: string;
  created_at: string;
  evidence_urls?: string[] | null;
  business_id?: string | null;
  business_response?: string | null;
  resolution?: string | null;
  business_name?: string | null;
  title?: string | null;
};

const TYPES: Record<string, string> = {
  property_unit: "Housing",
  unit: "Housing",
  marketplace_listing: "Marketplace",
  listing: "Marketplace",
  business: "Business",
  user: "Person",
  group: "Group chat",
  menu_item: "Menu item",
  food_order: "Food order",
  roommate_post: "Roommate post",
};

const STATUS: Record<string, string> = { open: "Open", reviewing: "Reviewing", resolved: "Resolved", dismissed: "Dismissed" };

type Decision = "reviewing" | "resolved" | "hide_listing" | "pause_business" | "restrict_user" | "dismissed";

const SELECT = "h-9 rounded-2xl border border-border bg-bg px-3 text-sm";

function decisionsFor(r: Report): { value: Decision; label: string }[] {
  const listing = ["property_unit", "unit", "marketplace_listing", "listing", "business", "roommate_post"].includes(r.entity_type);
  const hideLabel =
    r.entity_type === "business" ? "Resolve + hide business" : r.entity_type === "roommate_post" ? "Resolve + close post" : "Resolve + hide listing";
  return [
    ...(r.status === "open" ? [{ value: "reviewing" as const, label: "Mark as reviewing" }] : []),
    { value: "resolved", label: "Resolve" },
    ...(listing ? [{ value: "hide_listing" as const, label: hideLabel }] : []),
    ...(r.business_id && r.entity_type !== "business" ? [{ value: "pause_business" as const, label: "Resolve + pause business" }] : []),
    ...(r.entity_type === "user" ? [{ value: "restrict_user" as const, label: "Resolve + pause their posting 7 days" }] : []),
    { value: "dismissed", label: "Dismiss" },
  ];
}

export function ReportStatusSelect({ value }: { value: string }) {
  const router = useRouter();
  return (
    <select value={value} onChange={(e) => router.push(`?status=${e.target.value}`)} aria-label="Show" className={SELECT}>
      <option value="open">Open</option>
      <option value="closed">Closed</option>
      <option value="all">All</option>
    </select>
  );
}

export function ReportQueue({ reports }: { reports: Report[] }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      {error ? <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-danger">{error}</p> : null}
      <ul className="divide-y divide-border rounded-2xl border border-border">
        {reports.map((r) => (
          <ReportRow key={`${r.id}:${r.status}`} report={r} onError={setError} />
        ))}
      </ul>
    </div>
  );
}

function ReportRow({ report, onError }: { report: Report; onError: (e: string | null) => void }) {
  const router = useRouter();
  const options = decisionsFor(report);
  const [decision, setDecision] = useState<Decision>(options[0].value);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const closed = report.status === "resolved" || report.status === "dismissed";

  async function apply() {
    const destructive = decision === "hide_listing" || decision === "pause_business" || decision === "restrict_user";
    if (destructive && !window.confirm(options.find((o) => o.value === decision)?.label + "?")) return;
    setBusy(true);
    const status = decision === "reviewing" ? "reviewing" : decision === "dismissed" ? "dismissed" : "resolved";
    const action = decision === "hide_listing" || decision === "pause_business" || decision === "restrict_user" ? decision : "none";
    const { error } = await createClient().rpc("resolve_report", { p_report: report.id, p_status: status, p_resolution: note, p_action: action });
    onError(error ? error.message : null);
    setBusy(false);
    if (!error) router.refresh();
  }

  return (
    <li className="space-y-3 px-4 py-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          {TYPES[report.entity_type] ?? report.entity_type.replace(/_/g, " ")}
          {report.title ? <span> · {report.title}</span> : null}
          {report.business_name && report.entity_type !== "business" ? <span className="text-muted"> · {report.business_name}</span> : null}
        </p>
        <p className="text-xs text-muted">
          {STATUS[report.status] ?? report.status} · {new Date(report.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
        </p>
      </div>
      <p>{report.reason}</p>
      {report.details ? <p className="text-muted">{report.details}</p> : null}
      {report.evidence_urls?.length ? (
        <div className="flex flex-wrap gap-2">
          {report.evidence_urls.map((u) => (
            <a key={u} href={u} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="Evidence" className="h-20 w-20 rounded-lg object-cover" />
            </a>
          ))}
        </div>
      ) : null}
      {report.business_response ? (
        <p className="rounded-xl bg-surface p-3">
          <span className="font-medium">Business: </span>
          {report.business_response}
        </p>
      ) : null}
      {report.resolution ? (
        <p className="rounded-xl bg-surface p-3">
          <span className="font-medium">Outcome: </span>
          {report.resolution}
        </p>
      ) : null}
      {closed ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <select value={decision} onChange={(e) => setDecision(e.target.value as Decision)} aria-label="Decision" className={SELECT} disabled={busy}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder="Note to the reporter (and business)"
            className="h-9 min-w-48 flex-1 rounded-2xl border border-border bg-bg px-3 text-sm outline-none placeholder:text-muted focus:border-accent"
          />
          <Button type="button" className="h-9" disabled={busy} onClick={apply}>
            Apply
          </Button>
        </div>
      )}
    </li>
  );
}
