import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { InfoScreen, Row } from "@/src/components/info-parts";
import { AppText } from "@/src/components/ui";
import { formatBytes, signedUrls } from "@/src/lib/chat-media";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

type Item = { id: string; kind: string; path: string; name: string | null; size_bytes: number | null; created_at: string };

/** Everything shared in a chat: photos and videos in a grid, files and voice notes in a list. */
export default function ChatMediaScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<"media" | "docs">("media");
  const [items, setItems] = useState<Item[] | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    void (async () => {
      const { data } = await supabase
        .from("message_attachments")
        .select("id, kind, path, name, size_bytes, created_at")
        .eq("conversation_id", id)
        .order("created_at", { ascending: false })
        .limit(300);
      const list = (data ?? []) as Item[];
      setItems(list);
      setUrls(await signedUrls(list.map((i) => i.path)));
    })();
  }, [id]);

  const media = (items ?? []).filter((i) => i.kind === "image" || i.kind === "video");
  const docs = (items ?? []).filter((i) => i.kind === "file" || i.kind === "audio");
  const cell = (width - 4 * 3) / 3;

  return (
    <InfoScreen title="Media and docs">
      <View style={[styles.tabs, { backgroundColor: colors.surface }]}>
        {(["media", "docs"] as const).map((t) => (
          <Pressable key={t} onPress={() => setTab(t)} style={[styles.tab, tab === t && { backgroundColor: colors.accent }]}>
            <AppText weight="700" size={14} style={{ color: tab === t ? colors.onAccent : colors.fg }}>
              {t === "media" ? `Media (${media.length})` : `Docs (${docs.length})`}
            </AppText>
          </Pressable>
        ))}
      </View>

      {items === null ? (
        <View style={{ paddingTop: 50 }}>
          <ActivityIndicator />
        </View>
      ) : tab === "media" ? (
        media.length === 0 ? (
          <Empty text="No photos or videos shared yet." />
        ) : (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 3, padding: 3 }}>
            {media.map((m) => (
              <Pressable key={m.id} onPress={() => (m.kind === "image" ? setOpen(urls[m.path]) : urls[m.path] && void Linking.openURL(urls[m.path]))}>
                {m.kind === "image" && urls[m.path] ? (
                  <Image source={{ uri: urls[m.path] }} style={{ width: cell, height: cell, backgroundColor: colors.soft }} />
                ) : (
                  <View style={{ width: cell, height: cell, backgroundColor: colors.soft, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name="play-circle" size={34} color={colors.muted} />
                  </View>
                )}
              </Pressable>
            ))}
          </View>
        )
      ) : docs.length === 0 ? (
        <Empty text="No files or voice notes shared yet." />
      ) : (
        <View>
          {docs.map((d) => (
            <Row
              key={d.id}
              icon={d.kind === "audio" ? "mic-outline" : "document-text-outline"}
              title={d.name || (d.kind === "audio" ? "Voice note" : "File")}
              subtitle={`${formatBytes(d.size_bytes)} · ${new Date(d.created_at).toLocaleDateString([], { day: "numeric", month: "short" })}`}
              onPress={() => urls[d.path] && void Linking.openURL(urls[d.path])}
            />
          ))}
        </View>
      )}

      <Modal visible={!!open} transparent animationType="fade" onRequestClose={() => setOpen(null)}>
        <Pressable onPress={() => setOpen(null)} style={styles.viewer}>
          {open ? <Image source={{ uri: open }} style={{ width: "100%", height: "80%" }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </InfoScreen>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <View style={{ padding: 40, alignItems: "center" }}>
      <AppText muted style={{ textAlign: "center" }}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: "row", margin: 16, padding: 4, borderRadius: 999, gap: 4 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 999 },
  viewer: { flex: 1, backgroundColor: "rgba(0,0,0,0.94)", justifyContent: "center" },
});