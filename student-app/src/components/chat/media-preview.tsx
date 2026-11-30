import { Ionicons } from "@expo/vector-icons";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useState } from "react";
import { FlatList, Image, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "@/src/components/ui";
import { formatBytes, formatDuration, type PickedFile } from "@/src/lib/chat-media";

const MAX_ITEMS = 10;

/**
 * WhatsApp-style review before sending: see what you picked, drop or add items, write a caption, send.
 */
export function MediaPreview({
  files,
  initialCaption,
  onClose,
  onSend,
  onAddMore,
}: {
  files: PickedFile[] | null;
  initialCaption?: string;
  onClose: () => void;
  onSend: (files: PickedFile[], caption: string) => void;
  onAddMore?: () => Promise<PickedFile[]>;
}) {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<PickedFile[]>([]);
  const [current, setCurrent] = useState(0);
  const [caption, setCaption] = useState("");

  useEffect(() => {
    if (files) {
      setItems(files.slice(0, MAX_ITEMS));
      setCurrent(0);
      setCaption(initialCaption ?? "");
    }
  }, [files, initialCaption]);

  const visible = Boolean(files && items.length);
  const shown = items[Math.min(current, items.length - 1)];
  const docsOnly = items.length > 0 && items.every((f) => f.kind === "file" || f.kind === "audio");

  function remove(index: number) {
    const next = items.filter((_, i) => i !== index);
    if (!next.length) {
      onClose();
      return;
    }
    setItems(next);
    setCurrent((c) => Math.min(c, next.length - 1));
  }

  async function addMore() {
    if (!onAddMore) return;
    const more = await onAddMore().catch(() => [] as PickedFile[]);
    if (!more.length) return;
    const next = [...items, ...more].slice(0, MAX_ITEMS);
    setItems(next);
    setCurrent(Math.min(items.length, next.length - 1));
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <View style={[styles.top, { paddingTop: insets.top + 6 }]}>
          <Pressable onPress={onClose} style={styles.topBtn} accessibilityLabel="Cancel">
            <Ionicons name="close" size={26} color="#fff" />
          </Pressable>
          <AppText weight="700" style={{ color: "#fff", flex: 1 }} numberOfLines={1}>
            {items.length > 1 ? `${current + 1} of ${items.length}` : shown?.name ?? ""}
          </AppText>
          {shown && !docsOnly ? (
            <Pressable onPress={() => remove(current)} style={styles.topBtn} accessibilityLabel="Remove this one">
              <Ionicons name="trash-outline" size={22} color="#fff" />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.stage}>
          {!shown ? null : docsOnly ? (
            <FlatList
              data={items}
              keyExtractor={(f, i) => `${f.uri}-${i}`}
              contentContainerStyle={{ padding: 16, gap: 10 }}
              renderItem={({ item, index }) => (
                <View style={styles.docRow}>
                  <View style={styles.docIcon}>
                    <Ionicons name="document-text" size={22} color="#fff" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText weight="600" numberOfLines={1} style={{ color: "#fff" }}>
                      {item.name}
                    </AppText>
                    <AppText size={12} style={{ color: "rgba(255,255,255,0.6)" }}>
                      {[formatBytes(item.size), item.mime.split("/")[1]?.toUpperCase()].filter(Boolean).join(" · ")}
                    </AppText>
                  </View>
                  <Pressable onPress={() => remove(index)} hitSlop={10} accessibilityLabel="Remove">
                    <Ionicons name="close-circle" size={22} color="rgba(255,255,255,0.7)" />
                  </Pressable>
                </View>
              )}
            />
          ) : shown.kind === "video" ? (
            <PreviewVideo key={shown.uri} uri={shown.uri} />
          ) : (
            <Image source={{ uri: shown.uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
          )}
        </View>

        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          {!docsOnly ? (
            <FlatList
              horizontal
              data={items}
              keyExtractor={(f, i) => `${f.uri}-${i}`}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingHorizontal: 12 }}
              ListFooterComponent={
                onAddMore && items.length < MAX_ITEMS ? (
                  <Pressable onPress={() => void addMore()} style={[styles.thumb, styles.addThumb]} accessibilityLabel="Add more">
                    <Ionicons name="add" size={26} color="#fff" />
                  </Pressable>
                ) : undefined
              }
              renderItem={({ item, index }) => (
                <Pressable onPress={() => setCurrent(index)} style={[styles.thumb, index === current && styles.thumbOn]}>
                  {item.kind === "image" ? (
                    <Image source={{ uri: item.uri }} style={StyleSheet.absoluteFill} />
                  ) : (
                    <View style={[StyleSheet.absoluteFill, styles.videoThumb]}>
                      <Ionicons name="videocam" size={18} color="#fff" />
                      {item.durationMs ? (
                        <AppText size={10} style={{ color: "#fff" }}>
                          {formatDuration(item.durationMs)}
                        </AppText>
                      ) : null}
                    </View>
                  )}
                </Pressable>
              )}
            />
          ) : null}
          <View style={styles.captionRow}>
            <View style={styles.captionPill}>
              <TextInput
                value={caption}
                onChangeText={setCaption}
                placeholder="Add a caption…"
                placeholderTextColor="rgba(255,255,255,0.55)"
                multiline
                style={styles.captionInput}
              />
            </View>
            <Pressable
              onPress={() => onSend(items, caption.trim())}
              style={styles.send}
              accessibilityLabel="Send"
            >
              <Ionicons name="send" size={20} color="#fff" />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function PreviewVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });
  return <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls contentFit="contain" />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  top: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingBottom: 8 },
  topBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  stage: { flex: 1 },
  bottom: { gap: 10, paddingTop: 10, backgroundColor: "rgba(0,0,0,0.6)" },
  thumb: { width: 56, height: 56, borderRadius: 8, overflow: "hidden", backgroundColor: "#222", borderWidth: 2, borderColor: "transparent" },
  thumbOn: { borderColor: "#8F7BFF" },
  addThumb: { alignItems: "center", justifyContent: "center", borderColor: "rgba(255,255,255,0.35)", borderStyle: "dashed" },
  videoThumb: { alignItems: "center", justifyContent: "center", backgroundColor: "#333", gap: 2 },
  captionRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 10 },
  captionPill: { flex: 1, minHeight: 46, borderRadius: 23, paddingHorizontal: 14, justifyContent: "center", backgroundColor: "#1F1F1F" },
  captionInput: { color: "#fff", fontSize: 16, maxHeight: 110, paddingVertical: 10 },
  send: { width: 50, height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center", backgroundColor: "#7C5CD6" },
  docRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 14, backgroundColor: "#1F1F1F" },
  docIcon: { width: 42, height: 42, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#1971C2" },
});
