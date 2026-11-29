import type { SupabaseClient } from "@supabase/supabase-js";

export type TeamRole = "owner" | "manager" | "staff";

export type MyBusiness = {
  id: string;
  display_name: string;
  business_type: string;
  setup_complete: boolean;
  slug: string | null;
  owner_user_id: string;
  accepting_orders: boolean;
  lat: number | null;
  lng: number | null;
  role: TeamRole;
};

const FIELDS =
  "id, display_name, business_type, setup_complete, slug, owner_user_id, accepting_orders, lat, lng";

/** Businesses the user owns plus the ones they were invited to help run. */
export async function myBusinesses(supabase: SupabaseClient, userId: string): Promise<MyBusiness[]> {
  const [{ data: owned }, { data: memberships }] = await Promise.all([
    supabase.from("business_profiles").select(FIELDS).eq("owner_user_id", userId),
    supabase.from("business_members").select("business_id, role").eq("user_id", userId),
  ]);

  const list: MyBusiness[] = ((owned ?? []) as Omit<MyBusiness, "role">[]).map((b) => ({
    ...b,
    role: "owner" as const,
  }));

  const memberIds = (memberships ?? []).map((m) => m.business_id as string);
  if (memberIds.length) {
    const { data: joined } = await supabase.from("business_profiles").select(FIELDS).in("id", memberIds);
    for (const b of (joined ?? []) as Omit<MyBusiness, "role">[]) {
      const role = (memberships ?? []).find((m) => m.business_id === b.id)?.role as TeamRole | undefined;
      if (!list.some((x) => x.id === b.id)) list.push({ ...b, role: role ?? "staff" });
    }
  }
  return list;
}

/**
 * owner: everything, including money out, plan and team.
 * manager: day-to-day running (listings, units, tenancies, maintenance, reviews, insights).
 * staff: orders, chats/enquiries and viewings only.
 */
const RANK: Record<TeamRole, number> = { staff: 1, manager: 2, owner: 3 };

export function hasRole(role: TeamRole | null | undefined, need: TeamRole) {
  return Boolean(role) && RANK[role as TeamRole] >= RANK[need];
}

export function canManage(role: TeamRole) {
  return hasRole(role, "manager");
}

/** The strongest role the user has across all their businesses (null when they have none). */
export function bestRole(businesses: Pick<MyBusiness, "role">[]): TeamRole | null {
  let best: TeamRole | null = null;
  for (const b of businesses) if (!best || RANK[b.role] > RANK[best]) best = b.role;
  return best;
}

/** Helpful operational links to show staff members when they open a manager/owner-only page. */
export function staffFallbackLinks(businesses: Pick<MyBusiness, "business_type">[]) {
  const types = new Set(businesses.map((b) => b.business_type));
  const links: { href: string; label: string }[] = [];
  if (types.has("housing_provider")) links.push({ href: "/listings/inspections", label: "Inspections" });
  if (types.has("food_vendor")) links.push({ href: "/listings/orders", label: "Orders" });
  if (types.has("campus_service") || types.has("marketplace_seller")) {
    links.push({ href: "/listings/market-orders", label: "Paid orders" });
  }
  if (types.has("housing_provider") || types.has("campus_service") || types.has("marketplace_seller")) {
    links.push({ href: "/listings/enquiries", label: "Enquiries" });
  }
  links.push({ href: "/inbox", label: "Messages" });
  return links;
}
