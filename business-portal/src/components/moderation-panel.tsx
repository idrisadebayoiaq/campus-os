"use client";

import Link from "next/link";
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
    author: { id: string; name: string; handle: string | null } | null;
    media: { kind: string; path: string }[];
  } | null;
  institution_id: string | null;
  reports: number;
  reasons: string[];
  pending: boolean;
  last_reported_at: string | null;
  author_id: string;
};
export type LogItem = { id: string; actor_name: string; target_type: string; action: string; reason: string; created_at: string };

const MEDIA = (process.env.NEXT_PUBLIC_SUPABASE_URL || "") + "/storage/v1/object/public/post-media/";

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
  const supabase = createClient();

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  const saveSettings = (p: boolean, a: boolean) =>
    run("settings", async () => void (await rpc(supabase, "set_school_social", { p_institution: institutionId, p_posting: p, p_require_approval: a })));

  return (
    <div className="space-y-8">
      {error ? <p className="text-sm text-danger">{error}</p> : null}

      {settings && institutionId ? (
        <section className="space-y-3 rounded-3xl border border-border p-5 sm:p-6">
          <h2 className="text-lg font-semibold">School community settings</h2>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={posting}
              disabled={busy !== null}
              onChange={(e) => {
                setPosting(e.target.checked);
                void saveSettings(e.target.checked, approval);
              }}
            />
            <span>
              <span className="font-medium">Students can post in the school feed</span>
              <span className="block text-muted">Switch off to pause posting for your school (reading stays on).</span>
            </span>
          </label>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={approval}
              disabled={busy !== null}
              onChange={(e) => {
                setApproval(e.target.checked);
                void saveSettings(posting, e.target.checked);
              }}
            />
            <span>
              <span className="font-medium">Approve posts before they show</span>
              <span className="block text-muted">New posts wait here until you approve them.</span>
            </span>
          </label>
        </section>
      ) : null}

      <section className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {[
            { key: "open", label: "Needs a decision" },
            { key: "actioned", label: "Removed" },
            { key: "dismissed", label: "Dismissed" },
          ].map((t) => (
            <Link
              key={t.key}
              href={`?status=${t.key}`}
              className={`rounded-full px-4 py-2 text-sm font-medium ${status === t.key ? "bg-accent text-on-accent" : "border border-border hover:bg-surface"}`}
            >
              {t.label}
            </Link>
          ))}
        </div>

        {!queue.length ? (
          <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">Nothing here. The community is quiet.</p>
        ) : (
          <ul className="space-y-3">
            {queue.map((q) => (
              <li key={q.post_id} className="space-y-3 rounded-2xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <p className="font-medium">
                    {q.post?.author?.name ?? "Student"} {q.post?.author?.handle ? <span className="text-muted">@{q.post.author.handle}</span> : null}
                  </p>
                  <p className="text-xs text-muted">
                    {q.pending ? "Waiting for approval" : null}
                    {q.pending && q.reports ? " · " : null}
                    {q.reports ? `${q.reports} report${q.reports === 1 ? "" : "s"}: ${q.reasons.join(", ")}` : null}
                  </p>
                </div>
                <p className="whitespace-pre-wrap text-sm">{q.post?.body || (q.post?.status === "removed" ? "(removed)" : "")}</p>
                {q.post?.media?.length ? (
                  <div className="flex flex-wrap gap-2">
                    {q.post.media.map((m) =>
                      m.kind === "image" ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img key={m.path} src={MEDIA + m.path} alt="" className="h-24 w-24 rounded-xl object-cover" />
                      ) : (
                        <a key={m.path} href={MEDIA + m.path} target="_blank" rel="noreferrer" className="rounded-xl border border-border px-3 py-2 text-xs">
                          Open {m.kind}
                        </a>
                      ),
                    )}
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {status === "open" ? (
                    <>
                      <Button
                        className="h-9"
                        disabled={busy !== null}
                        onClick={() => {
                          const reason = prompt("Tell the student why (optional)", "It broke the community rules.");
                          if (reason === null) return;
                          void run(q.post_id, async () => void (await rpc(supabase, "moderate_post", { p_post: q.post_id, p_action: "remove", p_reason: reason })));
                        }}
                      >
                        Remove post
                      </Button>
                      <Button variant="secondary" className="h-9" disabled={busy !== null} onClick={() => run(q.post_id, async () => void (await rpc(supabase, "moderate_post", { p_post: q.post_id, p_action: q.pending ? "approve" : "dismiss", p_reason: "" })))}>
                        {q.pending ? "Approve" : "Keep it"}
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-9"
                        disabled={busy !== null}
                        onClick={() => {
                          const days = Number(prompt("Stop this student from posting for how many days?", "3"));
                          if (!days) return;
                          const reason = prompt("Reason (the student will see it)", "") ?? "";
                          void run(`r-${q.post_id}`, async () => void (await rpc(supabase, "restrict_user_posting", { p_user: q.author_id, p_days: days, p_reason: reason })));
                        }}
                      >
                        Pause their posting
                      </Button>
                    </>
                  ) : (
                    <Button variant="secondary" className="h-9" disabled={busy !== null} onClick={() => run(q.post_id, async () => void (await rpc(supabase, "moderate_post", { p_post: q.post_id, p_action: "restore", p_reason: "" })))}>
                      Restore post
                    </Button>
                  )}
                </div>
              </li>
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
                  {l.actor_name} · {l.action} {l.target_type}
                  {l.reason ? <span className="text-muted"> · {l.reason}</span> : null}
                </span>
                <span className="text-muted">{new Date(l.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
