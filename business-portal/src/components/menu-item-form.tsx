"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { PhotoPicker } from "@/components/photo-picker";
import { createClient } from "@/lib/supabase/client";
import { uploadNewMedia } from "@/lib/listing-media";
import { Button, Field, Input } from "@/components/ui";

const selectClass = "h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";

export const MENU_CATEGORIES = [
  "Meals",
  "Rice",
  "Swallow",
  "Grills",
  "Burgers",
  "Pizza",
  "Pasta",
  "Bowls",
  "Salads",
  "Sides",
  "Breakfast",
  "Pastry",
  "Quick bites",
  "Coffee",
  "Drinks",
  "Healthy",
  "Other",
] as const;

export function MenuItemForm({ businessId, userId }: { businessId: string; userId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [files, setFiles] = useState<File[]>([]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const supabase = createClient();
    const { data: created, error: insertError } = await supabase
      .from("menu_items")
      .insert({
        business_id: businessId,
        name: String(form.get("name") || "").trim(),
        description: String(form.get("description") || "").trim() || null,
        category: String(form.get("category") || "Meals"),
        price: Number(form.get("price") || 0),
        prep_minutes: Number(form.get("prep_minutes") || 20),
        is_published: true,
        in_stock: true,
      })
      .select("id")
      .single();

    if (insertError || !created) {
      setLoading(false);
      setError(insertError?.message || "Could not save the menu item.");
      return;
    }

    if (files.length) {
      const result = await uploadNewMedia(userId, { column: "menu_item_id", id: created.id }, files);
      if (result.errors.length) {
        setError(`Saved, but ${result.errors.length} upload(s) failed (${result.errors[0]}).`);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    setLoading(false);
    router.push(`/listings/food/${created.id}`);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <PhotoPicker
        files={files}
        onChange={setFiles}
        title="Meal photos"
        hint="First photo is the cover"
        disabled={loading}
      />
      <Field label="Name">
        <Input name="name" required />
      </Field>
      <Field label="Category">
        <select name="category" defaultValue="Meals" className={selectClass} required>
          {MENU_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Price (₦)">
        <Input name="price" type="number" min="0" required />
      </Field>
      <Field label="Prep time">
        <select name="prep_minutes" defaultValue="20" className={selectClass}>
          {[10, 15, 20, 25, 30, 45, 60].map((m) => (
            <option key={m} value={m}>
              {m} minutes
            </option>
          ))}
        </select>
      </Field>
      <Field label="Description">
        <textarea name="description" rows={3} className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm" />
      </Field>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <Button type="submit" disabled={loading}>
        {loading ? "Saving…" : "Save menu item"}
      </Button>
    </form>
  );
}

export type EditableMenuItem = {
  id: string;
  name: string;
  category: string | null;
  price: number;
  prep_minutes: number | null;
  description: string | null;
  in_stock: boolean;
  is_published: boolean;
};

export function MenuItemEditForm({ item }: { item: EditableMenuItem }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const currentCat = item.category || "Meals";
  const categories = MENU_CATEGORIES.some((c) => c.toLowerCase() === currentCat.toLowerCase())
    ? MENU_CATEGORIES
    : [...MENU_CATEGORIES, currentCat];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    if (!name) {
      setStatusMsg("Enter a dish name.");
      return;
    }
    setSaving(true);
    setStatusMsg(null);
    const supabase = createClient();
    const { error } = await supabase
      .from("menu_items")
      .update({
        name,
        category: String(form.get("category") || "Meals"),
        price: Math.max(0, Number(form.get("price") || 0)),
        prep_minutes: Number(form.get("prep_minutes") || 20),
        description: String(form.get("description") || "").trim() || null,
        in_stock: form.get("in_stock") === "on",
        is_published: form.get("is_published") === "on",
      })
      .eq("id", item.id);
    setSaving(false);
    setStatusMsg(error ? error.message : "Dish updated.");
    if (!error) router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-3xl border border-border p-5">
      <h2 className="text-lg font-medium">Dish details</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input name="name" required defaultValue={item.name} />
        </Field>
        <Field label="Category">
          <select name="category" defaultValue={currentCat} className={selectClass}>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Price (₦)">
          <Input name="price" type="number" min="0" required defaultValue={Number(item.price)} />
        </Field>
        <Field label="Prep time">
          <select name="prep_minutes" defaultValue={String(item.prep_minutes ?? 20)} className={selectClass}>
            {[10, 15, 20, 25, 30, 45, 60].map((m) => (
              <option key={m} value={m}>
                {m} minutes
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Description">
        <textarea
          name="description"
          rows={3}
          defaultValue={item.description ?? ""}
          className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
        />
      </Field>
      <div className="flex flex-wrap gap-5 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="in_stock" defaultChecked={item.in_stock} />
          In stock
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="is_published" defaultChecked={item.is_published} />
          Visible on menu
        </label>
      </div>
      {statusMsg ? <p className="text-sm text-muted">{statusMsg}</p> : null}
      <Button type="submit" disabled={saving}>
        {saving ? "Saving…" : "Save changes"}
      </Button>
    </form>
  );
}
