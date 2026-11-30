"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { Button, Field, Input } from "@/components/ui";
import { uploadPublicMedia } from "@/lib/media";
import { createClient } from "@/lib/supabase/client";
import { initialsFromName } from "@/lib/nav";

export type ProfileData = {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  preferredName: string;
  phone: string;
  avatarUrl: string | null;
};

export type BusinessLink = { id: string; name: string; role: string };

export type OfficeHourDraft = {
  day_of_week: number;
  start_time: string;
  end_time: string;
  venue: string;
  notes: string;
};

export type LecturerProfileData = {
  staffTitle: string;
  bio: string;
  qualifications: string;
  researchInterests: string[];
  officeLocation: string;
  websiteUrl: string;
  showEmailPublic: boolean;
  officeHours: OfficeHourDraft[];
};

export type AuthorityProfileData = {
  title: string;
  scope: string;
  scopeLabel: string;
  bio: string;
  responsibilities: string;
  officeLocation: string;
  officeHours: string;
  contactEmail: string;
  showEmailPublic: boolean;
  showPhonePublic: boolean;
};

type Status = { ok: boolean; text: string } | null;

const DAY_OPTS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

function Card({ title, description, children, danger }: { title: string; description?: string; children: ReactNode; danger?: boolean }) {
  return (
    <section className={`space-y-4 rounded-2xl border p-5 ${danger ? "border-red-500/40" : "border-border"}`}>
      <div className="space-y-1">
        <h2 className={`text-lg font-medium ${danger ? "text-red-600 dark:text-red-400" : ""}`}>{title}</h2>
        {description ? <p className="text-sm text-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Note({ status }: { status: Status }) {
  if (!status) return null;
  return <p className={`text-sm ${status.ok ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>{status.text}</p>;
}

/**
 * Everyone manages their own profile here. `minimal` (support and admin accounts) only
 * gets photo, name and password: no phone, business links or account deletion.
 */
export function ProfileForm({
  profile,
  minimal,
  businesses,
  lecturer,
  authority,
  blockers,
}: {
  profile: ProfileData;
  minimal: boolean;
  businesses: BusinessLink[];
  lecturer: LecturerProfileData | null;
  authority: AuthorityProfileData | null;
  blockers: string[];
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [first, setFirst] = useState(profile.firstName);
  const [last, setLast] = useState(profile.lastName);
  const [preferred, setPreferred] = useState(profile.preferredName);
  const [phone, setPhone] = useState(profile.phone);
  const [avatar, setAvatar] = useState(profile.avatarUrl);

  const [title, setTitle] = useState(lecturer?.staffTitle ?? "");
  const [lectBio, setLectBio] = useState(lecturer?.bio ?? "");
  const [qualifications, setQualifications] = useState(lecturer?.qualifications ?? "");
  const [research, setResearch] = useState((lecturer?.researchInterests ?? []).join(", "));
  const [officeLoc, setOfficeLoc] = useState(lecturer?.officeLocation ?? "");
  const [website, setWebsite] = useState(lecturer?.websiteUrl ?? "");
  const [lectShowEmail, setLectShowEmail] = useState(lecturer?.showEmailPublic ?? false);
  const [officeHours, setOfficeHours] = useState<OfficeHourDraft[]>(lecturer?.officeHours ?? []);

  const [authTitle, setAuthTitle] = useState(authority?.title ?? "");
  const [authScope, setAuthScope] = useState(authority?.scope ?? "school");
  const [authScopeLabel, setAuthScopeLabel] = useState(authority?.scopeLabel ?? "");
  const [authOfficeLoc, setAuthOfficeLoc] = useState(authority?.officeLocation ?? "");
  const [authOfficeHours, setAuthOfficeHours] = useState(authority?.officeHours ?? "");
  const [authResp, setAuthResp] = useState(authority?.responsibilities ?? "");
  const [authBio, setAuthBio] = useState(authority?.bio ?? "");
  const [authEmail, setAuthEmail] = useState(authority?.contactEmail ?? "");
  const [authShowEmail, setAuthShowEmail] = useState(authority?.showEmailPublic ?? false);
  const [authShowPhone, setAuthShowPhone] = useState(authority?.showPhonePublic ?? false);

  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [closing, setClosing] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deletePw, setDeletePw] = useState("");

  const display = preferred.trim() || `${first} ${last}`.trim() || profile.email.split("@")[0];
  const say = (key: string, ok: boolean, text: string) => setStatus((s) => ({ ...s, [key]: { ok, text } }));

  async function saveDetails() {
    setBusy("details");
    const supabase = createClient();
    const payload: Record<string, unknown> = {
      first_name: first.trim() || null,
      last_name: last.trim() || null,
      preferred_name: preferred.trim() || null,
      full_name: `${first.trim()} ${last.trim()}`.trim() || null,
      updated_at: new Date().toISOString(),
    };
    if (!minimal) payload.phone = phone.trim() || null;
    let { error } = await supabase.from("profiles").update(payload).eq("id", profile.userId);
    if (error) ({ error } = await supabase.from("profiles").insert({ id: profile.userId, ...payload }));
    setBusy(null);
    if (error) return say("details", false, error.message);
    say("details", true, "Saved.");
    router.refresh();
  }

  async function uploadPhoto(file: File) {
    if (file.size > 5 * 1024 * 1024) return say("photo", false, "Choose a photo under 5 MB.");
    setBusy("photo");
    const supabase = createClient();
    const ext = file.type.includes("png") ? "png" : file.type.includes("webp") ? "webp" : "jpg";
    const path = `${profile.userId}/${Date.now()}.${ext}`;
    let url: string;
    try {
      ({ url } = await uploadPublicMedia("avatars", path, file, { upsert: true }));
    } catch (e) {
      setBusy(null);
      return say("photo", false, e instanceof Error ? e.message : "Upload failed.");
    }
    let { error } = await supabase.from("profiles").update({ avatar_url: url }).eq("id", profile.userId);
    if (error) ({ error } = await supabase.from("profiles").insert({ id: profile.userId, avatar_url: url }));
    setBusy(null);
    if (error) return say("photo", false, error.message);
    setAvatar(url);
    say("photo", true, "Photo updated.");
    router.refresh();
  }

  async function removePhoto() {
    setBusy("photo");
    const { error } = await createClient().from("profiles").update({ avatar_url: null }).eq("id", profile.userId);
    setBusy(null);
    if (error) return say("photo", false, error.message);
    setAvatar(null);
    say("photo", true, "Photo removed.");
    router.refresh();
  }

  async function savePassword() {
    if (pw.length < 8) return say("password", false, "Use at least 8 characters.");
    if (pw !== pw2) return say("password", false, "The two passwords don't match.");
    setBusy("password");
    const { error } = await createClient().auth.updateUser({ password: pw });
    setBusy(null);
    if (error) return say("password", false, error.message);
    setPw("");
    setPw2("");
    say("password", true, "Password changed.");
  }

  async function saveLecturer() {
    setBusy("lecturer");
    const supabase = createClient();
    const { error: err1 } = await supabase.rpc("update_my_lecturer_profile", {
      p: {
        staff_title: title.trim() || null,
        bio: lectBio.trim() || null,
        qualifications: qualifications.trim() || null,
        research_interests: research
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 12),
        office_location: officeLoc.trim() || null,
        website_url: website.trim() || null,
        show_email_public: lectShowEmail,
      },
    });
    if (err1) {
      setBusy(null);
      return say("lecturer", false, err1.message);
    }
    const cleanSlots = officeHours
      .filter((s) => s.start_time && s.end_time)
      .map((s) => ({
        day_of_week: s.day_of_week,
        start_time: s.start_time,
        end_time: s.end_time,
        venue: s.venue.trim() || null,
        notes: s.notes.trim() || null,
      }));
    const { error: err2 } = await supabase.rpc("save_lecturer_general_office_hours", { p_slots: cleanSlots });
    setBusy(null);
    if (err2) return say("lecturer", false, err2.message);
    say("lecturer", true, "Lecturer profile saved.");
    router.refresh();
  }

  async function saveAuthority() {
    setBusy("authority");
    const { error } = await createClient().rpc("update_my_authority_profile", {
      p: {
        title: authTitle.trim() || null,
        scope: authScope,
        scope_label: authScopeLabel.trim() || null,
        office_location: authOfficeLoc.trim() || null,
        office_hours: authOfficeHours.trim() || null,
        responsibilities: authResp.trim() || null,
        bio: authBio.trim() || null,
        contact_email: authEmail.trim() || null,
        show_email_public: authShowEmail,
        show_phone_public: authShowPhone,
      },
    });
    setBusy(null);
    say("authority", !error, error ? error.message : "Authority profile saved.");
    if (!error) router.refresh();
  }

  async function deleteAccount() {
    if (confirmText.trim() !== "DELETE") return say("delete", false, "Type DELETE to confirm.");
    setBusy("delete");
    const supabase = createClient();
    const auth = await supabase.auth.signInWithPassword({ email: profile.email, password: deletePw });
    if (auth.error) {
      setBusy(null);
      return say("delete", false, "That password is not right.");
    }
    const { error } = await supabase.rpc("delete_my_account", { p_confirm: "DELETE" });
    if (error) {
      setBusy(null);
      return say("delete", false, error.message);
    }
    await supabase.auth.signOut();
    router.push("/");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <Card title="Photo">
        <div className="flex items-center gap-4">
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatar} alt="" className="h-20 w-20 rounded-full border border-border object-cover" />
          ) : (
            <span className="inline-flex h-20 w-20 items-center justify-center rounded-full bg-accent text-xl font-semibold text-on-accent">
              {initialsFromName(display)}
            </span>
          )}
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadPhoto(f);
                e.target.value = "";
              }}
            />
            <Button type="button" variant="secondary" disabled={busy === "photo"} onClick={() => fileRef.current?.click()}>
              {busy === "photo" ? "Working…" : "Choose photo"}
            </Button>
            {avatar ? (
              <Button type="button" variant="ghost" disabled={busy === "photo"} onClick={removePhoto}>
                Remove
              </Button>
            ) : null}
          </div>
        </div>
        <Note status={status.photo ?? null} />
      </Card>

      <Card title="Your details">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name">
            <Input value={first} onChange={(e) => setFirst(e.target.value)} />
          </Field>
          <Field label="Last name">
            <Input value={last} onChange={(e) => setLast(e.target.value)} />
          </Field>
        </div>
        <Field label="Preferred name">
          <Input value={preferred} onChange={(e) => setPreferred(e.target.value)} placeholder="What should CampusOS call you?" />
        </Field>
        {!minimal ? (
          <Field label="Phone number">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="e.g. 0801 234 5678" />
          </Field>
        ) : null}
        <Field label="Email">
          <Input value={profile.email} readOnly disabled />
        </Field>
        <p className="text-xs text-muted">Contact support to change your sign-in email.</p>
        <Note status={status.details ?? null} />
        <Button type="button" disabled={busy === "details"} onClick={saveDetails}>
          {busy === "details" ? "Saving…" : "Save details"}
        </Button>
      </Card>

      {lecturer !== null ? (
        <Card title="Lecturer public profile" description="Shown to students when they view your lecturer profile.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Staff title">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Senior Lecturer" />
            </Field>
            <Field label="Office location">
              <Input value={officeLoc} onChange={(e) => setOfficeLoc(e.target.value)} placeholder="e.g. Room 204, Faculty of Science" />
            </Field>
          </div>
          <Field label="Qualifications">
            <Input value={qualifications} onChange={(e) => setQualifications(e.target.value)} placeholder="e.g. PhD Computer Science, MSc AI" />
          </Field>
          <Field label="Research interests (comma-separated)">
            <Input value={research} onChange={(e) => setResearch(e.target.value)} placeholder="Distributed Systems, Machine Learning" />
          </Field>
          <Field label="Website (optional)">
            <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://..." />
          </Field>
          <Field label="Bio">
            <textarea
              value={lectBio}
              onChange={(e) => setLectBio(e.target.value)}
              rows={3}
              placeholder="Short summary of your teaching and focus areas"
              className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-fg"
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={lectShowEmail} onChange={(e) => setLectShowEmail(e.target.checked)} />
            Show institutional email on my lecturer profile
          </label>

          <div className="space-y-3 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">General office hours</p>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  setOfficeHours((prev) => [...prev, { day_of_week: 1, start_time: "10:00", end_time: "12:00", venue: "", notes: "" }])
                }
              >
                + Add slot
              </Button>
            </div>
            {officeHours.map((slot, idx) => (
              <div key={idx} className="grid grid-cols-1 gap-2 rounded-xl border border-border p-3 sm:grid-cols-5">
                <select
                  value={slot.day_of_week}
                  onChange={(e) =>
                    setOfficeHours((prev) => prev.map((s, i) => (i === idx ? { ...s, day_of_week: Number(e.target.value) } : s)))
                  }
                  className="h-10 rounded-md border border-border bg-bg px-2 text-sm"
                >
                  {DAY_OPTS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
                <Input
                  type="time"
                  value={slot.start_time}
                  onChange={(e) =>
                    setOfficeHours((prev) => prev.map((s, i) => (i === idx ? { ...s, start_time: e.target.value } : s)))
                  }
                />
                <Input
                  type="time"
                  value={slot.end_time}
                  onChange={(e) =>
                    setOfficeHours((prev) => prev.map((s, i) => (i === idx ? { ...s, end_time: e.target.value } : s)))
                  }
                />
                <Input
                  value={slot.venue}
                  placeholder="Venue"
                  onChange={(e) =>
                    setOfficeHours((prev) => prev.map((s, i) => (i === idx ? { ...s, venue: e.target.value } : s)))
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setOfficeHours((prev) => prev.filter((_, i) => i !== idx))}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>

          <Note status={status.lecturer ?? null} />
          <Button type="button" variant="secondary" disabled={busy === "lecturer"} onClick={saveLecturer}>
            {busy === "lecturer" ? "Saving…" : "Save lecturer profile"}
          </Button>
        </Card>
      ) : null}

      {authority !== null ? (
        <Card title="School authority profile" description="Shown to students when they view your official office profile.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Office title">
              <Input value={authTitle} onChange={(e) => setAuthTitle(e.target.value)} placeholder="e.g. Dean of Student Affairs" />
            </Field>
            <Field label="Scope">
              <select
                value={authScope}
                onChange={(e) => setAuthScope(e.target.value)}
                className="h-11 w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-fg"
              >
                <option value="school">Whole school</option>
                <option value="faculty">Faculty</option>
                <option value="department">Department</option>
              </select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Faculty / department name (if scoped)">
              <Input value={authScopeLabel} onChange={(e) => setAuthScopeLabel(e.target.value)} placeholder="e.g. Faculty of Engineering" />
            </Field>
            <Field label="Office location">
              <Input value={authOfficeLoc} onChange={(e) => setAuthOfficeLoc(e.target.value)} placeholder="e.g. Senate Building, Floor 2" />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Office hours">
              <Input value={authOfficeHours} onChange={(e) => setAuthOfficeHours(e.target.value)} placeholder="Mon–Fri, 9:00 AM – 3:00 PM" />
            </Field>
            <Field label="Public contact email (optional)">
              <Input value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} placeholder="dean.students@school.edu.ng" />
            </Field>
          </div>
          <Field label="Responsibilities">
            <textarea
              value={authResp}
              onChange={(e) => setAuthResp(e.target.value)}
              rows={2}
              placeholder="What students should reach out to this office for"
              className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-fg"
            />
          </Field>
          <Field label="Bio">
            <textarea
              value={authBio}
              onChange={(e) => setAuthBio(e.target.value)}
              rows={2}
              placeholder="Short background or note for students"
              className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-fg"
            />
          </Field>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={authShowEmail} onChange={(e) => setAuthShowEmail(e.target.checked)} />
              Show contact email publicly
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={authShowPhone} onChange={(e) => setAuthShowPhone(e.target.checked)} />
              Show phone publicly
            </label>
          </div>
          <Note status={status.authority ?? null} />
          <Button type="button" variant="secondary" disabled={busy === "authority"} onClick={saveAuthority}>
            {busy === "authority" ? "Saving…" : "Save authority profile"}
          </Button>
        </Card>
      ) : null}

      {!minimal && businesses.length ? (
        <Card title="Your businesses">
          <div className="divide-y divide-border rounded-xl border border-border text-sm">
            {businesses.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <span className="font-medium">{b.name}</span>
                  <span className="ml-2 text-xs capitalize text-muted">{b.role}</span>
                </div>
                <Link href={`/setup/${b.id}`} className="text-xs font-medium underline underline-offset-2">
                  Setup
                </Link>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <Card title="Password">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="New password">
            <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          </Field>
          <Field label="Repeat new password">
            <Input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
          </Field>
        </div>
        <Note status={status.password ?? null} />
        <Button type="button" variant="secondary" disabled={busy === "password" || !pw} onClick={savePassword}>
          {busy === "password" ? "Saving…" : "Change password"}
        </Button>
      </Card>

      {!minimal ? (
        <Card
          danger
          title="Delete account"
          description="Closes your account and takes your businesses offline. This cannot be undone."
        >
          {blockers.length ? (
            <div className="space-y-1 text-sm">
              <p className="font-medium">Before you can delete your account:</p>
              <ul className="list-disc space-y-1 pl-5 text-muted">
                {blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          ) : closing ? (
            <div className="space-y-4">
              <Field label="Type DELETE to confirm">
                <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
              </Field>
              <Field label="Your password">
                <Input type="password" value={deletePw} onChange={(e) => setDeletePw(e.target.value)} autoComplete="current-password" />
              </Field>
              <Note status={status.delete ?? null} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" className="border-red-500/50 text-red-600 dark:text-red-400" disabled={busy === "delete"} onClick={deleteAccount}>
                  {busy === "delete" ? "Deleting…" : "Delete my account"}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setClosing(false)}>
                  Keep my account
                </Button>
              </div>
            </div>
          ) : (
            <Button type="button" variant="secondary" className="border-red-500/50 text-red-600 dark:text-red-400" onClick={() => setClosing(true)}>
              Delete my account
            </Button>
          )}
        </Card>
      ) : null}
    </div>
  );
}
