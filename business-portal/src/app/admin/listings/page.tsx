import { redirect } from "next/navigation";
import { ListingModeration, type MarketModerationItem } from "@/components/listing-moderation";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Listings moderation" };
export const instant = false;

type Rel<T> = T | T[] | null;
const one = <T,>(v: Rel<T>) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function AdminListingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: roles } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id);
  const isStaff = (roles ?? []).some((r) =>
    ["admin", "moderator"].includes(r.role),
  );
  if (!isStaff) {
    return (
      <Container>
        <div className="py-8 sm:py-12">
          <EmptyState
            title="Staff only"
            description="Only admins and moderators can moderate listings."
          />
        </div>
      </Container>
    );
  }

  const [{ data: properties }, { data: marketRows }] = await Promise.all([
    supabase
      .from("properties")
      .select(
        "id, title, is_published, verification_label, campus_id, business_profiles(display_name), property_units(id, title, status, is_published)",
      )
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("marketplace_listings")
      .select(
        "id, title, kind, category, price, status, is_commercial, seller_user_id, created_at, business_profiles(display_name)",
      )
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  const sellerIds = [...new Set((marketRows ?? []).filter((m) => !one(m.business_profiles as Rel<{ display_name: string }>)).map((m) => m.seller_user_id))];
  const { data: sellerNames } = sellerIds.length
    ? await supabase.rpc("student_first_names", { p_ids: sellerIds })
    : { data: [] };
  const nameOf = (id: string) =>
    ((sellerNames ?? []) as { id: string; first_name: string }[]).find((s) => s.id === id)?.first_name || "Student seller";

  const market: MarketModerationItem[] = (marketRows ?? []).map((m) => {
    const biz = one(m.business_profiles as Rel<{ display_name: string }>);
    return {
      id: m.id,
      title: m.title,
      kind: m.kind,
      category: m.category,
      price: m.price == null ? null : Number(m.price),
      status: m.status,
      is_commercial: Boolean(m.is_commercial),
      seller_name: biz?.display_name ?? nameOf(m.seller_user_id),
    };
  });

  return (
    <Container>
      <div className="space-y-8 py-8 sm:py-12">
        <PageHeader
          title="Listings moderation"
          description="Housing verification, visibility, and marketplace inventory."
        />
        {!properties?.length && !market.length ? (
          <EmptyState title="No listings" description="New housing and marketplace listings show up here." />
        ) : (
          <ListingModeration properties={properties ?? []} market={market} />
        )}
      </div>
    </Container>
  );
}
