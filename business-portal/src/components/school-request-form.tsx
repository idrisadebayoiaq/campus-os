"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

type Institution = { id: string; name: string; short_name: string | null };

export function SchoolRequestForm({
  defaultEmail,
  defaultName,
  defaults,
}: {
  defaultEmail?: string | null;
  defaultName?: string | null;
  defaults?: { school_name?: string; school_email?: string; title?: string; phone?: string; note?: string };
}) {
  const router = useRouter();
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [institutionId, setInstitutionId] = useState("");
  const [schoolName, setSchoolName] = useState(defaults?.school_name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    void createClient()
      .from("institutions")
      .select("id, name, short_name")
      .eq("is_active", true)
      .order("name")
      .then(({ data }) => setInstitutions((data as Institution[]) || []));
  }, []);

  function pick(id: string) {
    setInstitutionId(id);
    const i = institutions.find((x) => x.id === id);
    if (i) setSchoolName(i.name);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const { error: rpcError } = await createClient().rpc("submit_school_access_request", {
      p_school_name: schoolName,
      p_school_email: String(form.get("school_email") || ""),
      p_contact_email: String(form.get("contact_email") || ""),
      p_full_name: String(form.get("full_name") || ""),
      p_title: String(form.get("title") || "") || null,
      p_phone: String(form.get("phone") || "") || null,
      p_note: String(form.get("note") || "") || null,
      p_institution: institutionId || null,
    });
    setLoading(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-xl border border-border p-5">
      <Field label="Your full name">
        <Input name="full_name" required defaultValue={defaultName || ""} />
      </Field>
      <Field label="Your title at the school">
        <Input name="title" placeholder="e.g. Registrar, Dean of Student Affairs" defaultValue={defaults?.title} />
      </Field>
      <Field label="School">
        <select
          value={institutionId}
          onChange={(e) => pick(e.target.value)}
          className="h-11 w-full rounded-md border border-border bg-bg px-3 text-sm"
        >
          <option value="">My school isn't listed</option>
          {institutions.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
              {i.short_name ? ` (${i.short_name})` : ""}
            </option>
          ))}
        </select>
      </Field>
      <Field label="School name">
        <Input value={schoolName} onChange={(e) => setSchoolName(e.target.value)} required placeholder="Full name of your school" />
      </Field>
      <Field label="Official school email">
        <Input name="school_email" type="email" required placeholder="registrar@school.edu.ng" defaultValue={defaults?.school_email} />
      </Field>
      <Field label="Your login email (personal)">
        <Input name="contact_email" type="email" required defaultValue={defaultEmail || ""} />
      </Field>
      <Field label="Phone number (optional)">
        <Input name="phone" type="tel" placeholder="080…" defaultValue={defaults?.phone} />
      </Field>
      <Field label="Anything else we should know">
        <textarea
          name="note"
          rows={3}
          defaultValue={defaults?.note}
          className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
          placeholder="Staff ID, your office, or how we can confirm you"
        />
      </Field>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <Button type="submit" disabled={loading}>
        {loading ? "Sending…" : "Send request"}
      </Button>
    </form>
  );
}
