"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { messageOf, rpc } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

export type QueueItem = {
  post_id: string;
  post: {
    id: string;
    body: string;
    created_at: string;
    status: string;
    is_official?: boolean;
    author: { id: string; name: string; handle: string | null } | null;
    media: { kind: string; path: string }[];
  } | null;
  institution_id: string | null;
  reports: number;
  reasons: string[];
  notes: string[];
  pending: boolean;
  removed: boolean;
  last_reported_at: string | null;
  author_id: string;
};
export type LogItem = { id: string; actor_name: string; target_type: string; action: string; reason: string; created_at: string };

const MEDIA = (process.env.NEXT_PUBLIC_SUPABASE_URL || "") + "/storage/v1/object/public/post-media/";
const mediaUrl = (path: string) => (/^https?:\/\//i.test(path) ? path : MEDIA + path);

const REASONS: Record<string, string> = {
  spam: "Spam",
  harassment: "Bullying",
  abuse: "Hate or abuse",
  scam: "Scam",
  adult: "Sexual content",
  misinformation: "False info",
  other: "Other",
};

const ACTIONS: Record<string, string> = {
  remove: "Removed post",
  restore: "Restored post",
  approve: "Approved post",
  dismiss: "Kept post",
  restrict: "Paused posting",
  unrestrict: "Resumed posting",
};

const STATUSES = [
  { key: "open", label: "Needs a decision" },
  { key: "actioned", label: "Removed" },
  { key: "dismissed", label: "Kept" },
];

const SELECT = "h-9 rounded-2xl border border-border bg-bg px-3 text-sm";
const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function ModerationPanel({
  institutionId,
  status,
  queue,
  log,
  settings,
}: {
  institutionId: string | null;
  status: string;
  queue: QueueItem[];
  log: LogItem[];
  settings: { posting: boolean; approval: boolean } | null;
}) {
  const router = useRouter();
  const [posting, setPosting] = useState(settings?.posting ?? true);
  const [approval, setApproval] = useState(settings?.approval ?? false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const supabase = createClient();

  async function run(key: string, fn: () => Promise<void>, ok?: string) {
    setBusy(key);
    setError(null);
    setDone(null);
    try {
      await fn();
      if (ok) setDone(ok);
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  const saveSettings = (p: boolean, a: boolean) =>
    run("settings", async () => void (await rpc(supabase, "set_school_social", { p_institution: institutionId, p_posting: p, p_require_approval: a })), "Settings saved");

  const announce = () =>
    run(
      "announce",
      async () => {
        await rpc(supabase, "post_create", {
          p: { kind: "post", body: announcement.trim(), official: true, official_institution_id: institutionId, audience: "public", reply_policy: "everyone" },
        });
        setAnnouncement("");
      },
      "Posted to the student feed",
    );

  return (
    <div className="space-y-8">
      {error ? <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-danger">{error}</p> : null}
      {done ? <p className="rounded-2xl bg-surface px-4 py-3 text-sm">{done}</p> : null}

      <section className="space-y-3 rounded-3xl border border-border p-5 sm:p-6">
        <h2 className="text-lg font-semibold">Post to the student feed</h2>
        <textarea
          value={announcement}
          onChange={(e) => setAnnouncement(e.target.value)}
          maxLength={500}
          rows={3}
          placeholder={institutionId ? "Shown to your students with an official badge" : "Shown to every student with an official badge"}
          className="w-full rounded-2xl border border-border bg-bg px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-accent"
        />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted">{500 - announcement.length}</span>
          <Button className="h-9" disabled={busy !== null || !announcement.trim()} onClick={announce}>
            Post
          </Button>
        </div>
      </section>

      {settings && institutionId ? (
        <section className="space-y-3 rounded-3xl border border-border p-5 sm:p-6">
          <h2 className="text-lg font-semibold">Settings</h2>
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={posting}
              disabled={busy !== null}
              onChange={(e) => {
                setPosting(e.target.checked);
                void saveSettings(e.target.checked, approval);
              }}
            />
            Students can post
          </label>
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={approval}
              disabled={busy !== null}
              onChange={(e) => {
                setApproval(e.target.checked);
                void saveSettings(posting, e.target.checked);
              }}
            />
            Approve posts before they show
          </label>
        </section>
      ) : null}

      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Posts</h2>
          <select value={status} onChange={(e) => router.push(`?status=${e.target.value}`)} aria-label="Show" className={SELECT}>
            {STATUSES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        {!queue.length ? (
          <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">Nothing here</p>
        ) : (
          <ul className="space-y-3">
            {queue.map((q) => (
              <QueueRow key={`${status}:${q.post_id}`} item={q} status={status} disabled={busy !== null} run={run} />
            ))}
          </ul>
        )}
      </section>

      {log.length ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Recent decisions</h2>
          <ul className="divide-y divide-border rounded-2xl border border-border text-sm">
            {log.map((l) => (
              <li key={l.id} className="flex flex-wrap justify-between gap-2 px-4 py-3">
                <span>
                  {l.actor_name} · {ACTIONS[l.action] ?? `${l.action} ${l.target_type}`}
                  {l.reason ? <span className="text-muted"> · {l.reason}</span> : null}
                </span>
                <span className="text-muted">{when(l.created_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function QueueRow({
  item: q,
  status,
  disabled,
  run,
}: {
  item: QueueItem;
  status: string;
  disabled: boolean;
  run: (key: string, fn: () => Promise<void>, ok?: string) => Promise<void>;
}) {
  const supabase = createClient();
  const [action, setAction] = useState(status === "open" ? (q.pending ? "approve" : "dismiss") : status === "actioned" ? "restore" : "remove");
  const [note, setNote] = useState("");
  const removing = action.startsWith("remove");
  const pauseDays = action.startsWith("remove_pause_") ? Number(action.split("_").pop()) : 0;

  const options =
    status === "open"
      ? [
          { value: q.pending ? "approve" : "dismiss", label: q.pending ? "Approve" : "Keep it" },
          { value: "remove", label: "Remove" },
          { value: "remove_pause_3", label: "Remove + pause posting 3 days" },
          { value: "remove_pause_7", label: "Remove + pause posting 7 days" },
          { value: "remove_pause_30", label: "Remove + pause posting 30 days" },
        ]
      : status === "actioned"
        ? [{ value: "restore", label: "Restore" }]
        : [
            { value: "remove", label: "Remove" },
            { value: "remove_pause_7", label: "Remove + pause posting 7 days" },
          ];

  const apply = () =>
    run(
      q.post_id,
      async () => {
        const p_action = removing ? "remove" : action;
        await rpc(supabase, "moderate_post", { p_post: q.post_id, p_action, p_reason: removing ? note.trim() : "" });
        if (pauseDays) await rpc(supabase, "restrict_user_posting", { p_user: q.author_id, p_days: pauseDays, p_reason: note.trim() });
      },
      removing ? "Post removed. The student was told." : action === "approve" ? "Approved. The student was told." : "Done",
    );

  const meta = [
    q.pending ? "Waiting for approval" : null,
    q.post?.is_official ? "Official" : null,
    q.reports ? `${q.reports} report${q.reports === 1 ? "" : "s"}: ${q.reasons.map((r) => REASONS[r] ?? r).join(", ")}` : null,
    q.post?.created_at ? when(q.post.created_at) : null,
  ].filter(Boolean);

  return (
    <li className="space-y-3 rounded-2xl border border-border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <p className="font-medium">
          {q.post?.author?.name ?? "Student"} {q.post?.author?.handle ? <span className="text-muted">@{q.post.author.handle}</span> : null}
        </p>
        <p className="text-xs text-muted">{meta.join(" · ")}</p>
      </div>
      {q.post?.body ? <p className="whitespace-pre-wrap text-sm">{q.post.body}</p> : null}
      {q.post?.media?.length ? (
        <div className="flex flex-wrap gap-2">
          {q.post.media.map((m) =>
            m.kind === "image" ? (
              <a key={m.path} href={mediaUrl(m.path)} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={mediaUrl(m.path)} alt="" className="h-24 w-24 rounded-xl object-cover" />
              </a>
            ) : (
              <a key={m.path} href={mediaUrl(m.path)} target="_blank" rel="noreferrer" className="rounded-xl border border-border px-3 py-2 text-xs">
                Open video
              </a>
            ),
          )}
        </div>
      ) : null}
      {q.notes?.length ? (
        <ul className="space-y-1 rounded-xl bg-surface px-3 py-2 text-xs text-muted">
          {q.notes.map((n, i) => (
            <li key={i}>“{n}”</li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <select value={action} onChange={(e) => setAction(e.target.value)} aria-label="Decision" className={SELECT} disabled={disabled || options.length === 1}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {removing ? (
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
            placeholder="Reason (the student sees it)"
            className="h-9 min-w-48 flex-1 rounded-2xl border border-border bg-bg px-3 text-sm outline-none placeholder:text-muted focus:border-accent"
          />
        ) : null}
        <Button className="h-9" variant={removing ? "primary" : "secondary"} disabled={disabled} onClick={apply}>
          Apply
        </Button>
      </div>
    </li>
  );
}
