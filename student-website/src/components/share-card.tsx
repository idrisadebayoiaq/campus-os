import type { ReactNode } from "react";
import { APK_HREF } from "@/lib/downloads";

/** The frame around every shared post, room and profile: the content, then "open it in the app". */
export function ShareFrame({ children, deepLink, cta }: { children: ReactNode; deepLink: string; cta: string }) {
  return (
    <div className="mx-auto max-w-xl px-4 py-12 sm:py-20">
      <div className="space-y-6 rounded-[2rem] border border-border bg-surface p-6 sm:p-8">{children}</div>
      <div className="mt-6 space-y-3 rounded-[2rem] bg-hero-bg p-6 text-hero-fg">
        <p className="text-lg font-semibold">{cta}</p>
        <p className="text-sm text-hero-muted">CampusOS is the student app for housing, study, food, chat and community.</p>
        <div className="flex flex-wrap gap-3 pt-1">
          <a href={deepLink} className="inline-flex h-11 items-center rounded-full bg-accent px-6 text-sm font-semibold text-on-accent hover:opacity-90">
            Open in the app
          </a>
          <a href={APK_HREF} className="inline-flex h-11 items-center rounded-full border border-white/20 px-6 text-sm font-semibold hover:bg-white/10">
            Get CampusOS
          </a>
        </div>
      </div>
    </div>
  );
}

export function Avatar({ name, url, size = 44 }: { name: string; url?: string | null; size?: number }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" width={size} height={size} className="rounded-full object-cover" style={{ width: size, height: size }} />;
  }
  return (
    <span className="inline-flex items-center justify-center rounded-full bg-accent-soft font-semibold text-fg" style={{ width: size, height: size }}>
      {name.trim().slice(0, 1).toUpperCase() || "C"}
    </span>
  );
}
