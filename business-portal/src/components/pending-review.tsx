import { SignOutButton } from "@/components/sign-out-button";
import { ButtonLink, Container } from "@/components/ui";
import { SUPPORT_EMAIL } from "@/lib/legal";
import { supportMailto, type StaffRequest } from "@/lib/staff-request";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

const COPY = {
  school: {
    label: "School authority",
    waitingFor: "CampusOS staff",
    steps: [
      "Request sent",
      "CampusOS confirms your school with your official school email",
      "We link your account to the school and your tools unlock",
    ],
    reapply: "/apply/school",
  },
  lecturer: {
    label: "Lecturer",
    waitingFor: "your school authority",
    steps: [
      "Application sent",
      "Your school authority checks your school email and staff details",
      "Your class tools unlock once you're approved",
    ],
    reapply: "/apply/lecturer",
  },
} as const;

/** Shown in place of the dashboard while a school authority or lecturer request is under review. */
export function PendingReview({ request: r, email }: { request: StaffRequest; email?: string | null }) {
  const c = COPY[r.kind];
  const rejected = r.status === "rejected" || r.status === "needs_changes";
  const helpSubject = rejected ? `${c.label} request: ${r.schoolName}` : `${c.label} request status: ${r.schoolName}`;
  const help = supportMailto(helpSubject, [
    `Name: ${r.fullName}`,
    `School: ${r.schoolName}`,
    `School email: ${r.schoolEmail}`,
    `Personal email (portal login): ${r.contactEmail || email || ""}`,
    "",
    "Message:",
  ]);

  return (
    <Container className="py-8 sm:py-12">
      <div className="mx-auto max-w-xl space-y-6">
        <section className="space-y-4 rounded-3xl bg-hero-bg p-6 text-hero-fg sm:p-8">
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${
              rejected ? "bg-red-500/20 text-red-200" : "bg-accent/25 text-hero-fg"
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${rejected ? "bg-red-300" : "animate-pulse bg-accent"}`} />
            {rejected ? (r.status === "needs_changes" ? "Needs changes" : "Not approved") : "Pending review"}
          </span>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {rejected ? "We couldn't approve this request yet" : `Your ${c.label.toLowerCase()} request is being reviewed`}
          </h1>
          <p className="text-sm leading-6 text-hero-muted">
            {rejected
              ? r.reviewNote || "Please check your details and send the request again, or contact support with your school email."
              : `We've sent your request to ${c.waitingFor}. You'll get a notification and an email when it's decided. Your tools show up here automatically, so there's nothing else to do right now.`}
          </p>
        </section>

        {!rejected ? (
          <ol className="space-y-3 rounded-2xl border border-border bg-surface p-5">
            {c.steps.map((s, i) => (
              <li key={s} className="flex items-start gap-3 text-sm">
                <span
                  className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    i === 0 ? "bg-accent text-on-accent" : i === 1 ? "bg-accent-soft ring-2 ring-accent" : "bg-accent-soft text-muted"
                  }`}
                >
                  {i === 0 ? "✓" : i + 1}
                </span>
                <span className={i === 2 ? "text-muted" : ""}>{s}</span>
              </li>
            ))}
          </ol>
        ) : null}

        <section className="space-y-3 rounded-2xl border border-border p-5 text-sm">
          <h2 className="font-semibold">What you sent</h2>
          <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[9rem_1fr]">
            <dt className="text-muted">Name</dt>
            <dd>{r.fullName}</dd>
            {r.title ? (
              <>
                <dt className="text-muted">Title</dt>
                <dd>{r.title}</dd>
              </>
            ) : null}
            <dt className="text-muted">School</dt>
            <dd>{r.schoolName}</dd>
            <dt className="text-muted">School email</dt>
            <dd className="break-all">{r.schoolEmail}</dd>
            <dt className="text-muted">{r.kind === "lecturer" ? "Personal email" : "Login email"}</dt>
            <dd className="break-all">{r.contactEmail || email}</dd>
            <dt className="text-muted">Sent</dt>
            <dd>{when(r.submittedAt)}</dd>
          </dl>
        </section>

        <div className="flex flex-wrap items-center gap-2">
          {rejected ? <ButtonLink href={c.reapply}>Update and send again</ButtonLink> : <ButtonLink href="/dashboard" variant="secondary">Check status</ButtonLink>}
          <a href={help} className="inline-flex h-11 items-center rounded-full border border-border px-5 text-sm font-medium hover:border-accent">
            Contact support
          </a>
          <SignOutButton />
        </div>
        <p className="text-xs text-muted">
          Waiting more than two working days? Email {SUPPORT_EMAIL} from your school email and include the details above.
        </p>
      </div>
    </Container>
  );
}
