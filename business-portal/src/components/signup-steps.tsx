import { SUPPORT_EMAIL } from "@/lib/legal";
import { supportMailto } from "@/lib/staff-request";

type Step = { title: string; body: string };

const SCHOOL: Step[] = [
  { title: "Create your account", body: "Sign up below with the email you want to log in with. Confirm it from the link we email you." },
  {
    title: "Tell us your school and contact support",
    body: `After signing in you'll send your request: school name, your official school email and your login email. Then email ${SUPPORT_EMAIL} from your school email so we can confirm it really is the school.`,
  },
  { title: "Wait on the pending page", body: "You'll see a Pending screen while CampusOS checks. We notify you by email and in the portal." },
  { title: "Your school tools unlock", body: "Once linked you can verify students, set departments, appoint class reps and approve lecturers." },
];

const LECTURER: Step[] = [
  { title: "Create your account", body: "Sign up below with your personal email. This is the email you'll log in with." },
  {
    title: "Apply with both emails",
    body: "After signing in, send your lecturer application with your personal email and your school email, plus your school, department and staff details.",
  },
  { title: "Wait on the pending page", body: "Your school authority reviews it. You'll see a Pending screen until they decide." },
  { title: "Your class tools unlock", body: "Once approved you can create classes, share join codes and post announcements." },
];

export function SignupSteps({ kind }: { kind: "school" | "lecturer" }) {
  const steps = kind === "school" ? SCHOOL : LECTURER;
  const help =
    kind === "school"
      ? supportMailto("School authority request", ["School name:", "School email:", "My portal login email:", "My name and title:"])
      : supportMailto("Lecturer request: my school isn't on CampusOS", ["School name:", "My school email:", "My personal email (portal login):", "My name and department:"]);
  return (
    <div className="space-y-4 rounded-2xl border border-border bg-surface p-4">
      <p className="text-sm font-semibold">{kind === "school" ? "How school authority sign-up works" : "How lecturer sign-up works"}</p>
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3 text-sm">
            <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold">{i + 1}</span>
            <span>
              <span className="block font-medium">{s.title}</span>
              <span className="mt-0.5 block text-xs leading-5 text-muted">{s.body}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="border-t border-border pt-3 text-xs leading-5 text-muted">
        {kind === "school" ? "Need to talk to someone first? " : "School not on CampusOS yet? "}
        <a href={help} className="font-medium text-fg underline underline-offset-2">
          Email {SUPPORT_EMAIL}
        </a>{" "}
        {kind === "school"
          ? "from your school email with your school name."
          : "with your school email and your personal email, and we'll register your school."}
      </p>
    </div>
  );
}
