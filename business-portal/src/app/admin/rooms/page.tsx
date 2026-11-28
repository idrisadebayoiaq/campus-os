import { redirect } from "next/navigation";
import { AdminRoomsManager, type AdminRoom } from "@/components/admin-rooms-manager";
import { Container, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Rooms" };
export const instant = false;

export default async function AdminRoomsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const { q, status } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin/rooms");
  const { data: isStaff } = await supabase.rpc("is_staff");
  if (!isStaff) redirect("/dashboard");

  let query = supabase
    .from("rooms")
    .select("id, title, status, paused_reason, billing, price, member_count, rating_avg, rating_count, featured_until, created_at, business_profiles(display_name, tutor_level)")
    .order("created_at", { ascending: false })
    .limit(100);
  if (status && ["draft", "published", "paused", "closed"].includes(status)) query = query.eq("status", status);
  if (q?.trim()) query = query.ilike("title", `%${q.trim().replace(/[%,]/g, "")}%`);
  const { data } = await query;

  return (
    <Container>
      <div className="space-y-6 py-8 sm:py-12">
        <PageHeader title="Rooms" description="Feature good rooms, pause or close ones that break the rules." />
        <AdminRoomsManager rooms={(data ?? []) as unknown as AdminRoom[]} q={q ?? ""} status={status ?? ""} />
      </div>
    </Container>
  );
}
