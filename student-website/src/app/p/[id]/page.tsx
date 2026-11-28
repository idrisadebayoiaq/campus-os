import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Avatar, ShareFrame } from "@/components/share-card";
import { getPublicPost, postMediaUrl } from "@/lib/public-data";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const post = await getPublicPost(id);
  if (!post) return { title: "Post not found" };
  const image = post.media.find((m) => m.kind === "image");
  const text = post.body.replace(/\s+/g, " ").slice(0, 160);
  return {
    title: `${post.author.name} on CampusOS`,
    description: text,
    openGraph: {
      title: `${post.author.name} on CampusOS`,
      description: text,
      type: "article",
      images: image ? [postMediaUrl(image.path)] : undefined,
    },
    twitter: { card: image ? "summary_large_image" : "summary" },
  };
}

export default function PostPage({ params }: Props) {
  return (
    <Suspense fallback={<div className="mx-auto max-w-xl px-4 py-20 text-sm text-muted">Loading…</div>}>
      <PostContent params={params} />
    </Suspense>
  );
}

async function PostContent({ params }: Props) {
  const { id } = await params;
  const post = await getPublicPost(id);
  if (!post) notFound();
  return (
    <ShareFrame deepLink={`campusos://post/${post.id}`} cta="See the full conversation in CampusOS">
      <div className="flex items-center gap-3">
        <Avatar name={post.author.name} url={post.author.avatar_url} />
        <div>
          <p className="font-semibold">{post.author.name}</p>
          {post.author.handle ? <p className="text-sm text-muted">@{post.author.handle}</p> : null}
        </div>
      </div>
      <p className="whitespace-pre-wrap text-base leading-7">{post.body}</p>
      {post.media.length ? (
        <div className="grid gap-2">
          {post.media.slice(0, 4).map((m) =>
            m.kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={m.path} src={postMediaUrl(m.path)} alt="" className="w-full rounded-2xl object-cover" />
            ) : m.kind === "video" ? (
              <video key={m.path} src={postMediaUrl(m.path)} controls preload="metadata" className="w-full rounded-2xl" />
            ) : null,
          )}
        </div>
      ) : null}
      <p className="text-sm text-muted">
        {new Date(post.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })} · {post.like_count} likes · {post.reply_count} replies
      </p>
    </ShareFrame>
  );
}
