import { redirect } from "next/navigation";
import { PropertyForm } from "@/components/property-form";
import { TeamOnly } from "@/components/team-only";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { canManage, myBusinesses } from "@/lib/business";
import { createClient } from "@/lib/supabase/server";

export const instant = false;

export default async function NewPropertyPage({
  searchParams,
}: {
  searchParams: Promise<{ business?: string }>;
}) {
  const { business } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const mine = (await myBusinesses(supabase, user.id)).find(
    (b) => b.id === business && b.business_type === "housing_provider" && b.setup_complete,
  );
  if (!mine) redirect("/listings");
  if (!canManage(mine.role)) return <TeamOnly need="manager" what="Adding properties" />;

  const { data: biz } = await supabase.from("business_profiles").select("*").eq("id", mine.id).maybeSingle();
  if (!biz) redirect("/listings");

  const { data: canPublish } = await supabase.rpc("business_can_publish", {
    biz_id: biz.id,
  });
  if (!canPublish) {
    if (mine.role === "owner") redirect(`/setup/${biz.id}`);
    return (
      <Container>
        <div className="py-8 sm:py-12">
          <EmptyState
            title="Setup isn't finished"
            description="The owner still needs to finish the business setup (payment details and policies) before new properties can be added."
          />
        </div>
      </Container>
    );
  }

  const [{ data: areas }, { data: campus }] = await Promise.all([
    supabase.from("campus_areas").select("id, name").eq("campus_id", biz.campus_id).order("name"),
    supabase.from("campuses").select("lat, lng").eq("id", biz.campus_id).maybeSingle(),
  ]);
  const campusCenter =
    biz.lat != null && biz.lng != null
      ? { lat: biz.lat as number, lng: biz.lng as number }
      : campus?.lat != null && campus?.lng != null
        ? { lat: campus.lat as number, lng: campus.lng as number }
        : null;

  return (
    <Container>
      <div className="mx-auto max-w-2xl space-y-8 py-8 sm:py-12">
        <PageHeader
          title="Add property"
          description={`Campus-scoped to your approved CampusOS business · ${biz.display_name}`}
        />
        <PropertyForm
          businessId={biz.id}
          userId={user.id}
          campusId={biz.campus_id}
          campusCenter={campusCenter}
          areas={areas ?? []}
        />
      </div>
    </Container>
  );
}
