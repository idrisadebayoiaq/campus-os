"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useMemo, useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { AUDIENCES, CATEGORIES, LEVELS, messageOf, naira, rpc, type RoomRow } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type Option = { id: string; name: string; institution_id?: string | null };

const selectClass = "h-11 w-full rounded-2xl border border-border bg-bg px-3 text-sm";
const areaClass = "w-full rounded-2xl border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent";

export function RoomForm({
  businessId,
  room,
  institutions,
  campuses,
  departments,
  planOk,
  minPrice,
  maxPrice,
  feePct = 0,
  releaseHours = 48,
  refundHours = 24,
}: {
  businessId: string;
  room?: RoomRow | null;
  institutions: Option[];
  campuses: Option[];
  departments: Option[];
  planOk: boolean;
  minPrice: number;
  maxPrice: number;
  feePct?: number;
  releaseHours?: number;
  refundHours?: number;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(room?.title ?? "");
  const [summary, setSummary] = useState(room?.summary ?? "");
  const [description, setDescription] = useState(room?.description ?? "");
  const [category, setCategory] = useState(room?.category ?? "course");
  const [subject, setSubject] = useState(room?.subject ?? "");
  const [topics, setTopics] = useState((room?.topics ?? []).join(", "));
  const [format, setFormat] = useState(room?.format ?? "live");
  const [audience, setAudience] = useState(room?.audience_type ?? "everyone");
  const [institutionId, setInstitutionId] = useState(room?.institution_id ?? "");
  const [campusId, setCampusId] = useState(room?.campus_id ?? "");
  const [departmentId, setDepartmentId] = useState(room?.department_id ?? "");
  const [level, setLevel] = useState(room?.level ?? "");
  const [allowPrep, setAllowPrep] = useState(room?.allow_prep ?? true);
  const [billing, setBilling] = useState<"free" | "monthly">(room?.billing ?? "free");
  const [price, setPrice] = useState(String(room?.price || ""));
  const [capacity, setCapacity] = useState(room?.capacity ? String(room.capacity) : "");
  const [rules, setRules] = useState(room?.rules ?? "");
  const [chatPolicy, setChatPolicy] = useState(room?.chat_policy ?? "all");
  const [filesPolicy, setFilesPolicy] = useState(room?.files_policy ?? "admins");
  const [cover, setCover] = useState<string | null>(room?.cover_url ?? null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState<"draft" | "publish" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const campusOptions = useMemo(
    () => (institutionId ? campuses.filter((c) => c.institution_id === institutionId) : campuses),
    [campuses, institutionId],
  );
  const departmentOptions = useMemo(
    () => (institutionId ? departments.filter((d) => d.institution_id === institutionId) : departments),
    [departments, institutionId],
  );

  const needsSchool = audience === "school" || audience === "level" || audience === "department";

  async function uploadCover(file: File | undefined) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("Pick a picture under 5 MB.");
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const supabase = createClient();
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase().slice(0, 5);
      const path = `${businessId}/${crypto.randomUUID()}.${ext}`;
      const { error: upErr } = await supabase.storage.from("room-covers").upload(path, file, { contentType: file.type, upsert: false });
      if (upErr) throw upErr;
      setCover(supabase.storage.from("room-covers").getPublicUrl(path).data.publicUrl);
    } catch (e) {
      setError(messageOf(e, "The picture did not upload."));
    } finally {
      setUploading(false);
    }
  }

  async function save(status: "draft" | "published", event?: FormEvent) {
    event?.preventDefault();
    setBusy(status === "draft" ? "draft" : "publish");
    setError(null);
    try {
      const supabase = createClient();
      const saved = await rpc<RoomRow>(supabase, "save_room", {
        p_room: room?.id ?? null,
        p_business: businessId,
        p: {
          title,
          summary,
          description,
          category,
          subject,
          topics: topics.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 8),
          format,
          audience_type: audience,
          institution_id: needsSchool || audience === "campus" ? institutionId || null : null,
          campus_id: audience === "campus" ? campusId || null : null,
          department_id: audience === "department" || (audience === "level" && departmentId) ? departmentId || null : null,
          level: audience === "level" ? level : null,
          allow_prep: allowPrep,
          billing,
          price: billing === "monthly" ? Number(price || 0) : 0,
          capacity: capacity ? Number(capacity) : null,
          rules,
          chat_policy: chatPolicy,
          files_policy: filesPolicy,
          cover_url: cover,
          status: status === "published" ? "published" : room?.status === "published" ? "published" : "draft",
        },
      });
      router.push(`/rooms/${saved.id}`);
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={(e) => save("draft", e)} className="space-y-8">
      <Section title="The basics">
        <Field label="Room title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={4} maxLength={90} placeholder="e.g. JAMB Mathematics Crash Course" />
        </Field>
        <Field label="One-line summary (shown on the card)">
          <Input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={280} placeholder="What students get from this room" />
        </Field>
        <Field label="About this room">
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={5} className={areaClass} placeholder="Who it is for, what you will cover, how classes run" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={selectClass}>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Subject (optional)">
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Mathematics" />
          </Field>
        </div>
        <Field label="Topics (comma separated)">
          <Input value={topics} onChange={(e) => setTopics(e.target.value)} placeholder="Algebra, Trigonometry, Calculus" />
        </Field>
        <Field label="Cover picture (optional)">
          <div className="flex items-center gap-4">
            {cover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={cover} alt="" className="h-20 w-32 rounded-xl object-cover" />
            ) : (
              <div className="flex h-20 w-32 items-center justify-center rounded-xl bg-surface text-xs text-muted">No picture</div>
            )}
            <div className="space-y-2">
              <input type="file" accept="image/*" onChange={(e) => uploadCover(e.target.files?.[0])} disabled={uploading} className="text-sm" />
              {cover ? (
                <button type="button" onClick={() => setCover(null)} className="block text-xs text-muted underline">
                  Remove picture
                </button>
              ) : null}
              {uploading ? <p className="text-xs text-muted">Uploading…</p> : null}
            </div>
          </div>
        </Field>
      </Section>

      <Section title="How it runs">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Format">
            <select value={format} onChange={(e) => setFormat(e.target.value)} className={selectClass}>
              <option value="live">Live classes</option>
              <option value="chat_only">Chat and files only</option>
              <option value="mixed">Live classes and chat</option>
            </select>
          </Field>
          <Field label="Seats (leave empty for no limit)">
            <Input type="number" min={2} max={5000} value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder="e.g. 100" />
          </Field>
          <Field label="Who can write in the room chat">
            <select value={chatPolicy} onChange={(e) => setChatPolicy(e.target.value as "all" | "admins")} className={selectClass}>
              <option value="all">Everyone</option>
              <option value="admins">Only me and admins</option>
            </select>
          </Field>
          <Field label="Who can upload files">
            <select value={filesPolicy} onChange={(e) => setFilesPolicy(e.target.value as "all" | "admins")} className={selectClass}>
              <option value="admins">Only me and admins</option>
              <option value="all">Everyone in the room</option>
            </select>
          </Field>
        </div>
        <Field label="Room rules (shown before someone joins)">
          <textarea value={rules} onChange={(e) => setRules(e.target.value)} rows={3} className={areaClass} placeholder="Be respectful. No spam. Questions in the chat, not during the lesson." />
        </Field>
      </Section>

      <Section title="Who can join">
        <Field label="Audience">
          <select value={audience} onChange={(e) => setAudience(e.target.value as typeof audience)} className={selectClass}>
            {AUDIENCES.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        {needsSchool || audience === "campus" ? (
          <Field label="School">
            <select
              value={institutionId}
              onChange={(e) => {
                setInstitutionId(e.target.value);
                setCampusId("");
                setDepartmentId("");
              }}
              className={selectClass}
            >
              <option value="">Choose a school</option>
              {institutions.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {audience === "campus" ? (
          <Field label="Campus">
            <select value={campusId} onChange={(e) => setCampusId(e.target.value)} className={selectClass}>
              <option value="">Choose a campus</option>
              {campusOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {audience === "department" || audience === "level" ? (
          <Field label={audience === "level" ? "Department (optional)" : "Department"}>
            <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={selectClass}>
              <option value="">{audience === "level" ? "Any department" : "Choose a department"}</option>
              {departmentOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {audience === "level" ? (
          <Field label="Level">
            <select value={level} onChange={(e) => setLevel(e.target.value)} className={selectClass}>
              <option value="">Choose a level</option>
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l} level
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {audience === "everyone" ? (
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" checked={allowPrep} onChange={(e) => setAllowPrep(e.target.checked)} className="mt-1" />
            <span>
              <span className="font-medium">Let exam-prep students join</span>
              <span className="block text-muted">Students preparing for WAEC, JAMB or NECO can find this room.</span>
            </span>
          </label>
        ) : null}
      </Section>

      <Section title="Price">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Billing">
            <select value={billing} onChange={(e) => setBilling(e.target.value as "free" | "monthly")} className={selectClass}>
              <option value="free">Free</option>
              <option value="monthly">Monthly fee</option>
            </select>
          </Field>
          {billing === "monthly" ? (
            <Field label={`Price per month (${naira(minPrice)} to ${naira(maxPrice)})`}>
              <Input type="number" min={minPrice} max={maxPrice} value={price} onChange={(e) => setPrice(e.target.value)} required />
            </Field>
          ) : null}
        </div>
        <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-muted">
          CampusOS keeps {feePct}% of what students pay. Payments are held for {releaseHours} hours (students can ask for a refund in the first {refundHours}), then move to your balance. Your CampusOS plan keeps the room open.
        </p>
      </Section>

      {!planOk ? (
        <p className="rounded-2xl border border-border bg-accent-soft px-4 py-3 text-sm">
          Your CampusOS plan is not active, so you can save this room as a draft but not publish it yet.
        </p>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="secondary" disabled={busy !== null || uploading}>
          {busy === "draft" ? "Saving…" : room ? "Save changes" : "Save as draft"}
        </Button>
        {!room || room.status === "draft" ? (
          <Button type="button" disabled={busy !== null || uploading || !planOk} onClick={() => save("published")}>
            {busy === "publish" ? "Publishing…" : "Publish room"}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-3xl border border-border p-5 sm:p-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
