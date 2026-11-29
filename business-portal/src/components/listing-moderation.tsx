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

const LABELS = [
  { value: "unverified", label: "Unverified" },
  { value: "identity_checked", label: "Identity checked" },
  { value: "provider_checked", label: "Provider checked" },
  { value: "property_inspected", label: "Property inspected" },
];

export function ListingModeration({ properties }: { properties: Property[] }) {
  const router = useRouter();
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

  return (
    <div className="space-y-2">
      {error ? <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-danger">{error}</p> : null}
      <ul className="divide-y divide-border rounded-2xl border border-border">
        {properties.map((property) => {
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
    </div>
  );
}
