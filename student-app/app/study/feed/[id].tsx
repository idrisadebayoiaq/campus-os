import { router, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Notice, PageShell, Panel, Pill } from "@/src/components/page";
import { RichText } from "@/src/components/rich-text";
import { AppText, Button } from "@/src/components/ui";
import { toast } from "@/src/lib/feedback";
import { stripLeadingTitle } from "@/src/lib/markdown";
import {
  KIND_META,
  getStudyFeedItem,
  loadStudyFeedDetail,
  saveStudyFeedItem,
  type FeedItem,
} from "@/src/lib/study-feed";
import { useTheme } from "@/src/theme/ThemeProvider";

export default function StudyFeedItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const [item, setItem] = useState<FeedItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [writing, setWriting] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const writeDetail = useCallback(async () => {
    if (!id) return;
    setWriting(true);
    setDetailError(null);
    try {
      setItem(await loadStudyFeedDetail(id));
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : "AI is busy. Try again in a moment.");
    } finally {
      setWriting(false);
    }
  }, [id]);

  useEffect(() => {
    if (!id) {
      setMissing(true);
      setLoading(false);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const it = await getStudyFeedItem(id);
        if (!alive) return;
        setItem(it);
        setLoading(false);
        if (!it.detail_md) void writeDetail();
      } catch {
        if (!alive) return;
        setMissing(true);
        setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, writeDetail]);

  async function save() {
    if (!item) return;
    if (item.note_id) {
      router.push(`/study/notes/${item.note_id}` as Href);
      return;
    }
    setSaving(true);
    try {
      const noteId = await saveStudyFeedItem(item.id);
      setItem({ ...item, note_id: noteId });
      toast.success("Saved to notes");
    } catch (e) {
      toast.error("Couldn't save", e instanceof Error ? e.message : undefined);
    } finally {
      setSaving(false);
    }
  }

  const meta = item ? KIND_META[item.kind] ?? KIND_META.tip : null;

  return (
    <PageShell
      title={meta?.label ?? "Study tip"}
      subtitle={item?.scope_label}
      loading={loading}
      footer={
        item ? (
          <Button
            title={item.note_id ? "Saved · Open note" : "Save to notes"}
            variant={item.note_id ? "secondary" : "primary"}
            loading={saving}
            disabled={saving || writing}
            onPress={save}
          />
        ) : undefined
      }
    >
      {missing ? <Notice tone="warn">This item isn't available.</Notice> : null}
      {item ? (
        <>
          <View style={{ gap: 8 }}>
            <Pill label={meta?.label ?? "Tip"} />
            <AppText size={22} weight="700">
              {item.title}
            </AppText>
            <AppText muted size={15} style={{ lineHeight: 22 }}>
              {item.summary}
            </AppText>
          </View>

          {item.kind === "question" && item.answer ? (
            <Panel style={{ backgroundColor: colors.accentSoft }}>
              <AppText size={12} weight="700" style={{ letterSpacing: 0.6 }}>
                ANSWER
              </AppText>
              <RichText text={item.answer} selectable />
            </Panel>
          ) : null}

          {item.detail_md ? (
            <RichText text={stripLeadingTitle(item.detail_md, item.title)} selectable />
          ) : writing ? (
            <Panel>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <ActivityIndicator color={colors.fg} />
                <AppText weight="600">Writing the full guide…</AppText>
              </View>
              <AppText muted size={13}>
                This takes a few seconds the first time.
              </AppText>
            </Panel>
          ) : detailError ? (
            <View style={{ gap: 10 }}>
              <Notice tone="warn">{detailError}</Notice>
              <Button title="Try again" variant="secondary" compact onPress={() => void writeDetail()} />
            </View>
          ) : null}

          <Button
            title="Ask the AI tutor about this"
            variant="secondary"
            compact
            onPress={() =>
              router.push({
                pathname: "/study/ai",
                params: { ask: `Explain "${item.title}" (${item.scope_label}) with a worked example, then quiz me.` },
              } as unknown as Href)
            }
          />
        </>
      ) : null}
    </PageShell>
  );
}
