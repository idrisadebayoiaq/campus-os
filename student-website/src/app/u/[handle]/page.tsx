import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Avatar, ShareFrame } from "@/components/share-card";
import { getPublicProfile } from "@/lib/public-data";

type Props = { params: Promise<{ handle: string }> };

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
      <div className="flex items-center gap-4">
        <Avatar name={p.name} url={p.avatar_url} size={72} />
        <div>
          <h1 className="text-xl font-semibold">{p.name}</h1>
          <p className="text-sm text-muted">@{p.handle}</p>
        </div>
      </div>
      {p.headline ? <p className="font-medium">{p.headline}</p> : null}
      {p.bio ? <p className="whitespace-pre-wrap text-sm leading-6">{p.bio}</p> : null}
      <p className="text-sm text-muted">
        <span className="font-semibold text-fg">{p.followers_count}</span> followers · <span className="font-semibold text-fg">{p.posts_count}</span> posts
      </p>
    </ShareFrame>
  );
}
