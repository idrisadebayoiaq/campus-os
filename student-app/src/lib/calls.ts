import { registerGlobals } from "@livekit/react-native";
import * as Notifications from "expo-notifications";
import { router, usePathname } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { AppState, PermissionsAndroid, Platform, type Permission } from "react-native";
import { useAuth } from "@/src/lib/auth";
import { notify } from "@/src/lib/feedback";
import { liveChannel, supabase } from "@/src/lib/supabase";

// LiveKit needs its WebRTC globals installed once, before the first call.
try {
  registerGlobals();
} catch {
  // Not available (for example in a build made before calls shipped).
}

export type CallMedia = "voice" | "video";
export type CallStatus = "ringing" | "active" | "ended" | "declined" | "missed";
export type PersonStatus = "ringing" | "joined" | "declined" | "missed" | "left";

export type CallPerson = {
  user_id: string;
  status: PersonStatus;
  role: "caller" | "invitee";
  name: string;
  avatar_url: string | null;
};

export type CallDetail = {
  id: string;
  status: CallStatus;
  media_type: CallMedia;
  conversation_id: string;
  title: string | null;
  caller_id: string;
  created_at: string;
  answered_at: string | null;
  ended_at: string | null;
  is_group: boolean;
  kind: string | null;
  my_status: PersonStatus;
  my_role: "caller" | "invitee";
  participants: CallPerson[];
};

export type CallHistoryItem = {
  id: string;
  conversation_id: string;
  media_type: CallMedia;
  direction: "incoming" | "outgoing";
  outcome: "ongoing" | "answered" | "missed" | "declined" | "no_answer";
  is_group: boolean;
  title: string | null;
  peer_name: string;
  peer_avatar: string | null;
  people: number;
  created_at: string;
  duration_seconds: number | null;
  ongoing: boolean;
};

export type LiveCall = { id: string; media_type: CallMedia; status: CallStatus; in_call: number };

/** How long the caller waits for an answer before the call is given up. */
export const RING_SECONDS = 45;

export async function getCall(id: string): Promise<CallDetail | null> {
  const { data, error } = await supabase.rpc("get_call", { p_call: id });
  if (error) throw error;
  return (data as CallDetail | null) ?? null;
}

export async function answerCall(id: string) {
  const { error } = await supabase.rpc("answer_call", { p_call: id });
  if (error) throw error;
}

export async function declineCall(id: string) {
  const { error } = await supabase.rpc("decline_call", { p_call: id });
  if (error) throw error;
}

export async function endCall(id: string) {
  const { error } = await supabase.rpc("end_call", { p_call: id });
  if (error) throw error;
}

export async function loadCallHistory(limit = 40): Promise<CallHistoryItem[]> {
  const { data, error } = await supabase.rpc("my_calls", { p_limit: limit });
  if (error) throw error;
  return (data ?? []) as CallHistoryItem[];
}

export async function liveCallIn(conversationId: string): Promise<LiveCall | null> {
  const { data } = await supabase.rpc("conversation_live_call", { p_conversation: conversationId });
  return (data as LiveCall | null) ?? null;
}

async function errorText(error: unknown): Promise<string> {
  const ctx = (error as { context?: unknown } | null)?.context;
  if (ctx && typeof (ctx as Response).json === "function") {
    try {
      const body = (await (ctx as Response).clone().json()) as { error?: string };
      if (body?.error) return body.error;
    } catch {
      // fall through to the generic message
    }
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}

export async function fetchCallToken(callId: string): Promise<{ token: string; url: string }> {
  const { data, error } = await supabase.functions.invoke("livekit-token", { body: { callId } });
  if (error) throw new Error(await errorText(error));
  const out = data as { token?: string; url?: string; error?: string } | null;
  if (!out?.token || !out.url) throw new Error(out?.error || "Could not connect the call.");
  return { token: out.token, url: out.url };
}

/** Asks for the microphone (and camera for video). Returns false if the person said no. */
export async function ensureCallPermissions(media: CallMedia): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  const wanted: Permission[] = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
  if (media === "video") wanted.push(PermissionsAndroid.PERMISSIONS.CAMERA);
  const result = await PermissionsAndroid.requestMultiple(wanted);
  // Bluetooth headsets are a nice-to-have; ask but never block the call on it.
  if (Platform.Version >= 31) {
    void PermissionsAndroid.request("android.permission.BLUETOOTH_CONNECT" as never).catch(() => undefined);
  }
  return wanted.every((p) => result[p] === PermissionsAndroid.RESULTS.GRANTED);
}

/** Starts a call (or joins the one already going on in that chat) and opens the call screen. */
export async function placeCall(conversationId: string, media: CallMedia): Promise<boolean> {
  const allowed = await ensureCallPermissions(media);
  if (!allowed) {
    notify(
      media === "video" ? "Camera and microphone needed" : "Microphone needed",
      "Allow access in your phone settings to make calls.",
    );
    return false;
  }
  const { data, error } = await supabase.rpc("start_call", { p_conversation: conversationId, p_media: media });
  if (error) {
    notify("Couldn't start the call", error.message);
    return false;
  }
  const id = (data as { id?: string } | null)?.id;
  if (!id) return false;
  router.push(`/call/${id}` as never);
  return true;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(r).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function callIdFromLink(link: unknown): string | null {
  if (typeof link !== "string") return null;
  const m = /^\/call\/([0-9a-f-]{36})/i.exec(link);
  return m ? m[1] : null;
}

/**
 * Opens the ringing screen as soon as someone calls this person while the
 * app is open: instantly through realtime, from the push as a backup, and
 * by checking for a waiting call whenever the app comes back to the front.
 */
export function useIncomingCalls() {
  const { user } = useAuth();
  const pathname = usePathname();
  const onCall = useRef(false);
  const shown = useRef(new Set<string>());
  onCall.current = pathname.startsWith("/call/");

  const open = useCallback(async (callId: string) => {
    if (onCall.current || shown.current.has(callId)) return;
    shown.current.add(callId);
    try {
      const detail = await getCall(callId);
      const fresh = detail && Date.now() - new Date(detail.created_at).getTime() < 60_000;
      if (!detail || !fresh || detail.status !== "ringing" || detail.my_status !== "ringing") return;
      if (onCall.current) return;
      router.push(`/call/${callId}` as never);
    } catch {
      shown.current.delete(callId);
    }
  }, []);

  const sweep = useCallback(async () => {
    const { data } = await supabase.rpc("my_ringing_calls");
    const first = ((data ?? []) as { id: string }[])[0];
    if (first) void open(first.id);
  }, [open]);

  useEffect(() => {
    if (!user) return;
    void sweep();
    const channel = liveChannel(`incoming-calls-${user.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "call_participants", filter: `user_id=eq.${user.id}` },
        (payload) => {
          const row = payload.new as { call_id?: string; status?: string };
          if (row.call_id && row.status === "ringing") void open(row.call_id);
        },
      )
      .subscribe();
    const appSub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      // Back at the front: anything that rang while away can ring again if still waiting.
      shown.current.clear();
      void sweep();
    });
    const pushSub = Notifications.addNotificationReceivedListener((n) => {
      const remote = (n.request.trigger as { remoteMessage?: { data?: Record<string, unknown> } } | null)?.remoteMessage;
      const data = { ...(remote?.data ?? {}), ...(n.request.content.data ?? {}) };
      if (data.category !== "call") return;
      const id = callIdFromLink(data.link);
      if (id) void open(id);
    });
    return () => {
      void supabase.removeChannel(channel);
      appSub.remove();
      pushSub.remove();
    };
  }, [user, open, sweep]);
}
