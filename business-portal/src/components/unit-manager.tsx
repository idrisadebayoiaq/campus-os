"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button, Field, Input } from "@/components/ui";

type Unit = {
  id: string;
  title: string;
  status: string;
  is_published: boolean;
  rent_base: number;
  unit_type?: string;
  capacity?: number;
  furnished?: boolean;
  amenities?: string[] | null;
  fee_agent?: number;
  fee_agreement?: number;
  fee_caution?: number;
  fee_service?: number;
  rent_period?: string;
};

const STATES = [
  { value: "available", label: "Available", hint: "Shown to students and can be booked" },
  { value: "reserved", label: "Reserved", hint: "Someone has paid or is holding it; students see it as taken" },
  { value: "occupied", label: "Occupied", hint: "Hidden from students" },
  { value: "paused", label: "Paused", hint: "Hidden for now, e.g. renovation" },
] as const;

const TYPES = [
  { value: "room", label: "Room" },
  { value: "self_contained", label: "Self contained" },
  { value: "shared_apartment", label: "Shared apartment" },
  { value: "hostel_bed", label: "Hostel bed" },
];

const PERIODS = [
  { value: "session", label: "per session" },
  { value: "year", label: "per year" },
  { value: "semester", label: "per semester" },
  { value: "term", label: "per term" },
  { value: "quarter", label: "per quarter" },
  { value: "month", label: "per month" },
];

const selectClass = "h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";
const money = (v: FormDataEntryValue | null) => Math.max(0, Number(v || 0) || 0);

export function UnitManager({
  propertyId,
  units,
  isPublished,
}: {
  propertyId: string;
  units: Unit[];
  isPublished: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function toggleProperty() {
    const supabase = createClient();
    const { error } = await supabase
      .from("properties")
      .update({
        is_published: !isPublished,
        availability_checked_at: new Date().toISOString(),
      })
      .eq("id", propertyId);
    setStatus(error ? error.message : "Property visibility updated.");
    router.refresh();
  }

  async function setUnitStatus(unitId: string, next: string) {
    const supabase = createClient();
    const { error } = await supabase
      .from("property_units")
      .update({ status: next })
      .eq("id", unitId);
    setStatus(error ? error.message : "Unit updated.");
    router.refresh();
  }

  async function setAllStatus(next: string) {
    const supabase = createClient();
    const { error } = await supabase.from("property_units").update({ status: next }).eq("property_id", propertyId);
    setStatus(error ? error.message : `All units set to ${next}.`);
    router.refresh();
  }

  async function saveUnit(event: FormEvent<HTMLFormElement>, unitId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    if (!title) {
      setStatus("Give the unit a title.");
      return;
    }
    setSaving(true);
    const supabase = createClient();
    const { error } = await supabase
      .from("property_units")
      .update({
        title,
        unit_type: String(form.get("unit_type") || "room"),
        capacity: Math.max(1, Number(form.get("capacity") || 1) || 1),
        furnished: form.get("furnished") === "on",
        rent_base: money(form.get("rent_base")),
        rent_period: String(form.get("rent_period") || "session"),
        fee_agent: money(form.get("fee_agent")),
        fee_agreement: money(form.get("fee_agreement")),
        fee_caution: money(form.get("fee_caution")),
        fee_service: money(form.get("fee_service")),
        amenities: String(form.get("amenities") || "")
          .split(",")
          .map((a) => a.trim())
          .filter(Boolean),
        is_published: form.get("is_published") === "on",
      })
      .eq("id", unitId);
    setSaving(false);
    setStatus(error ? error.message : "Unit saved.");
    if (!error) {
      setEditing(null);
      router.refresh();
    }
  }

  async function addUnit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const supabase = createClient();
    const { error } = await supabase.from("property_units").insert({
      property_id: propertyId,
      title: String(form.get("title")),
      unit_type: String(form.get("unit_type")),
      rent_base: money(form.get("rent_base")),
      rent_period: String(form.get("rent_period") || "session"),
      capacity: Math.max(1, Number(form.get("capacity") || 1) || 1),
      furnished: form.get("furnished") === "on",
      fee_agent: money(form.get("fee_agent")),
      fee_agreement: money(form.get("fee_agreement")),
      fee_caution: money(form.get("fee_caution")),
      fee_service: money(form.get("fee_service")),
      status: "available",
      is_published: true,
    });
    setStatus(error ? error.message : "Unit added.");
    if (!error) {
      formEl.reset();
      router.refresh();
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="secondary" onClick={toggleProperty}>
          {isPublished ? "Unpublish property" : "Publish property"}
        </Button>

        {units.length > 1 ? (
          <select
            defaultValue=""
            aria-label="Set every unit status"
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              e.target.value = "";
              void setAllStatus(v);
            }}
            className="h-10 rounded-full border border-border bg-bg px-3 text-sm"
          >
            <option value="">Set all units…</option>
            {STATES.map((s) => (
              <option key={s.value} value={s.value}>
                Set all: {s.label}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      <div className="divide-y divide-border rounded-md border border-border">
        {units.map((unit) => (
          <div key={unit.id} className="space-y-3 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium">{unit.title}</p>
                <p className="text-muted">
                  ₦{Number(unit.rent_base).toLocaleString()}
                  {unit.rent_period ? ` per ${unit.rent_period}` : ""} · {unit.status}
                  {unit.is_published ? "" : " · hidden"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={unit.status}
                  aria-label={`Status for ${unit.title}`}
                  onChange={(e) => void setUnitStatus(unit.id, e.target.value)}
                  className="h-9 rounded-full border border-border bg-bg px-3 text-xs font-medium"
                >
                  {STATES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setEditing(editing === unit.id ? null : unit.id)}
                  className="h-9 rounded-full border border-border px-3.5 text-xs font-medium hover:bg-surface"
                >
                  {editing === unit.id ? "Close" : "Edit"}
                </button>
              </div>
            </div>

            {editing === unit.id ? (
              <form onSubmit={(e) => saveUnit(e, unit.id)} className="space-y-3 rounded-md border border-border p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Title">
                    <Input name="title" required defaultValue={unit.title} />
                  </Field>
                  <Field label="Type">
                    <select name="unit_type" className={selectClass} defaultValue={unit.unit_type ?? "room"}>
                      {TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Rent (₦)">
                    <Input name="rent_base" type="number" min={0} required defaultValue={Number(unit.rent_base)} />
                  </Field>
                  <Field label="Rent is charged">
                    <select name="rent_period" className={selectClass} defaultValue={unit.rent_period ?? "session"}>
                      {PERIODS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Agent fee (₦)">
                    <Input name="fee_agent" type="number" min={0} defaultValue={Number(unit.fee_agent ?? 0)} />
                  </Field>
                  <Field label="Agreement (₦)">
                    <Input name="fee_agreement" type="number" min={0} defaultValue={Number(unit.fee_agreement ?? 0)} />
                  </Field>
                  <Field label="Caution (₦)">
                    <Input name="fee_caution" type="number" min={0} defaultValue={Number(unit.fee_caution ?? 0)} />
                  </Field>
                  <Field label="Service (₦)">
                    <Input name="fee_service" type="number" min={0} defaultValue={Number(unit.fee_service ?? 0)} />
                  </Field>
                  <Field label="Capacity">
                    <Input name="capacity" type="number" min={1} defaultValue={unit.capacity ?? 1} />
                  </Field>
                  <Field label="Amenities (comma-separated)">
                    <Input name="amenities" defaultValue={(unit.amenities ?? []).join(", ")} />
                  </Field>
                </div>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="furnished" defaultChecked={Boolean(unit.furnished)} />
                    Furnished
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="is_published" defaultChecked={unit.is_published} />
                    Show this unit to students
                  </label>
                </div>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save unit"}
                </Button>
              </form>
            ) : null}
          </div>
        ))}
      </div>

      <form onSubmit={addUnit} className="space-y-3 rounded-md border border-border p-4">
        <h3 className="font-medium">Add unit</h3>
        <Field label="Title"><Input name="title" required /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type">
            <select name="unit_type" className={selectClass} defaultValue="room">
              {TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Rent period">
            <select name="rent_period" className={selectClass} defaultValue="session">
              {PERIODS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input name="rent_base" type="number" min={0} placeholder="Rent (₦)" required />
          <Input name="capacity" type="number" min={1} placeholder="Capacity" defaultValue={1} />
          <Input name="fee_agent" type="number" min={0} placeholder="Agent (₦)" defaultValue={0} />
          <Input name="fee_agreement" type="number" min={0} placeholder="Agreement (₦)" defaultValue={0} />
          <Input name="fee_caution" type="number" min={0} placeholder="Caution (₦)" defaultValue={0} />
          <Input name="fee_service" type="number" min={0} placeholder="Service (₦)" defaultValue={0} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="furnished" />
          Furnished
        </label>
        <Button type="submit">Add unit</Button>
      </form>
      {status ? <p className="text-sm text-muted">{status}</p> : null}
    </div>
  );
}
