import type { Metadata } from "next";
import Link from "next/link";
import { PORTAL_URL } from "@/lib/downloads";

export const metadata: Metadata = {
  title: "CampusOS for schools",
  description: "Verify students, appoint class reps and student leaders, publish timetables, announce to everyone and keep your school community safe.",
};

const FEATURES = [
  { title: "Verified students", body: "Review student ID uploads and see who is really on your campus." },
  { title: "Student leaders", body: "Appoint a president, class reps and other offices. They get badges and the right tools." },
  { title: "Departments and levels", body: "Students are placed in the right department and level, and join their classes automatically." },
  { title: "Announcements", body: "Send news to the whole school, one department or one level. Students get a push alert." },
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
        <div className="mx-auto max-w-3xl space-y-4 px-4 py-14 sm:px-6 sm:py-20">
          <h2 className="text-2xl font-semibold tracking-tight">How to start</h2>
          <ol className="space-y-3 text-sm leading-6">
            <li>1. Create a school authority account in the Portal.</li>
            <li>2. CampusOS links your account to your school. You can then verify students and appoint leaders.</li>
            <li>3. Ask your students to download CampusOS and choose your school when they sign up.</li>
          </ol>
          <p className="text-sm text-muted">Students and parents can read how we protect data in our <Link href="/privacy" className="underline">privacy policy</Link>.</p>
        </div>
      </section>
    </div>
  );
}
