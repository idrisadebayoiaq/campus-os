import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { AccessToken } from "livekit-server-sdk";
import { NextResponse } from "next/server";
import { isLiveKitConfigured, publicLiveKitUrl } from "@/lib/livekit";
import { createClient } from "@/lib/supabase/server";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function wsLiveKitUrl(raw: string) {
  return raw.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://");
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: Request) {
  if (!isLiveKitConfigured()) {
    return NextResponse.json(
      { error: "LiveKit is not configured." },
      { status: 503, headers: CORS_HEADERS },
    );
  }

  const authHeader = request.headers.get("authorization");
  const hasBearer = Boolean(authHeader && /^Bearer\s+.+/i.test(authHeader));
  const supabase = hasBearer
    ? createSupabaseClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { global: { headers: { Authorization: authHeader! } } },
      )
    : await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: CORS_HEADERS });
  }

  const body = (await request.json().catch(() => null)) as {
    roomName?: string;
    name?: string;
    canPublish?: boolean;
    audioOnly?: boolean;
  } | null;

  if (!body?.roomName) {
    return NextResponse.json({ error: "roomName required" }, { status: 400, headers: CORS_HEADERS });
  }

  const { data: access } = await supabase.rpc("can_join_live_room", { p_room: body.roomName });
  const accessObj = access as { ok?: boolean; host?: boolean } | null;
  if (!accessObj?.ok) {
    return NextResponse.json(
      { error: "This live session is only for its class, meeting or room members." },
      { status: 403, headers: CORS_HEADERS },
    );
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("preferred_name, full_name")
    .eq("id", user.id)
    .maybeSingle();

  const at = new AccessToken(
    process.env.LIVEKIT_API_KEY!,
    process.env.LIVEKIT_API_SECRET!,
    {
      identity: user.id,
      name:
        body.name ||
        profile?.preferred_name ||
        profile?.full_name ||
        user.user_metadata?.full_name ||
        user.email?.split("@")[0] ||
        "Student",
      ttl: "2h",
    },
  );
  at.addGrant({
    roomJoin: true,
    room: body.roomName,
    canPublish: body.canPublish !== false,
    canSubscribe: true,
  });

  const token = await at.toJwt();
  return NextResponse.json(
    {
      token,
      url: wsLiveKitUrl(publicLiveKitUrl()),
      roomName: body.roomName,
      audioOnly: Boolean(body.audioOnly),
      host: Boolean(accessObj.host),
    },
    { headers: CORS_HEADERS },
  );
}
