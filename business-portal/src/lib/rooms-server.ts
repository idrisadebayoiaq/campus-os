import type { SupabaseClient } from "@supabase/supabase-js";
import { canManage, myBusinesses, type MyBusiness } from "@/lib/business";

export type TutorContext = {
  business: MyBusiness;
  planOk: boolean;
};

/** The tutor business this person runs (they only ever have one). Null when they have none. */
export async function tutorContext(supabase: SupabaseClient, userId: string): Promise<TutorContext | null> {
  const list = (await myBusinesses(supabase, userId)).filter((b) => b.business_type === "tutor" && canManage(b.role));
  const business = list[0];
  if (!business) return null;
  const { data } = await supabase.rpc("tutor_plan_ok", { p_business: business.id });
  return { business, planOk: Boolean(data) };
}

export async function schoolLists(supabase: SupabaseClient) {
  const [{ data: institutions }, { data: campuses }, { data: departments }] = await Promise.all([
    supabase.from("institutions").select("id, name").eq("is_active", true).order("name").limit(500),
    supabase.from("campuses").select("id, name, institution_id").eq("is_active", true).order("name").limit(1000),
    supabase.from("departments").select("id, name, institution_id").order("name").limit(3000),
  ]);
  return {
    institutions: (institutions ?? []) as { id: string; name: string }[],
    campuses: (campuses ?? []) as { id: string; name: string; institution_id: string | null }[],
    departments: (departments ?? []) as { id: string; name: string; institution_id: string | null }[],
  };
}

export async function roomLimits(supabase: SupabaseClient) {
  const [{ data: min }, { data: max }, { data: fee }, { data: release }, { data: refund }] = await Promise.all([
    supabase.rpc("setting_num", { p_key: "room_min_price", p_default: 500 }),
    supabase.rpc("setting_num", { p_key: "room_max_price", p_default: 50000 }),
    supabase.rpc("setting_num", { p_key: "room_share_pct", p_default: 0 }),
    supabase.rpc("setting_num", { p_key: "room_release_hours", p_default: 48 }),
    supabase.rpc("setting_num", { p_key: "room_refund_hours", p_default: 24 }),
  ]);
  return {
    minPrice: Number(min ?? 500),
    maxPrice: Number(max ?? 50000),
    feePct: Number(fee ?? 0),
    releaseHours: Number(release ?? 48),
    refundHours: Number(refund ?? 24),
  };
}
