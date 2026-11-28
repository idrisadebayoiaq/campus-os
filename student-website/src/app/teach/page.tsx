import type { Metadata } from "next";
import Link from "next/link";
import { PORTAL_URL } from "@/lib/downloads";

export const metadata: Metadata = {
  title: "Teach on CampusOS",
  description: "Open a room, teach live, share files, set quizzes and get paid. You keep 100% of what students pay.",
};

const STEPS = [
  { title: "Apply", body: "Create a tutor account in the Portal and send your details. We review it, usually within a day or two." },
  { title: "Open a room", body: "Pick a subject, who can join (everyone, one school, one level, or exam-prep students) and whether it is free or monthly." },
  { title: "Teach", body: "Add a weekly timetable. Students are reminded, and you start the class with one tap. Share files, set timed quizzes and run debates." },
  { title: "Get paid", body: "Student payments reach your balance after a short refund window. CampusOS takes 0% of room payments." },
];

const FEATURES = [
  { title: "Live classes", body: "Voice or video in your room, with reminders and attendance." },
  { title: "Files and AI", body: "Upload notes and past questions. Students can ask the AI about them." },
  { title: "Quizzes", body: "Timed, auto-marked, with a leaderboard. Draft questions from your notes with AI." },
  { title: "Debates", body: "Timed turns for two sides, then a vote. Get an AI summary when it ends." },
  { title: "Groups", body: "Split a big room into small study groups, each with its own chat." },
  { title: "Reviews and trust", body: "Reviews from students who attended build your tutor level and badge." },
];

export default function TeachPage() {
  return (
    <div className="bg-bg">
      <section className="bg-hero-bg text-hero-fg">
        <div className="mx-auto max-w-6xl space-y-5 px-4 py-16 sm:px-6 sm:py-24">
          <p className="text-sm font-semibold tracking-wide text-accent">For tutors</p>
          <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">Teach students across Nigeria, from your phone or laptop</h1>
          <p className="max-w-xl text-base leading-7 text-hero-muted sm:text-lg">
            Open a room, teach live, share files and set quizzes. Free or paid, you keep 100% of what students pay. A CampusOS plan of ₦3,000 a month keeps your rooms open.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <a
              href={PORTAL_URL ? `${PORTAL_URL.replace(/\/$/, "")}/signup/business?type=tutor` : "/download"}
              className="inline-flex h-12 items-center rounded-full bg-accent px-7 text-sm font-semibold text-on-accent hover:opacity-90"
            >
              Become a tutor
            </a>
            <Link href="/download" className="inline-flex h-12 items-center rounded-full border border-white/20 px-7 text-sm font-semibold hover:bg-white/10">
              Get the student app
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">How it works</h2>
        <ol className="mt-8 grid gap-4 md:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-[1.75rem] bg-surface p-6 ring-1 ring-border">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold">{i + 1}</span>
              <h3 className="mt-3 text-lg font-semibold">{s.title}</h3>
              <p className="mt-2 text-sm leading-6 text-muted">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="bg-surface">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Everything a room needs</h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-[1.75rem] bg-bg p-6 ring-1 ring-border">
                <h3 className="text-lg font-semibold">{f.title}</h3>
                <p className="mt-2 text-sm leading-6 text-muted">{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
        <h2 className="text-2xl font-semibold tracking-tight">Straight answers</h2>
        <div className="mt-6 space-y-3">
          {[
            ["What does it cost?", "A CampusOS plan of ₦3,000 a month, the same for every tutor. CampusOS keeps 0% of what students pay for your rooms."],
            ["When do I get paid?", "Payments are held for 48 hours so students can ask for a refund if they have not attended. Then they move to your balance and you can withdraw to your bank."],
            ["Can I teach for free?", "Yes. You choose free or monthly for each room."],
            ["Who can join my room?", "Anyone on CampusOS, or just one school, campus, department or level. You can also open it to exam-prep students."],
          ].map(([q, a]) => (
            <details key={q} className="group rounded-2xl bg-surface px-5 py-4 ring-1 ring-border open:ring-accent">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-semibold">
                {q}
                <span className="text-accent transition group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 text-sm leading-6 text-muted">{a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
