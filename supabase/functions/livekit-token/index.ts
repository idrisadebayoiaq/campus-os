// Gives a signed-in person a LiveKit token for a call they are part of.
// The caller answers/starts a call through the start_call / answer_call RPCs first; this function
// only hands out a token while the call is live and the person has joined it.
// Secrets: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { AccessToken } from "npm:livekit-server-sdk@2.13.3";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const apiKey = Deno.env.get("LIVEKIT_API_KEY");
    const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
    const livekitUrl = Deno.env.get("LIVEKIT_URL");
    if (!apiKey || !apiSecret || !livekitUrl) return json({ error: "Calls are not set up yet" }, 503);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) return json({ error: "Unauthorized" }, 401);

    const body = (await req.json().catch(() => null)) as { callId?: string } | null;
    if (!body?.callId) return json({ error: "callId required" }, 400);

    // RLS lets a person read only calls they are part of.
    const { data: call } = await userClient.rpc("get_call", { p_call: body.callId });
    if (!call) return json({ error: "Not a call participant" }, 403);
    if (call.status !== "ringing" && call.status !== "active") return json({ error: "This call has ended" }, 410);
    if (call.my_status !== "joined") return json({ error: "Answer the call first" }, 403);

    const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: session } = await admin.from("call_sessions").select("room_name").eq("id", body.callId).maybeSingle();
    if (!session?.room_name) return json({ error: "Call not found" }, 404);

    const me = (call.participants as { user_id: string; name: string }[]).find((p) => p.user_id === user.id);
    const at = new AccessToken(apiKey, apiSecret, { identity: user.id, name: me?.name || "Student", ttl: "3h" });
    at.addGrant({ roomJoin: true, room: session.room_name, canPublish: true, canSubscribe: true, canPublishData: true });

    // The app wants a websocket address.
    const url = livekitUrl.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
    return json({ token: await at.toJwt(), url, roomName: session.room_name, mediaType: call.media_type });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
