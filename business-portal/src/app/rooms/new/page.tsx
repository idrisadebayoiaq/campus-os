import { redirect } from "next/navigation";
import { RoomForm } from "@/components/room-form";
import { TeamOnly } from "@/components/team-only";
import { Container, PageHeader } from "@/components/ui";
import { canManage, myBusinesses } from "@/lib/business";
import { roomLimits, schoolLists, tutorContext } from "@/lib/rooms-server";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "New room" };
export const instant = false;

export default async function NewRoomPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/rooms/new");

  const ctx = await tutorContext(supabase, user.id);
  if (!ctx) {
    const tutorBiz = (await myBusinesses(supabase, user.id)).find((b) => b.business_type === "tutor");
    if (tutorBiz && !canManage(tutorBiz.role)) {
      return <TeamOnly need="manager" what="Creating rooms" links={[{ href: "/inbox", label: "Messages" }]} />;
    }
    redirect("/dashboard");
  }

  const [lists, limits] = await Promise.all([schoolLists(supabase), roomLimits(supabase)]);

  return (
    <Container>
      <div className="mx-auto max-w-2xl space-y-8 py-8 sm:py-12">
        <PageHeader title="New room" description="Set it up once. You can change almost everything later." />
        <RoomForm businessId={ctx.business.id} planOk={ctx.planOk} {...lists} {...limits} />
      </div>
    </Container>
  );
}
