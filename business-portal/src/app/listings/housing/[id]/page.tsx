import { notFound, redirect } from "next/navigation";
import { MediaManager, type MediaRow } from "@/components/media-manager";
import { PropertyEditForm } from "@/components/property-edit-form";
import { SlotManager, type Slot } from "@/components/slot-manager";
import { TeamOnly } from "@/components/team-only";
import { UnitManager } from "@/components/unit-manager";
import { Container, PageHeader } from "@/components/ui";
import { canManage, myBusinesses } from "@/lib/business";
import { createClient } from "@/lib/supabase/server";

export const instant = false;

export default async function ManagePropertyPage({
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

  const { data: property } = await supabase
    .from("properties")
    .select(
      "id, business_id, campus_id, area_id, title, description, address_public, lat, lng, is_published, business_profiles!inner(owner_user_id, display_name, lat, lng), property_units(*)",
    )
    .eq("id", id)
    .maybeSingle();

  if (!property) notFound();
  const { data: addressPrivate } = await supabase.rpc("property_private_address", { p_property: property.id });
  const business = Array.isArray(property.business_profiles)
    ? property.business_profiles[0]
    : property.business_profiles;
  const team = (await myBusinesses(supabase, user.id)).find((b) => b.id === property.business_id);
  if (!team) notFound();
  if (!canManage(team.role)) {
    return <TeamOnly need="manager" what="Editing properties" links={[{ href: "/listings/inspections", label: "Viewings" }]} />;
  }

  const [{ data: areas }, { data: campus }] = await Promise.all([
    supabase.from("campus_areas").select("id, name").eq("campus_id", property.campus_id).order("name"),
    supabase.from("campuses").select("lat, lng").eq("id", property.campus_id).maybeSingle(),
  ]);
  const campusCenter =
    business?.lat != null && business?.lng != null
      ? { lat: business.lat as number, lng: business.lng as number }
      : campus?.lat != null && campus?.lng != null
        ? { lat: campus.lat as number, lng: campus.lng as number }
        : null;

  const { data: mediaRows } = await supabase
    .from("listing_media")
    .select("id, url, kind, caption, is_cover, sort_order, storage_path, unit_id")
    .eq("property_id", property.id)
    .order("sort_order", { ascending: true });

  const allMedia = (mediaRows ?? []) as (MediaRow & { unit_id: string | null })[];
  const propertyMedia = allMedia.filter((m) => !m.unit_id);
  const units = (property.property_units || []) as { id: string; title: string }[];

  const { data: slotRows } = await supabase
    .from("inspection_slots")
    .select("id, starts_at, ends_at, capacity")
    .eq("property_id", property.id)
    .gt("starts_at", new Date().toISOString())
    .order("starts_at", { ascending: true })
    .limit(60);
  const slotIds = (slotRows ?? []).map((s) => s.id);
  const { data: bookings } = slotIds.length
    ? await supabase
        .from("inspection_requests")
        .select("slot_id")
        .in("slot_id", slotIds)
        .in("status", ["requested", "accepted", "rescheduled"])
    : { data: [] as { slot_id: string }[] };
  const slots: Slot[] = (slotRows ?? []).map((s) => ({
    ...s,
    booked: (bookings ?? []).filter((b) => b.slot_id === s.id).length,
  }));

  return (
    <Container>
      <div className="mx-auto max-w-3xl space-y-8 py-8 sm:py-12">
        <PageHeader
          title={property.title}
          description={`${business.display_name} · ${property.is_published ? "Published" : "Draft"}`}
        />

        <PropertyEditForm
          property={{
            id: property.id,
            title: property.title,
            description: property.description,
            area_id: property.area_id,
            address_public: property.address_public,
            address_private: (addressPrivate as string | null) ?? null,
            lat: property.lat,
            lng: property.lng,
          }}
          areas={areas ?? []}
          campusCenter={campusCenter}
        />

        <MediaManager
          userId={user.id}
          target={{ column: "property_id", id: property.id }}
          initial={propertyMedia}
          title="Property photos & videos"
          hint="outside, compound, shared areas"
          minPhotos={3}
        />

        <UnitManager
          propertyId={property.id}
          units={property.property_units || []}
          isPublished={property.is_published}
        />

        <SlotManager propertyId={property.id} slots={slots} />

        {units.length ? (
          <div className="space-y-4">
            <h2 className="text-lg font-medium">Room photos & videos</h2>
            {units.map((unit) => (
              <MediaManager
                key={unit.id}
                userId={user.id}
                target={{ column: "unit_id", id: unit.id, propertyId: property.id }}
                initial={allMedia.filter((m) => m.unit_id === unit.id)}
                title={unit.title}
                hint="bedroom, bathroom, kitchen"
              />
            ))}
          </div>
        ) : null}
      </div>
    </Container>
  );
}
