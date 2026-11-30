import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Avatar, ShareFrame } from "@/components/share-card";
import { getPublicProfile } from "@/lib/public-data";

type Props = { params: Promise<{ handle: string }> };

function safeHref(raw: string): string | null {
  const t = raw.trim();
  return /^https?:\/\//i.test(t) ? t : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { handle } = await params;
  const p = await getPublicProfile(handle);
  if (!p) return { title: "Profile not found" };
  const description = p.headline || p.bio || `${p.name} is on CampusOS.`;
  return {
    title: `${p.name} (@${p.handle})`,
    description,
    openGraph: { title: `${p.name} on CampusOS`, description, type: "profile", images: p.avatar_url ? [p.avatar_url] : undefined },
  };
}

export default function ProfilePage({ params }: Props) {
  return (
    <Suspense fallback={<div className="mx-auto max-w-xl px-4 py-20 text-sm text-muted">Loading…</div>}>
      <ProfileContent params={params} />
    </Suspense>
  );
}

async function ProfileContent({ params }: Props) {
  const { handle } = await params;
  const p = await getPublicProfile(handle);
  if (!p) notFound();
  return (
    <ShareFrame deepLink={`campusos://people/handle/${p.handle}`} cta={`Follow ${p.name.split(" ")[0]} on CampusOS`}>
      {p.banner_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.banner_url} alt="" className="h-32 w-full rounded-xl object-cover" />
      ) : null}
      <div className="flex items-center gap-4">
        <Avatar name={p.name} url={p.avatar_url} size={72} />
        <div>
          <h1 className="text-xl font-semibold">{p.name}</h1>
          <p className="text-sm text-muted">@{p.handle}</p>
          {p.school ? (
            <p className="text-xs text-muted">
              {p.school}
              {p.department ? ` · ${p.department}` : ""}
            </p>
          ) : null}
        </div>
      </div>

      {p.badges.length ? (
        <div className="flex flex-wrap gap-2">
          {p.badges.map((b, i) => (
            <span key={`${b.kind}-${i}`} className="rounded-full bg-surface px-3 py-1 text-xs font-medium">
              {b.detail ? `${b.label} · ${b.detail}` : b.label}
            </span>
          ))}
        </div>
      ) : null}

      {p.headline ? <p className="font-medium">{p.headline}</p> : null}
      {p.bio ? <p className="whitespace-pre-wrap text-sm leading-6">{p.bio}</p> : null}

      {p.interests.length ? (
        <div className="flex flex-wrap gap-2">
          {p.interests.map((item) => (
            <span key={item} className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted">
              {item}
            </span>
          ))}
        </div>
      ) : null}

      {p.links.length ? (
        <div className="flex flex-wrap gap-3 text-sm">
          {p.links.map((l, idx) => {
            const href = safeHref(l.url);
            if (!href) return null;
            return (
              <a key={`${href}-${idx}`} href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                {l.label || href.replace(/^https?:\/\/(www\.)?/i, "")}
              </a>
            );
          })}
        </div>
      ) : null}

      <p className="text-sm text-muted">
        <span className="font-semibold text-fg">{p.followers_count}</span> followers · <span className="font-semibold text-fg">{p.posts_count}</span> posts
      </p>
    </ShareFrame>
  );
}
