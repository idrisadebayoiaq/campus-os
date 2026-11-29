"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useMemo, useState } from "react";
import { LocationPicker, type PickedPlace } from "@/components/location-picker";
import { Button, Field, Input } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

type Campus = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  lat?: number | null;
  lng?: number | null;
  institutions:
    | { name: string; short_name: string | null }
    | { name: string; short_name: string | null }[]
    | null;
};

export type EditableApplication = {
  id: string;
  business_type: string;
  status: string;
  business_name: string;
  owner_full_name: string;
  phone: string;
  email: string;
  description: string | null;
  campus_id: string | null;
  service_zones: string[] | null;
  address_text: string | null;
  lat: number | null;
  lng: number | null;
  extra: Record<string, unknown> | null;
};

export type ExistingAppDoc = {
  id: string;
  doc_type: string;
  file_name: string;
  storage_path: string;
  url: string | null;
};

export function ApplicationEditForm({
  application,
  campuses,
  docs,
}: {
  application: EditableApplication;
  campuses: Campus[];
  docs: ExistingAppDoc[];
}) {
  const router = useRouter();
  const [campusQuery, setCampusQuery] = useState("");
  const [campusId, setCampusId] = useState(application.campus_id ?? campuses[0]?.id ?? "");
  const [location, setLocation] = useState<PickedPlace | null>(
    application.lat != null && application.lng != null && application.address_text
      ? { lat: Number(application.lat), lng: Number(application.lng), label: application.address_text }
      : null,
  );
  const [busy, setBusy] = useState<"draft" | "submitted" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const filteredCampuses = useMemo(() => {
    const q = campusQuery.trim().toLowerCase();
    if (!q) return campuses;
    return campuses.filter((campus) => {
      const inst = Array.isArray(campus.institutions) ? campus.institutions[0] : campus.institutions;
      const hay = `${inst?.name || ""} ${inst?.short_name || ""} ${campus.name} ${campus.city || ""} ${campus.state || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [campuses, campusQuery]);

  const activeCampusId = filteredCampuses.some((c) => c.id === campusId)
    ? campusId
    : filteredCampuses[0]?.id || "";
  const activeCampus = campuses.find((c) => c.id === activeCampusId);
  const campusCenter =
    activeCampus?.lat != null && activeCampus?.lng != null
      ? { lat: Number(activeCampus.lat), lng: Number(activeCampus.lng) }
      : null;

  const isTutor = application.business_type === "tutor";
  const proofDocType = application.business_type === "housing_provider" ? "authorization" : "store_proof";
  const existingIdDoc = docs.find((d) => d.doc_type === "owner_id") ?? null;
  const existingProofDoc = docs.find((d) => d.doc_type !== "owner_id") ?? null;
  const extra = (application.extra ?? {}) as { years_operating?: string | null; website_or_social?: string | null };

  async function save(event: FormEvent<HTMLFormElement>, nextStatus: "draft" | "submitted") {
    event.preventDefault();
    setBusy(nextStatus);
    setError(null);
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const idFile = form.get("id_document") as File | null;
    const proofFile = form.get("proof_document") as File | null;

    if (nextStatus === "submitted") {
      if (!isTutor && !location) {
        setBusy(null);
        setError("Select your operating location before submitting.");
        return;
      }
      if (!existingIdDoc && (!idFile || idFile.size === 0)) {
        setBusy(null);
        setError("Upload your owner ID document.");
        return;
      }
      if (!existingProofDoc && (!proofFile || proofFile.size === 0)) {
        setBusy(null);
        setError("Upload your business / teaching proof document.");
        return;
      }
    }

    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setBusy(null);
      setError("Please log in again.");
      return;
    }

    const { error: updateErr } = await supabase
      .from("business_applications")
      .update({
        status: nextStatus,
        business_name: String(form.get("business_name") || "").trim(),
        owner_full_name: String(form.get("owner_full_name") || "").trim(),
        phone: String(form.get("phone") || "").trim(),
        email: String(form.get("email") || "").trim(),
        description: String(form.get("description") || "").trim() || null,
        campus_id: String(form.get("campus_id") || "") || null,
        service_zones: isTutor
          ? []
          : String(form.get("service_zones") || "")
              .split(",")
              .map((z) => z.trim())
              .filter(Boolean),
        address_text: location?.label ?? (String(form.get("address_text") || "").trim() || null),
        lat: location?.lat ?? (Number(form.get("lat")) || null),
        lng: location?.lng ?? (Number(form.get("lng")) || null),
        extra: {
          ...extra,
          years_operating: String(form.get("years_operating") || "").trim() || null,
          website_or_social: String(form.get("website_or_social") || "").trim() || null,
        },
        ...(nextStatus === "submitted" ? { submitted_at: new Date().toISOString() } : {}),
      })
      .eq("id", application.id);

    if (updateErr) {
      setBusy(null);
      setError(updateErr.message);
      return;
    }

    async function replaceDoc(file: File | null, docType: string, oldDoc: ExistingAppDoc | null) {
      if (!file || file.size === 0 || !user) return;
      const path = `${user.id}/${application.id}/${docType}-${Date.now()}-${file.name}`;
      const { error: uploadErr } = await supabase.storage.from("application-docs").upload(path, file, { upsert: false });
      if (uploadErr) throw uploadErr;
      const { error: metaErr } = await supabase.from("application_documents").insert({
        application_id: application.id,
        doc_type: docType,
        storage_path: path,
        file_name: file.name,
        mime_type: file.type,
        size_bytes: file.size,
        uploaded_by: user.id,
      });
      if (metaErr) throw metaErr;
      if (oldDoc) {
        await supabase.from("application_documents").delete().eq("id", oldDoc.id);
        await supabase.storage.from("application-docs").remove([oldDoc.storage_path]);
      }
    }

    try {
      await replaceDoc(idFile, "owner_id", existingIdDoc);
      await replaceDoc(proofFile, proofDocType, existingProofDoc);
    } catch (uploadErr) {
      setBusy(null);
      setError(uploadErr instanceof Error ? `Saved, but document upload failed: ${uploadErr.message}` : "Document upload failed.");
      router.refresh();
      return;
    }

    setBusy(null);
    setMessage(nextStatus === "submitted" ? "Resubmitted for review." : "Draft saved.");
    router.refresh();
  }

  return (
    <form
      onSubmit={(e) => void save(e, "submitted")}
      className="space-y-5 rounded-2xl border border-border p-5"
    >
      <div>
        <h2 className="text-lg font-medium">
          {application.status === "needs_changes" ? "Update and resubmit" : "Complete your application"}
        </h2>
        <p className="mt-1 text-sm text-muted">
          Fix anything requested above, then send it back for review.
        </p>
      </div>

      <Field label="Business / trading name">
        <Input name="business_name" defaultValue={application.business_name} required />
      </Field>
      <Field label="Owner full name">
        <Input name="owner_full_name" defaultValue={application.owner_full_name} required />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone">
          <Input name="phone" defaultValue={application.phone} required />
        </Field>
        <Field label="Email">
          <Input name="email" type="email" defaultValue={application.email} required />
        </Field>
      </div>

      <Field label="Search campus">
        <Input
          value={campusQuery}
          onChange={(e) => setCampusQuery(e.target.value)}
          placeholder="School name, short code, city, or state"
        />
      </Field>
      <Field label={`Campus to serve (${filteredCampuses.length} shown)`}>
        <select
          name="campus_id"
          required
          value={activeCampusId}
          onChange={(e) => setCampusId(e.target.value)}
          className="h-11 w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-fg"
        >
          {!filteredCampuses.length ? <option value="">No campuses match</option> : null}
          {filteredCampuses.map((campus) => {
            const inst = Array.isArray(campus.institutions) ? campus.institutions[0] : campus.institutions;
            return (
              <option key={campus.id} value={campus.id}>
                {inst?.name ? `${inst.name} · ` : ""}
                {campus.name}
                {campus.city ? ` (${campus.city})` : ""}
              </option>
            );
          })}
        </select>
      </Field>

      {isTutor ? null : (
        <Field label="Service zones / neighborhoods (comma-separated)">
          <Input name="service_zones" defaultValue={(application.service_zones ?? []).join(", ")} />
        </Field>
      )}

      <Field label={isTutor ? "Where you are based (optional)" : "Where you operate from"}>
        <LocationPicker
          names={{ address: "address_text", lat: "lat", lng: "lng" }}
          defaultValue={location}
          bias={campusCenter}
          required={!isTutor}
          onChange={setLocation}
          addressLabel={isTutor ? "Your area" : "Operating address"}
          addressHint={isTutor ? "Online tutors can skip this." : "Your shop, kitchen or office."}
        />
      </Field>

      <Field label="Short description">
        <textarea
          name="description"
          rows={4}
          defaultValue={application.description ?? ""}
          className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-fg"
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Years operating (optional)">
          <Input name="years_operating" defaultValue={extra.years_operating ?? ""} />
        </Field>
        <Field label="Website / social (optional)">
          <Input name="website_or_social" defaultValue={extra.website_or_social ?? ""} />
        </Field>
      </div>

      <Field label={existingIdDoc ? `Replace owner ID (current: ${existingIdDoc.file_name})` : "Owner ID document (image or PDF)"}>
        <Input name="id_document" type="file" accept="image/*,application/pdf" required={!existingIdDoc} />
      </Field>
      <Field
        label={
          existingProofDoc
            ? `Replace proof document (current: ${existingProofDoc.file_name})`
            : application.business_type === "housing_provider"
              ? "Ownership / authorization proof"
              : isTutor
                ? "Proof you can teach"
                : "Store / business proof photo"
        }
      >
        <Input name="proof_document" type="file" accept="image/*,application/pdf" required={!existingProofDoc} />
      </Field>

      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {message ? <p className="text-sm text-success">{message}</p> : null}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy !== null}>
          {busy === "submitted" ? "Submitting…" : "Submit for review"}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy !== null}
          onClick={(e) => {
            const formEl = e.currentTarget.form;
            if (formEl) void save({ preventDefault() {}, currentTarget: formEl } as FormEvent<HTMLFormElement>, "draft");
          }}
        >
          {busy === "draft" ? "Saving…" : "Save draft"}
        </Button>
      </div>
    </form>
  );
}
