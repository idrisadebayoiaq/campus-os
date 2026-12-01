import type { SupabaseClient } from "@supabase/supabase-js";
import { readableBody } from "@/lib/chat-crypto";

export type BizConversation = {
  id: string;
  kind: string;
  subject: string | null;
  studentName: string | null;
  updated_at: string;
  lastMessage: string | null;
  unread: boolean;
  businessId: string | null;
};

export function conversationTitle(input: {
  kind: string;
  subject: string | null;
  studentName?: string | null;
}) {
  const base =
    input.subject ||
    (input.kind === "listing"
      ? "Housing enquiry"
      : input.kind === "order"
        ? "Order chat"
        : "Chat");
  return input.studentName && input.studentName !== "Student"
    ? `${input.studentName} · ${base}`
    : base;
}

export async function loadBusinessConversations(
  supabase: SupabaseClient,
  userId: string,
): Promise<BizConversation[]> {
  const [{ data: convRows }, { data: parts }] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, kind, subject, updated_at, business_id, created_by")
      .in("kind", ["listing", "order", "direct"])
      .order("updated_at", { ascending: false })
      .limit(120),
    supabase
      .from("conversation_participants")
      .select("conversation_id, last_read_at")
      .eq("user_id", userId),
  ]);

  const readMap = new Map<string, string | null>();
  for (const p of parts || []) {
    readMap.set(p.conversation_id as string, (p.last_read_at as string | null) ?? null);
  }

  const list = (convRows || []).filter((c) => c.business_id || readMap.has(c.id));
  const convIds = list.map((c) => c.id as string);
  const studentIds = [...new Set(list.map((c) => c.created_by as string | null).filter((id): id is string => Boolean(id && id !== userId)))];

  const [{ data: recent }, { data: names }] = await Promise.all([
    convIds.length
      ? supabase
          .from("messages_readable")
          .select("conversation_id, body, created_at, message_type")
          .in("conversation_id", convIds)
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
      : Promise.resolve({
          data: [] as {
            conversation_id: string;
            body: string;
            created_at: string;
            message_type: string;
          }[],
        }),
    studentIds.length
      ? supabase.rpc("student_first_names", { p_ids: studentIds })
      : Promise.resolve({ data: [] as { id: string; first_name: string }[] }),
  ]);

  const nameBy = new Map<string, string>();
  for (const row of (names as { id: string; first_name: string }[] | null) || []) {
    nameBy.set(row.id, row.first_name);
  }

  const lastBy = new Map<string, { body: string; created_at: string; message_type: string }>();
  for (const msg of recent || []) {
    if (!lastBy.has(msg.conversation_id)) {
      lastBy.set(msg.conversation_id, {
        body: msg.message_type === "audio" ? "Voice message" : readableBody(msg.body),
        created_at: msg.created_at,
        message_type: msg.message_type || "text",
      });
    }
  }

  return list
    .map((c) => {
      const id = c.id as string;
      const last = lastBy.get(id);
      const lastRead = readMap.get(id) ?? null;
      return {
        id,
        kind: c.kind as string,
        subject: (c.subject as string | null) ?? null,
        studentName: c.created_by ? nameBy.get(c.created_by as string) ?? null : null,
        updated_at: c.updated_at as string,
        lastMessage: last?.body || null,
        businessId: (c.business_id as string | null) ?? null,
        unread: Boolean(
          last?.created_at &&
            (!lastRead || new Date(last.created_at) > new Date(lastRead)),
        ),
      };
    })
    .sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at));
}
