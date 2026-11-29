import { router } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { Pill } from "@/src/components/page";
import { CrudScreen, FormSheet } from "@/src/components/study";
import { AppText, Button } from "@/src/components/ui";
import { errorText, rpc } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";
import { CACHE_KEYS } from "@/src/lib/offline";
import { useStudentKind } from "@/src/lib/student-kind";
import { type LibraryItem } from "@/src/lib/study";
import { useTheme } from "@/src/theme/ThemeProvider";

const KIND_ICON = { note: "document-text-outline", summary: "reader-outline", link: "link-outline" } as const;

export default function LibraryScreen() {
  const colors = useTheme();
  const { isExamPrep } = useStudentKind();
  const [reading, setReading] = useState<LibraryItem | null>(null);
  const [sendingAi, setSendingAi] = useState(false);

  async function sendToAi(item: LibraryItem) {
    const body = (item.content ?? "").trim();
    if (body.length < 20) {
      toast.error("Not enough text", "Add at least 20 characters in this note first.");
      return;
    }
    setSendingAi(true);
    try {
      const note = await rpc<{ id: string }>("add_study_note", {
        p_title: item.title.slice(0, 120),
        p_kind: "text",
        p_text: body,
      });
      setReading(null);
      router.push(`/study/notes/${note.id}` as never);
    } catch (e) {
      toast.error("Couldn't open in AI notes", errorText(e));
    } finally {
      setSendingAi(false);
    }
  }

  return (
    <>
      <CrudScreen<LibraryItem>
        title="Notes"
        subtitle={isExamPrep ? "Saved revision notes & links" : "Notes and study material"}
        table="study_library_items"
        cacheKey={CACHE_KEYS.notes}
        icon="document-text-outline"
        fields={[
          {
            key: "title",
            label: "Title",
            placeholder: isExamPrep ? "Organic chemistry summary" : "Sorting algorithms",
            required: true,
          },
          {
            key: "kind",
            label: "Type",
            type: "select",
            defaultValue: "note",
            options: [
              { label: "Note", value: "note" },
              { label: "Summary", value: "summary" },
              { label: "Link", value: "link" },
            ],
          },
          { key: "content", label: "Body", type: "multiline", placeholder: "Write your notes…" },
          { key: "url", label: "Link", placeholder: "https://…" },
        ]}
        addLabel="New note"
        emptyTitle="No notes yet"
        emptyBody="Works offline."
        searchText={(n) => `${n.title} ${n.content ?? ""}`}
        renderItem={(n) => ({
          title: n.title,
          subtitle: n.content ? (n.content.length > 120 ? `${n.content.slice(0, 120)}…` : n.content) : (n.url ?? undefined),
          icon: KIND_ICON[(n.kind ?? "note") as keyof typeof KIND_ICON] ?? "document-text-outline",
          meta: n.kind ?? undefined,
          onPress: () => setReading(n),
        })}
      />

      <FormSheet visible={!!reading} title={reading?.title ?? "Note"} onClose={() => setReading(null)}>
        {reading ? (
          <View style={{ gap: 14 }}>
            {reading.kind ? <Pill label={reading.kind} /> : null}
            {reading.content ? (
              <View style={{ backgroundColor: colors.surface, borderRadius: 14, padding: 14 }}>
                <AppText size={14} style={{ lineHeight: 22 }}>
                  {reading.content}
                </AppText>
              </View>
            ) : null}
            {reading.url ? (
              <Button
                title="Open link"
                variant="secondary"
                onPress={() => {
                  const raw = reading.url!.trim();
                  const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
                  void Linking.openURL(href);
                }}
              />
            ) : null}
            {(reading.content ?? "").trim().length >= 20 ? (
              <Button title="Turn into AI study notes" loading={sendingAi} onPress={() => void sendToAi(reading)} />
            ) : null}
          </View>
        ) : null}
      </FormSheet>
    </>
  );
}
