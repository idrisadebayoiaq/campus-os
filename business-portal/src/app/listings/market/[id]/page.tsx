import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { MarketEditForm, type EditableMarketListing } from "@/components/market-form";
import { MediaManager, type MediaRow } from "@/components/media-manager";
import { TeamOnly } from "@/components/team-only";
import { Container, PageHeader } from "@/components/ui";
import { canManage, myBusinesses } from "@/lib/business";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Edit listing" };
export const instant = false;

export default async function ManageMarketListingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: listing } = await supabase
    .from("marketplace_listings")
    .select("id, title, description, price, kind, category, condition, pickup_point_id, status, campus_id, seller_user_id, business_id")
    .eq("id", id)
    .maybeSingle();
  if (!listing) notFound();
  if (listing.seller_user_id !== user.id) {
    const team = (await myBusinesses(supabase, user.id)).find((b) => b.id === listing.business_id);
    if (!team) notFound();
    if (!canManage(team.role)) return <TeamOnly need="manager" what="Editing listings" />;
  }

  const [{ data: media }, { data: pickupPoints }] = await Promise.all([
    supabase
      .from("listing_media")
      .select("id, url, kind, caption, is_cover, sort_order, storage_path")
      .eq("market_listing_id", listing.id)
      .order("sort_order", { ascending: true }),
    supabase
      .from("pickup_points")
      .select("id, name")
      .eq("campus_id", listing.campus_id)
      .eq("is_active", true)
      .order("name"),
  ]);

  return (
    <Container>
      <div className="mx-auto max-w-3xl space-y-8 py-8 sm:py-12">
        <PageHeader
          title={listing.title}
          description={`${listing.kind} · ${listing.category}${
            listing.price != null ? ` · ₦${Number(listing.price).toLocaleString()}` : ""
          }`}
        />
        <MarketEditForm
          listing={listing as unknown as EditableMarketListing}
          pickupPoints={pickupPoints ?? []}
        />
        <MediaManager
          userId={user.id}
          target={{ column: "market_listing_id", id: listing.id }}
          initial={(media ?? []) as MediaRow[]}
          title="Photos & videos"
          hint="First photo is the cover"
        />
        <Link href="/listings" className="inline-block text-sm text-muted hover:text-fg">
          ← Back to listings
        </Link>
      </div>
    </Container>
  );
}
