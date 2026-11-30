import type { Metadata } from "next";
import Link from "next/link";
import { PORTAL_URL } from "@/lib/downloads";
import { SUPPORT_EMAIL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "CampusOS for schools",
  description: "Verify students, appoint class reps and student leaders, publish timetables, announce to everyone and keep your school community safe.",
};

const FEATURES = [
  { title: "Verified students", body: "Review student ID uploads and see who is really on your campus." },
  { title: "Student leaders", body: "Appoint a president, class reps and other offices. They get badges and the right tools." },
  { title: "Departments and levels", body: "Students are placed in the right department and level, and join their classes automatically." },
  { title: "Announcements and celebrations", body: "Send news to the whole school, one department or one level, and schedule big days like matriculation. Students get a push alert." },
  { title: "Community moderation", body: "Review reported posts, approve posts before they show, pause a student's posting, or switch posting off." },
  { title: "Lecturers and classes", body: "Approve lecturers, and see attendance by code or by live class." },
];

export default function SchoolsPage() {
  const portal = PORTAL_URL ? PORTAL_URL.replace(/\/$/, "") : "";
  return (
    <div className="bg-bg">
      <section className="bg-hero-bg text-hero-fg">
        <div className="mx-auto max-w-6xl space-y-5 px-4 py-16 sm:px-6 sm:py-24">
          <p className="text-sm font-semibold tracking-wide text-accent">For schools</p>
          <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">One place for your students, leaders and lecturers</h1>
          <p className="max-w-xl text-base leading-7 text-hero-muted sm:text-lg">
            CampusOS connects your campus: verified students, class reps, timetables, announcements and a community your school can moderate.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <a href={portal ? `${portal}/signup/school` : "/download"} className="inline-flex h-12 items-center rounded-full bg-accent px-7 text-sm font-semibold text-on-accent hover:opacity-90">
              Register your school
            </a>
            <Link href="/download" className="inline-flex h-12 items-center rounded-full border border-white/20 px-7 text-sm font-semibold hover:bg-white/10">
              See the student app
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">What your school gets</h2>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-[1.75rem] bg-surface p-6 ring-1 ring-border">
              <h3 className="text-lg font-semibold">{f.title}</h3>
              <p className="mt-2 text-sm leading-6 text-muted">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-surface">
        <div className="mx-auto max-w-6xl space-y-10 px-4 py-14 sm:px-6 sm:py-20">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">How signup works</h2>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-[1.75rem] bg-bg p-6 ring-1 ring-border">
              <p className="text-sm font-semibold text-accent">School authority</p>
              <h3 className="mt-1 text-xl font-semibold">Register your school</h3>
              <ol className="mt-4 space-y-3 text-sm leading-6">
                <li><b>1. Create an account.</b> Sign up as a school authority in the Portal with your email.</li>
                <li>
                  <b>2. Contact support.</b> Email <a className="underline" href={`mailto:${SUPPORT_EMAIL}?subject=School%20authority%20request`}>{SUPPORT_EMAIL}</a> from your
                  official <b>school email</b>, with your school name, your name and role, and the email you used to sign up.
                </li>
                <li><b>3. Send your request.</b> Fill in the school request form in the Portal. It goes straight to our team.</li>
                <li><b>4. Wait on the pending page.</b> You see a Pending page, not a dashboard, until we approve you. We write to you if we need anything.</li>
                <li><b>5. Start using the tools.</b> Once approved, your dashboard opens: verify students, appoint leaders, approve lecturers and announce.</li>
              </ol>
              <a href={portal ? `${portal}/signup/school` : "/download"} className="mt-5 inline-flex h-11 items-center rounded-full bg-accent px-6 text-sm font-semibold text-on-accent hover:opacity-90">
                Sign up as a school
              </a>
            </div>

            <div className="rounded-[1.75rem] bg-bg p-6 ring-1 ring-border">
              <p className="text-sm font-semibold text-accent">Lecturer</p>
              <h3 className="mt-1 text-xl font-semibold">Join your school as a lecturer</h3>
              <ol className="mt-4 space-y-3 text-sm leading-6">
                <li><b>1. Create an account</b> in the Portal with your <b>personal email</b>. This is your login.</li>
                <li><b>2. Apply.</b> Choose your school and department, then add your <b>school email</b> as well as your personal email.</li>
                <li><b>3. Wait for review.</b> Your school authority reviews it. You see a Pending page until a decision is made.</li>
                <li>
                  <b>4. School not listed?</b> Email <a className="underline" href={`mailto:${SUPPORT_EMAIL}?subject=Lecturer%20request`}>{SUPPORT_EMAIL}</a> with your
                  <b> school email</b> and <b>personal email</b>, and we will register the school.
                </li>
                <li><b>5. Teach.</b> Once approved, you can create classes, take attendance, set quizzes and message students.</li>
              </ol>
              <a href={portal ? `${portal}/signup/lecturer` : "/download"} className="mt-5 inline-flex h-11 items-center rounded-full border border-border px-6 text-sm font-semibold hover:bg-surface">
                Sign up as a lecturer
              </a>
            </div>
          </div>
          <p className="text-sm text-muted">
            Then ask your students to download CampusOS and choose your school when they sign up. Read how we protect data in our{" "}
            <Link href="/privacy" className="underline">privacy policy</Link>.
          </p>
        </div>
      </section>    </div>
  );
}
