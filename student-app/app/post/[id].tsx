import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { PostCard } from "@/src/components/community/post-card";
import { Notice, PageShell } from "@/src/components/page";
import { AppText, Button, Input } from "@/src/components/ui";
import { emitFeedEvent, errorText, rpc, type Post } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";

type Thread = { post: Post; ancestors: Post[]; replies: Post[]; can_reply: boolean; reply_note: string | null };

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [thread, setThread] = useState<Thread | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      setThread(await rpc<Thread>("post_thread", { p_post: id }));
      setError(null);
    } catch (e) {
      setError(errorText(e, "That post is not available."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  async function send() {
    const body = reply.trim();
    if (!body || !thread) return;
    setSending(true);
    try {
      const created = await rpc<Post>("post_create", { p: { kind: "reply", parent_id: thread.post.id, body } });
      setReply("");
      const post = { ...thread.post, reply_count: thread.post.reply_count + (created.status === "live" ? 1 : 0) };
      setThread({ ...thread, post, replies: [created, ...thread.replies] });
      emitFeedEvent({ type: "changed", post });
    } catch (e) {
      toast.error("Couldn't reply", errorText(e));
    } finally {
      setSending(false);
    }
  }

  const patch = (next: Post) => {
    setThread((t) =>
      t
        ? {
            ...t,
            post: t.post.id === next.id ? next : t.post,
            ancestors: t.ancestors.map((p) => (p.id === next.id ? next : p)),
            replies: t.replies.map((p) => (p.id === next.id ? next : p)),
          }
        : t,
    );
    emitFeedEvent({ type: "changed", post: next });
  };

  const dropReply = (rid: string) =>
    setThread((t) =>
      t ? { ...t, replies: t.replies.filter((r) => r.id !== rid), post: { ...t.post, reply_count: Math.max(0, t.post.reply_count - 1) } } : t,
    );

  if (loading) return <PageShell title="Post" loading>{null}</PageShell>;
  if (error || !thread)
    return (
      <PageShell title="Post">
        <Notice tone="danger">{error ?? "That post is not available."}</Notice>
      </PageShell>
    );

  return (
    <PageShell
      title="Post"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
      footer={
        thread.can_reply ? (
          <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-end" }}>
            <View style={{ flex: 1 }}>
              <Input value={reply} onChangeText={setReply} placeholder={`Reply to ${thread.post.author.name.split(" ")[0]}`} multiline maxLength={500} style={{ maxHeight: 100 }} />
            </View>
            <Button title="Reply" compact loading={sending} onPress={send} disabled={!reply.trim()} />
          </View>
        ) : (
          <AppText muted size={13} style={{ textAlign: "center" }}>
            {thread.reply_note ?? "Replies are limited"}
          </AppText>
        )
      }
    >
      {thread.ancestors.map((a) => (
        <PostCard key={a.id} post={a} onChange={patch} />
      ))}
      <PostCard
        post={thread.post}
        onChange={patch}
        onRemoved={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/community"))}
        detail
      />
      <AppText weight="700" size={16}>
        {thread.post.reply_count ? `Replies · ${thread.post.reply_count}` : "Replies"}
      </AppText>
      {thread.replies.length === 0 ? (
        <AppText muted size={13}>
          No replies yet
        </AppText>
      ) : (
        thread.replies.map((r) => <PostCard key={r.id} post={r} onChange={patch} onRemoved={dropReply} />)
      )}
    </PageShell>
  );
}
