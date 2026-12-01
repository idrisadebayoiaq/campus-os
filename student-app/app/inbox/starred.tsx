import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Card, Divider, InfoScreen, Row } from "@/src/components/info-parts";
import { AppText } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { decryptBodies } from "@/src/lib/chat-crypto";
import { supabase } from "@/src/lib/supabase";

type Starred = { message_id: string; messages: { body: string | null; created_at: string; message_type: string; sender_id: string | null; conversation_id: string } };

/** Messages you starred in this chat. Tap one to go back to the chat. */
export default function StarredScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const [rows, setRows] = useState<Starred[] | null>(null);

  useEffect(() => {
    if (!id || !user) return;
    void (async () => {
      const { data } = await supabase
        .from("message_stars")
        .select("message_id, messages!inner(body, created_at, message_type, sender_id, conversation_id)")
        .eq("user_id", user.id)
        .eq("messages.conversation_id", id)
        .order("created_at", { ascending: false })
        .limit(100);
      const starred = ((data ?? []) as unknown as Starred[]).filter((r) => r.messages);
      setRows(
        await decryptBodies(
          supabase,
          starred,
          (r) => ({ id: r.message_id, body: r.messages.body }),
          (r, body) => ({ ...r, messages: { ...r.messages, body } }),
        ),
      );
    })();
  }, [id, user]);

  return (
    <InfoScreen title="Starred messages">
      {rows === null ? (
        <View style={{ paddingTop: 50 }}>
          <ActivityIndicator />
        </View>
      ) : rows.length === 0 ? (
        <View style={{ padding: 40, alignItems: "center", gap: 6 }}>
          <AppText weight="700" size={17}>
            No starred messages
          </AppText>
          <AppText muted style={{ textAlign: "center" }}>
            Press and hold a message in the chat, then tap Star to find it here later.
          </AppText>
        </View>
      ) : (
        <Card>
          {rows.map((r, i) => (
            <View key={r.message_id}>
              {i > 0 ? <Divider /> : null}
              <Row
                icon="star"
                title={r.messages.body || (r.messages.message_type === "text" ? "Message" : `[${r.messages.message_type}]`)}
                subtitle={`${r.messages.sender_id === user?.id ? "You" : "Them"} · ${new Date(r.messages.created_at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`}
                onPress={() => router.back()}
              />
            </View>
          ))}
        </Card>
      )}
    </InfoScreen>
  );
}
