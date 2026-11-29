"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui";

type Property = {
  id: string;
  title: string;
  is_published: boolean;
  verification_label: string | null;
  campus_id: string;
  business_profiles:
    | { display_name: string }
    | { display_name: string }[]
    | null;
  property_units: { id: string; title: string; status: string; is_published: boolean }[] | null;
};

export type MarketModerationItem = {
  id: string;
  title: string;
  kind: string;
  category: string;
  price: number | null;
  status: string;
  is_commercial: boolean;
  seller_name: string;
};

const LABELS = [
  { value: "unverified", label: "Unverified" },
  { value: "identity_checked", label: "Identity checked" },
  { value: "provider_checked", label: "Provider checked" },
  { value: "property_inspected", label: "Property inspected" },
];

export function ListingModeration({
  properties,
  market = [],
}: {
  properties: Property[];
  market?: MarketModerationItem[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"housing" | "market">(properties.length ? "housing" : "market");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(id: string, fn: () => Promise<{ error: { message: string } | null }[]>) {
    setBusy(id);
    setError(null);
    const results = await fn();
    const failed = results.find((r) => r.error);
    setError(failed?.error?.message ?? null);
    setBusy(null);
    router.refresh();
  }

  const setPublished = (id: string, is_published: boolean) =>
    run(id, async () => {
      const supabase = createClient();
      return Promise.all([
        supabase.from("properties").update({ is_published }).eq("id", id),
        supabase.from("property_units").update({ is_published }).eq("property_id", id),
      ]);
    });

  const setLabel = (id: string, verification_label: string) =>
    run(id, async () => [await createClient().from("properties").update({ verification_label }).eq("id", id)]);

  const setMarketStatus = (id: string, status: "active" | "removed") =>
    run(id, async () => [await createClient().from("marketplace_listings").update({ status }).eq("id", id)]);

  const q = query.trim().toLowerCase();
  const shownProperties = properties.filter((p) => {
    if (!q) return true;
    const biz = Array.isArray(p.business_profiles) ? p.business_profiles[0] : p.business_profiles;
    return `${p.title} ${biz?.display_name ?? ""}`.toLowerCase().includes(q);
  });
  const shownMarket = market.filter((m) => {
    if (!q) return true;
    return `${m.title} ${m.seller_name} ${m.category}`.toLowerCase().includes(q);
  });

  const tabClass = (on: boolean) =>
    `rounded-full px-4 py-1.5 text-sm font-medium ${on ? "bg-accent text-on-accent" : "border border-border hover:bg-surface"}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <button type="button" onClick={() => setTab("housing")} className={tabClass(tab === "housing")}>
            Housing ({properties.length})
          </button>
          <button type="button" onClick={() => setTab("market")} className={tabClass(tab === "market")}>
            Marketplace ({market.length})
          </button>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search title or seller"
          className="h-10 w-full rounded-full border border-border bg-bg px-4 text-sm outline-none focus:border-accent sm:w-64"
        />
      </div>

      {error ? <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-danger">{error}</p> : null}

      {tab === "housing" ? (
        !shownProperties.length ? (
          <p className="rounded-2xl border border-border px-4 py-8 text-center text-sm text-muted">No housing listings match.</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {shownProperties.map((property) => {
              const business = Array.isArray(property.business_profiles) ? property.business_profiles[0] : property.business_profiles;
              const units = property.property_units ?? [];
              return (
                <li key={property.id} className="flex flex-wrap items-center gap-3 px-4 py-4 text-sm">
                  <div className="min-w-48 flex-1">
                    <p className="font-medium">{property.title}</p>
                    <p className="text-muted">
                      {business?.display_name || "Provider"} · {units.length} unit{units.length === 1 ? "" : "s"} ·{" "}
                      <span className={property.is_published ? "" : "text-danger"}>{property.is_published ? "Live" : "Hidden"}</span>
                    </p>
                  </div>
                  <select
                    value={property.verification_label || "unverified"}
                    onChange={(e) => void setLabel(property.id, e.target.value)}
                    disabled={busy === property.id}
                    aria-label="Verification"
                    className="h-9 rounded-2xl border border-border bg-bg px-3 text-sm"
                  >
                    {LABELS.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    className="h-9"
                    variant={property.is_published ? "secondary" : "primary"}
                    disabled={busy === property.id}
                    onClick={() => {
                      if (property.is_published && !window.confirm(`Hide "${property.title}" from students?`)) return;
                      void setPublished(property.id, !property.is_published);
                    }}
                  >
                    {property.is_published ? "Hide" : "Publish"}
                  </Button>
                </li>
              );
            })}
          </ul>
        )
      ) : !shownMarket.length ? (
        <p className="rounded-2xl border border-border px-4 py-8 text-center text-sm text-muted">No marketplace listings match.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {shownMarket.map((item) => {
            const live = item.status === "active";
            return (
              <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-4 text-sm">
                <div className="min-w-48 flex-1">
                  <p className="font-medium">{item.title}</p>
                  <p className="text-muted">
                    {item.seller_name} · {item.kind} · {item.category}
                    {item.price != null ? ` · ₦${item.price.toLocaleString()}` : ""} ·{" "}
                    <span className={live ? "" : "text-danger"}>{item.status === "removed" ? "Hidden" : item.status}</span>
                  </p>
                </div>
                {item.status !== "sold" ? (
                  <Button
                    type="button"
                    className="h-9"
                    variant={live ? "secondary" : "primary"}
                    disabled={busy === item.id}
                    onClick={() => {
                      if (live && !window.confirm(`Hide "${item.title}" from students?`)) return;
                      void setMarketStatus(item.id, live ? "removed" : "active");
                    }}
                  >
                    {live ? "Hide" : "Restore"}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
