import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { RoomDebatesPanel } from "@/components/room-debates-panel";
import { RoomFilesPanel } from "@/components/room-files-panel";
import { RoomForm } from "@/components/room-form";
import { RoomGroupsPanel } from "@/components/room-groups-panel";
import { RoomInsightsPanel } from "@/components/room-insights-panel";
import { RoomMembersPanel } from "@/components/room-members-panel";
import { RoomQuizzesPanel } from "@/components/room-quizzes-panel";
import { RoomReviewsPanel } from "@/components/room-reviews-panel";
import { RoomSchedulePanel } from "@/components/room-schedule-panel";
import { RoomStatusBar } from "@/components/room-status-bar";
import { Container } from "@/components/ui";
import { ROOM_COLUMNS, type RoomRow } from "@/lib/rooms";
import { roomLimits, schoolLists } from "@/lib/rooms-server";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Room" };
export const instant = false;

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "classes", label: "Classes" },
  { key: "members", label: "Students" },
  { key: "files", label: "Files" },
  { key: "quizzes", label: "Quizzes" },
  { key: "debates", label: "Debates" },
  { key: "groups", label: "Groups" },
  { key: "reviews", label: "Reviews" },
  { key: "insights", label: "Insights" },
] as const;

export default async function RoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab: rawTab } = await searchParams;
  const tab = TABS.some((t) => t.key === rawTab) ? (rawTab as (typeof TABS)[number]["key"]) : "overview";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/rooms/${id}`);

  const { data } = await supabase.from("rooms").select(ROOM_COLUMNS).eq("id", id).maybeSingle();
  if (!data) notFound();
  const room = data as unknown as RoomRow;
  const { data: canManage } = await supabase.rpc("can_manage_room", { p_room: id });
  if (!canManage) redirect("/rooms");
  const { data: planOk } = await supabase.rpc("tutor_plan_ok", { p_business: room.business_id });

  return (
    <Container>
      <div className="space-y-6 py-8 sm:py-12">
        <div>
          <Link href="/rooms" className="text-sm text-muted hover:text-fg">
            ← All rooms
          </Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{room.title}</h1>
        </div>

        <RoomStatusBar room={room} planOk={Boolean(planOk)} />

        <nav className="-mx-1 flex gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={`/rooms/${id}?tab=${t.key}`}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium ${
                tab === t.key ? "bg-accent text-on-accent" : "text-muted hover:bg-surface hover:text-fg"
              }`}
            >
              {t.label}
            </Link>
          ))}
        </nav>

        {tab === "overview" ? <Overview room={room} planOk={Boolean(planOk)} /> : null}
        {tab === "classes" ? <ClassesTab room={room} /> : null}
        {tab === "members" ? <MembersTab room={room} /> : null}
        {tab === "files" ? <FilesTab room={room} /> : null}
        {tab === "quizzes" ? <QuizzesTab room={room} /> : null}
        {tab === "debates" ? <DebatesTab room={room} /> : null}
        {tab === "groups" ? <GroupsTab room={room} /> : null}
        {tab === "reviews" ? <ReviewsTab room={room} /> : null}
        {tab === "insights" ? <InsightsTab room={room} /> : null}
      </div>
    </Container>
  );
}

async function Overview({ room, planOk }: { room: RoomRow; planOk: boolean }) {
  const supabase = await createClient();
  const [lists, limits] = await Promise.all([schoolLists(supabase), roomLimits(supabase)]);
  return (
    <div className="max-w-2xl">
      <RoomForm businessId={room.business_id} room={room} planOk={planOk} {...lists} {...limits} />
    </div>
  );
}

async function ClassesTab({ room }: { room: RoomRow }) {
  const supabase = await createClient();
  const [{ data: schedule }, { data: sessions }] = await Promise.all([
    supabase.from("room_schedule").select("id, title, weekday, on_date, start_time, duration_min, mode").eq("room_id", room.id).eq("active", true).order("weekday"),
    supabase
      .from("room_sessions")
      .select("id, title, mode, scheduled_at, ends_at, status, join_url, notes")
      .eq("room_id", room.id)
      .gte("scheduled_at", new Date(Date.now() - 14 * 86400_000).toISOString())
      .order("scheduled_at", { ascending: false })
      .limit(60),
  ]);
  return (
    <RoomSchedulePanel
      roomId={room.id}
      published={room.status === "published"}
      schedule={(schedule ?? []) as never}
      sessions={(sessions ?? []) as never}
    />
  );
}

async function MembersTab({ room }: { room: RoomRow }) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("room_member_list", { p_room: room.id });
  return <RoomMembersPanel roomId={room.id} members={(data ?? []) as never} paid={room.billing === "monthly"} />;
}

async function FilesTab({ room }: { room: RoomRow }) {
  const supabase = await createClient();
  const { data } = await supabase.from("room_files").select("id, name, path, mime, size_bytes, created_at").eq("room_id", room.id).order("created_at", { ascending: false });
  return <RoomFilesPanel roomId={room.id} files={(data ?? []) as never} />;
}

async function QuizzesTab({ room }: { room: RoomRow }) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("room_quizzes")
    .select("id, title, status, open_at, close_at, duration_min, attempts_allowed, pass_mark")
    .eq("room_id", room.id)
    .order("created_at", { ascending: false });
  return <RoomQuizzesPanel roomId={room.id} quizzes={(data ?? []) as never} />;
}

async function DebatesTab({ room }: { room: RoomRow }) {
  const supabase = await createClient();
  const [{ data: debates }, { data: members }] = await Promise.all([
    supabase
      .from("room_debates")
      .select("id, title, motion, status, turn_seconds, rounds, votes_for, votes_against, winner, summary, current_turn_id")
      .eq("room_id", room.id)
      .order("created_at", { ascending: false }),
    supabase.rpc("room_member_list", { p_room: room.id }),
  ]);
  const ids = (debates ?? []).map((d) => d.id as string);
  const { data: speakers } = ids.length
    ? await supabase.from("room_debate_speakers").select("debate_id, user_id, side").in("debate_id", ids)
    : { data: [] };
  return (
    <RoomDebatesPanel
      roomId={room.id}
      debates={(debates ?? []) as never}
      speakers={(speakers ?? []) as never}
      members={((members ?? []) as { user_id: string; name: string; role: string; status: string }[]).filter((m) => m.status === "active" && m.role !== "owner")}
    />
  );
}

async function GroupsTab({ room }: { room: RoomRow }) {
  const supabase = await createClient();
  const { data: groups } = await supabase.from("room_groups").select("id, name, description, max_members, created_at").eq("room_id", room.id).order("created_at");
  const ids = (groups ?? []).map((g) => g.id as string);
  const { data: counts } = ids.length ? await supabase.from("room_group_members").select("group_id").in("group_id", ids) : { data: [] };
  const sizes: Record<string, number> = {};
  for (const c of counts ?? []) sizes[c.group_id as string] = (sizes[c.group_id as string] ?? 0) + 1;
  return <RoomGroupsPanel roomId={room.id} groups={(groups ?? []) as never} sizes={sizes} membersCanGroup={room.members_can_group} />;
}

async function ReviewsTab({ room }: { room: RoomRow }) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("room_review_list", { p_room: room.id, p_limit: 100, p_offset: 0 });
  return <RoomReviewsPanel roomId={room.id} reviews={(data ?? []) as never} avg={Number(room.rating_avg)} count={room.rating_count} />;
}

async function InsightsTab({ room }: { room: RoomRow }) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("room_insights", { p_room: room.id });
  return <RoomInsightsPanel insights={(data ?? {}) as never} />;
}
