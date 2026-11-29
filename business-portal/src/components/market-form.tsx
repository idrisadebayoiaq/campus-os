"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { PhotoPicker } from "@/components/photo-picker";
import { createClient } from "@/lib/supabase/client";
import { uploadNewMedia } from "@/lib/listing-media";
import { Button, Field, Input } from "@/components/ui";

const selectClass = "h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";

export const MARKET_CATEGORIES = [
  { value: "electronics", label: "Electronics" },
  { value: "phones", label: "Phones & accessories" },
  { value: "books", label: "Books & notes" },
  { value: "fashion", label: "Fashion" },
  { value: "room essentials", label: "Room & home" },
  { value: "print", label: "Printing & stationery" },
  { value: "services", label: "Services & repairs" },
  { value: "sports", label: "Sports" },
  { value: "beauty", label: "Beauty & care" },
  { value: "other", label: "Other" },
] as const;

export const MARKET_CONDITIONS = [
  { value: "", label: "Not applicable" },
  { value: "new", label: "New" },
  { value: "like_new", label: "Like new" },
  { value: "good", label: "Good" },
  { value: "fair", label: "Fair" },
] as const;

export const MARKET_STATUSES = [
  { value: "active", label: "Live" },
  { value: "sold", label: "Sold" },
  { value: "removed", label: "Hidden" },
] as const;

export function MarketForm({
  businessId,
  campusId,
  sellerUserId,
  pickupPoints,
  isCommercial,
  defaultKind,
}: {
  businessId: string;
  campusId: string;
  sellerUserId: string;
  pickupPoints: { id: string; name: string }[];
  isCommercial: boolean;
  defaultKind: "goods" | "service";
}) {
  const router = useRouter();
  const [kind, setKind] = useState<"goods" | "service">(defaultKind);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [files, setFiles] = useState<File[]>([]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const selectedKind = String(form.get("kind") || defaultKind);
    const supabase = createClient();
    const { data: created, error: insertError } = await supabase
      .from("marketplace_listings")
      .insert({
        business_id: businessId,
        seller_user_id: sellerUserId,
        campus_id: campusId,
        kind: selectedKind,
        title: String(form.get("title") || "").trim(),
        description: String(form.get("description") || "").trim() || null,
        price: Number(form.get("price") || 0) || null,
        category: String(form.get("category") || "other"),
        condition: selectedKind === "service" ? null : String(form.get("condition") || "") || null,
        pickup_point_id: String(form.get("pickup_point") || "") || null,
        is_commercial: isCommercial,
        status: "active",
        expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .select("id")
      .single();

    if (insertError || !created) {
      setLoading(false);
      setError(insertError?.message || "Could not publish the listing.");
      return;
    }

    if (files.length) {
      const result = await uploadNewMedia(sellerUserId, { column: "market_listing_id", id: created.id }, files);
      if (result.errors.length) {
        setError(`Saved, but ${result.errors.length} upload(s) failed (${result.errors[0]}).`);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    setLoading(false);
    router.push(`/listings/market/${created.id}`);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <PhotoPicker
        files={files}
        onChange={setFiles}
        title="Photos and videos"
        hint="First photo is the cover"
        disabled={loading}
      />
      <Field label="Kind">
        <select
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as "goods" | "service")}
          className={selectClass}
        >
          <option value="goods">Goods</option>
          <option value="service">Service</option>
        </select>
      </Field>
      <Field label="Title">
        <Input name="title" required />
      </Field>
      <Field label="Category">
        <select
          name="category"
          defaultValue={defaultKind === "service" ? "services" : "electronics"}
          className={selectClass}
          required
        >
          {MARKET_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Price (₦)">
        <Input name="price" type="number" min="0" placeholder="Leave blank if negotiable" />
      </Field>
      {kind === "goods" ? (
        <Field label="Condition">
          <select name="condition" defaultValue="good" className={selectClass}>
            {MARKET_CONDITIONS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      {pickupPoints.length ? (
        <Field label="Campus pickup point">
          <select name="pickup_point" defaultValue="" className={selectClass}>
            <option value="">Agree in chat</option>
            {pickupPoints.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label="Description">
        <textarea name="description" rows={3} className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm" />
      </Field>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <Button type="submit" disabled={loading}>
        {loading ? (files.length ? "Publishing…" : "Publishing…") : "Publish listing"}
      </Button>
    </form>
  );
}

export type EditableMarketListing = {
  id: string;
  kind: "goods" | "service";
  title: string;
  description: string | null;
  price: number | null;
  category: string;
  condition: string | null;
  pickup_point_id: string | null;
  status: string;
};

export function MarketEditForm({
  listing,
  pickupPoints,
}: {
  listing: EditableMarketListing;
  pickupPoints: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [kind, setKind] = useState<"goods" | "service">(listing.kind);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const hasKnownCat = MARKET_CATEGORIES.some((c) => c.value === listing.category);
  const categories = hasKnownCat
    ? MARKET_CATEGORIES
    : [...MARKET_CATEGORIES, { value: listing.category, label: listing.category }];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    if (title.length < 2) {
      setStatusMsg("Enter a title.");
      return;
    }
    const nextStatus = String(form.get("status") || listing.status);
    setSaving(true);
    setStatusMsg(null);
    const supabase = createClient();
    const patch: Record<string, unknown> = {
      kind,
      title,
      category: String(form.get("category") || listing.category),
      price: Number(form.get("price") || 0) || null,
      condition: kind === "service" ? null : String(form.get("condition") || "") || null,
      pickup_point_id: String(form.get("pickup_point") || "") || null,
      description: String(form.get("description") || "").trim() || null,
      status: nextStatus,
      updated_at: new Date().toISOString(),
    };
    if (nextStatus === "active") {
      patch.expires_at = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    }
    const { error } = await supabase.from("marketplace_listings").update(patch).eq("id", listing.id);
    setSaving(false);
    setStatusMsg(error ? error.message : "Listing saved.");
    if (!error) router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-3xl border border-border p-5">
      <h2 className="text-lg font-medium">Listing details</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Title">
          <Input name="title" required defaultValue={listing.title} />
        </Field>
        <Field label="Status">
          <select name="status" defaultValue={listing.status === "expired" ? "removed" : listing.status} className={selectClass}>
            {MARKET_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kind">
          <select
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as "goods" | "service")}
            className={selectClass}
          >
            <option value="goods">Goods</option>
            <option value="service">Service</option>
          </select>
        </Field>
        <Field label="Category">
          <select name="category" defaultValue={listing.category} className={selectClass} required>
            {categories.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Price (₦)">
          <Input name="price" type="number" min="0" defaultValue={listing.price ?? ""} placeholder="Negotiable" />
        </Field>
        {kind === "goods" ? (
          <Field label="Condition">
            <select name="condition" defaultValue={listing.condition ?? ""} className={selectClass}>
              {MARKET_CONDITIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {pickupPoints.length ? (
          <Field label="Campus pickup point">
            <select name="pickup_point" defaultValue={listing.pickup_point_id ?? ""} className={selectClass}>
              <option value="">Agree in chat</option>
              {pickupPoints.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>
      <Field label="Description">
        <textarea
          name="description"
          rows={3}
          defaultValue={listing.description ?? ""}
          className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
        />
      </Field>
      {statusMsg ? <p className="text-sm text-muted">{statusMsg}</p> : null}
      <Button type="submit" disabled={saving}>
        {saving ? "Saving…" : "Save changes"}
      </Button>
    </form>
  );
}
