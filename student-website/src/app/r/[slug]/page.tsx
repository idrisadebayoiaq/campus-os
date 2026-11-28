import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Avatar, ShareFrame } from "@/components/share-card";
import { ROOM_CATEGORY_LABEL, getPublicRoom, naira } from "@/lib/public-data";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const room = await getPublicRoom(slug);
  if (!room) return { title: "Room not found" };
  const price = room.billing === "free" ? "Free" : `${naira(room.price)} a month`;
  const description = `${room.summary || `A ${ROOM_CATEGORY_LABEL[room.category] ?? "learning"} room by ${room.tutor}.`} ${price}.`;
  return {
    title: room.title,
    description,
    openGraph: { title: room.title, description, type: "website", images: room.cover_url ? [room.cover_url] : undefined },
    twitter: { card: room.cover_url ? "summary_large_image" : "summary" },
  };
}

export default function RoomPage({ params }: Props) {
  return (
    <Suspense fallback={<div className="mx-auto max-w-xl px-4 py-20 text-sm text-muted">Loading…</div>}>
      <RoomContent params={params} />
    </Suspense>
  );
}

async function RoomContent({ params }: Props) {
  const { slug } = await params;
  const room = await getPublicRoom(slug);
  if (!room) notFound();
  return (
    <ShareFrame deepLink={`campusos://rooms/${room.id}`} cta={room.billing === "free" ? "Join this room for free in CampusOS" : "Join this room in CampusOS"}>
      {room.cover_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={room.cover_url} alt="" className="h-48 w-full rounded-2xl object-cover" />
      ) : null}
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          {ROOM_CATEGORY_LABEL[room.category] ?? "Room"}
          {room.subject ? ` · ${room.subject}` : ""}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{room.title}</h1>
        {room.summary ? <p className="text-base leading-7 text-muted">{room.summary}</p> : null}
      </div>
      <div className="flex items-center gap-3">
        <Avatar name={room.tutor} url={room.tutor_logo} />
        <div>
          <p className="text-sm text-muted">Tutor</p>
          <p className="font-semibold">{room.tutor}</p>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3 text-center">
        <Fact label="Price" value={room.billing === "free" ? "Free" : `${naira(room.price)}/mo`} />
        <Fact label="Students" value={String(room.member_count)} />
        <Fact label="Rating" value={room.rating_count ? `★ ${Number(room.rating_avg).toFixed(1)}` : "New"} />
      </div>
      {room.audience_type !== "everyone" ? (
        <p className="rounded-2xl bg-bg px-4 py-3 text-sm text-muted">This room is for a specific group of students. The app shows whether you can join.</p>
      ) : null}
    </ShareFrame>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-bg px-3 py-3">
      <p className="text-base font-semibold">{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
}
