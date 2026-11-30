import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { Empty, Group, ListRow, PageShell } from "@/src/components/page";
import { KIND_META, listStudyFeed, type FeedCard } from "@/src/lib/study-feed";

function timeAgo(iso: string) {
  const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export default function StudyFeedScreen() {
  const [items, setItems] = useState<FeedCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await listStudyFeed(50));
    } catch {
      // Keep what is on screen.
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <PageShell
      title="For you"
      subtitle={items[0]?.scope_label ? `New every hour · ${items[0].scope_label}` : "New every hour"}
      loading={loading}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
    >
      {items.length ? (
        <Group>
          {items.map((item) => {
            const meta = KIND_META[item.kind] ?? KIND_META.tip;
            return (
              <ListRow
                key={item.id}
                icon={item.saved ? "bookmark" : meta.icon}
                title={item.title}
                subtitle={`${meta.label} · ${timeAgo(item.created_at)} · ${item.summary}`}
                numberOfLines={2}
                chevron
                onPress={() => router.push(`/study/feed/${item.id}` as Href)}
              />
            );
          })}
        </Group>
      ) : (
        <Empty icon="bulb-outline" title="Nothing yet" body="Add your department or exam subjects to get tips." />
      )}
    </PageShell>
  );
}
