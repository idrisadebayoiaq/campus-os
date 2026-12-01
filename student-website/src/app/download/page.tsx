import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DownloadButtons } from "@/components/download-buttons";
import { QrCode } from "@/components/qr-code";
import {
  APK_HREF,
  APP_VERSION,
  BUSINESS_APK_HREF,
  BUSINESS_APP_READY,
  BUSINESS_APP_STORE_HREF,
  BUSINESS_PLAY_STORE_HREF,
  PLAY_STORE_HREF,
  PORTAL_URL,
} from "@/lib/downloads";

export const metadata: Metadata = {
  title: "Download CampusOS",
  description: "Get the CampusOS student app, and the CampusOS Business app for tutors, restaurants, landlords and sellers.",
};

const STEPS_ANDROID = [
  "Scan the code with your phone camera, or tap Download APK.",
  "When Android warns about installing from this source, tap Settings and allow it for your browser.",
  "Open the downloaded file and tap Install.",
  "Open CampusOS and sign in. Your account keeps all your data.",
];

const NEW_IN_APP = [
  { title: "Daily study tips", body: "A fresh tip, topic and practice question every day for your course or exam subjects. Save the ones you like." },
  { title: "Roommate finder", body: "Post what you need, see who fits, and chat once you both say yes." },
  { title: "SOS and emergency contacts", body: "Add people you trust. One tap shares your live location with them, only when you press SOS." },
  { title: "Daily streak", body: "Open the app daily and earn ₦1 a day, ₦5 on day 7. Move it to your wallet when you like." },
  { title: "Public and private groups", body: "Make a group open to all, or approve who joins and set level limits." },
  { title: "Celebrations", body: "Birthdays and school big days get a party in the app." },
];

export default function DownloadPage() {
  const studentLink = PLAY_STORE_HREF || APK_HREF;
  const businessLink = BUSINESS_PLAY_STORE_HREF || BUSINESS_APK_HREF || BUSINESS_APP_STORE_HREF;

  return (
    <div className="bg-bg">
      <div className="mx-auto max-w-6xl space-y-14 px-4 py-14 sm:px-6 sm:py-20">
        <header className="max-w-2xl space-y-3">
          <p className="text-sm font-semibold tracking-wide text-accent">Download</p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Get CampusOS on your phone</h1>
          <p className="text-base leading-7 text-muted">
            Two apps, one account system. Students use CampusOS. Tutors, restaurants, landlords and sellers use CampusOS Business.
          </p>
        </header>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-6 rounded-[2rem] bg-hero-bg p-6 text-hero-fg sm:p-8">
            <div>
              <p className="text-sm text-hero-muted">For students</p>
              <h2 className="mt-1 text-2xl font-semibold">CampusOS</h2>
              <p className="mt-2 text-sm leading-6 text-hero-muted">Housing, roommates, study tools, AI tutor, food, marketplace, chat, community and SOS. Version {APP_VERSION}.</p>
            </div>
            <div className="flex flex-wrap items-center gap-6">
              <Suspense fallback={<div className="h-44 w-44 rounded-2xl bg-white/10" />}>
                <QrCode value={studentLink} label="QR code to download the CampusOS student app" />
              </Suspense>
              <div className="min-w-[14rem] flex-1">
                <DownloadButtons tone="onHero" />
              </div>
            </div>
          </section>

          <section className="space-y-6 rounded-[2rem] border border-border bg-surface p-6 sm:p-8">
            <div>
              <p className="text-sm text-muted">For tutors and businesses</p>
              <h2 className="mt-1 text-2xl font-semibold">CampusOS Business</h2>
              <p className="mt-2 text-sm leading-6 text-muted">
                Run orders, classes, rooms and enquiries from your phone, with alerts the moment something happens.
              </p>
            </div>
            {BUSINESS_APP_READY ? (
              <div className="flex flex-wrap items-center gap-6">
                <Suspense fallback={<div className="h-44 w-44 rounded-2xl bg-bg" />}>
                  <QrCode value={businessLink} label="QR code to download the CampusOS Business app" />
                </Suspense>
                <div className="flex min-w-[12rem] flex-1 flex-col gap-3">
                  {BUSINESS_PLAY_STORE_HREF ? <StoreLink href={BUSINESS_PLAY_STORE_HREF} label="Google Play" /> : null}
                  {BUSINESS_APP_STORE_HREF ? <StoreLink href={BUSINESS_APP_STORE_HREF} label="App Store" /> : null}
                  {BUSINESS_APK_HREF ? <StoreLink href={BUSINESS_APK_HREF} label="Download APK" /> : null}
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-2xl bg-bg p-5">
                <p className="font-semibold">Coming soon</p>
                <p className="text-sm leading-6 text-muted">
                  Until the Business app is ready, manage everything in the CampusOS Portal on any browser.
                </p>
                {PORTAL_URL ? (
                  <a href={PORTAL_URL} className="inline-flex h-11 items-center rounded-full bg-accent px-6 text-sm font-semibold text-on-accent hover:opacity-90">
                    Open the Portal
                  </a>
                ) : null}
              </div>
            )}
          </section>
        </div>

        <section className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold">New in the student app</h2>
            <p className="text-sm text-muted">Exam-prep students get housing, roommates and study tools. Food and marketplace are for enrolled students.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {NEW_IN_APP.map((f) => (
              <div key={f.title} className="rounded-2xl border border-border bg-surface p-5">
                <p className="font-semibold">{f.title}</p>
                <p className="mt-1 text-sm leading-6 text-muted">{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="grid gap-8 lg:grid-cols-[1fr_1fr]">
          <div className="space-y-4">
            <h2 className="text-xl font-semibold">Install on Android</h2>
            <ol className="space-y-3">
              {STEPS_ANDROID.map((s, i) => (
                <li key={s} className="flex gap-3 text-sm leading-6">
                  <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold">{i + 1}</span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="space-y-4">
            <h2 className="text-xl font-semibold">On iPhone</h2>
            <p className="text-sm leading-6 text-muted">
              The iPhone version arrives on the App Store. Until then, you can use CampusOS live sessions in your browser, and your school or tutor can reach you by email and SMS.
            </p>
            <h2 className="pt-2 text-xl font-semibold">Need help?</h2>
            <p className="text-sm leading-6 text-muted">
              If the install is blocked, check that you have 150 MB free and that you downloaded from this page. Still stuck? Open the app help, or email the team from the Portal.
            </p>
            <p className="text-sm">
              <Link href="/teach" className="font-medium underline underline-offset-2">
                Teach on CampusOS
              </Link>{" "}
              ·{" "}
              <Link href="/schools" className="font-medium underline underline-offset-2">
                For schools
              </Link>
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

function StoreLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} className="inline-flex h-12 items-center justify-center rounded-full border border-border bg-bg px-6 text-sm font-semibold hover:border-accent">
      {label}
    </a>
  );
}
