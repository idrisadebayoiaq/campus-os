import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { PostCard } from "@/src/components/community/post-card";
import { Notice, PageShell } from "@/src/components/page";
import { AppText, Button, Input } from "@/src/components/ui";
import { errorText, rpc, type Post } from "@/src/lib/community";
import { toast } from "@/src/lib/feedback";

type Thread = { post: Post; ancestors: Post[]; replies: Post[] };

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [thread, setThread] = useState<Thread | null>(null);
  const [loading, setLoading] = useState(true);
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
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function send() {
    if (!reply.trim()) return;
    setSending(true);
    try {
      await rpc("post_create", { p: { kind: "reply", parent_id: id, body: reply.trim() } });
      setReply("");
      await load();
    } catch (e) {
      toast.error("Couldn't reply", errorText(e));
    } finally {
      setSending(false);
    }
  }

  const patch = (next: Post) =>
    setThread((t) =>
      t
        ? {
            post: t.post.id === next.id ? next : t.post,
            ancestors: t.ancestors.map((p) => (p.id === next.id ? next : p)),
            replies: t.replies.map((p) => (p.id === next.id ? next : p)),
          }
        : t,
    );

  if (loading) return <PageShell title="Post" loading>{null}</PageShell>;
  if (error || !thread) return <PageShell title="Post"><Notice tone="danger">{error ?? "That post is not available."}</Notice></PageShell>;

  return (
    <PageShell
      title="Post"
      onRefresh={load}
      footer={
        <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-end" }}>
          <View style={{ flex: 1 }}>
            <Input value={reply} onChangeText={setReply} placeholder="Write a reply" multiline maxLength={500} style={{ maxHeight: 100 }} />
          </View>
          <Button title="Reply" compact loading={sending} onPress={send} disabled={!reply.trim()} />
        </View>
      }
    >
      {thread.ancestors.filter((a) => a.id !== thread.post.id).map((a) => (
        <PostCard key={a.id} post={a} onChange={patch} />
      ))}
      <PostCard post={thread.post} onChange={patch} onRemoved={() => load()} detail />
      <AppText weight="700" size={16}>
        Replies
      </AppText>
      {thread.replies.length === 0 ? (
        <AppText muted size={13}>
          No replies yet. Start the conversation.
        </AppText>
      ) : (
        thread.replies.map((r) => <PostCard key={r.id} post={r} onChange={patch} onRemoved={() => load()} />)
      )}
    </PageShell>
  );
}
