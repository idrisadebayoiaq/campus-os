"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { LocationPicker } from "@/components/location-picker";
import { Button, Field, Input } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

export type EditableProperty = {
  id: string;
  title: string;
  description: string | null;
  area_id: string | null;
  address_public: string | null;
  address_private: string | null;
  lat: number | null;
  lng: number | null;
};

/** Edit an existing property's details (the create form only handles new properties). */
export function PropertyEditForm({
  property,
  areas,
  campusCenter,
}: {
  property: EditableProperty;
  areas: { id: string; name: string }[];
  campusCenter?: { lat: number; lng: number } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    if (title.length < 3) {
      setStatus("Give the property a title of at least 3 characters.");
      return;
    }
    setSaving(true);
    setStatus(null);
    const supabase = createClient();
    const { error } = await supabase
      .from("properties")
      .update({
        title,
        description: String(form.get("description") || "").trim() || null,
        area_id: String(form.get("area_id") || "") || null,
        address_public: String(form.get("address_public") || "").trim() || null,
        address_private: String(form.get("address_private") || "").trim() || null,
        lat: Number(form.get("lat") || 0) || property.lat,
        lng: Number(form.get("lng") || 0) || property.lng,
        availability_checked_at: new Date().toISOString(),
      })
      .eq("id", property.id);
    setSaving(false);
    if (error) {
      setStatus(error.message);
      return;
    }
    setStatus("Property saved.");
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          Edit property details
        </Button>
        {status ? <p className="text-sm text-muted">{status}</p> : null}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-3xl border border-border p-5">
      <h2 className="text-lg font-medium">Property details</h2>
      <Field label="Property title">
        <Input name="title" required defaultValue={property.title} />
      </Field>
      <Field label="Area">
        <select
          name="area_id"
          defaultValue={property.area_id ?? ""}
          className="h-11 w-full rounded-md border border-border bg-bg px-3 text-sm"
        >
          <option value="">Select area</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Property location">
        <LocationPicker
          names={{ address: "address_public", lat: "lat", lng: "lng" }}
          defaultValue={
            property.lat != null && property.lng != null
              ? { lat: property.lat, lng: property.lng, label: property.address_public ?? "" }
              : null
          }
          bias={campusCenter}
          allowApproximate
          addressLabel="Public address / landmark"
          addressHint="Students see this. Keep it general (street or landmark)."
        />
      </Field>
      <Field label="Exact address (shared only after a viewing is booked)">
        <Input name="address_private" defaultValue={property.address_private ?? ""} placeholder="House number, street" />
      </Field>
      <Field label="Description">
        <textarea
          name="description"
          rows={4}
          defaultValue={property.description ?? ""}
          className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
        />
      </Field>
      {status ? <p className="text-sm text-danger">{status}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save property"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
