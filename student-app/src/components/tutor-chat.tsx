import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Clipboard from "expo-clipboard";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RichText } from "@/src/components/rich-text";
import { AppText } from "@/src/components/ui";
import { AiAvatar } from "@/src/lib/ai-avatars";
import { useAuth } from "@/src/lib/auth";
import { actionSheet, notify } from "@/src/lib/feedback";
import { stripMarkdown } from "@/src/lib/markdown";
import { clearConversation } from "@/src/lib/messaging";
import { speakText, stopSpeaking } from "@/src/lib/speech";
import { supabase } from "@/src/lib/supabase";
import { useTheme, useThemeControls } from "@/src/theme/ThemeProvider";

const CHAT = {
  light: { wall: "#F3F0FA", mine: "#DCD3FF", theirs: "#FFFFFF", composer: "#FFFFFF" },
  dark: { wall: "#130E1F", mine: "#4A3D73", theirs: "#2A2140", composer: "#241C36" },
};

/** The server gives up on a provider after 40s, so anything past this is a dropped connection. */
const REPLY_DEADLINE_MS = 60_000;
const OPEN_DEADLINE_MS = 15_000;

type TutorMessage = {
  id: string;
  body: string;
  sender_id: string | null;
  created_at: string;
  message_type: string;
  /** Set on the student's own message while it is being saved, or if saving failed. */
  pending?: "sending" | "failed";
};

type TutorState = {
  conversationId: string;
  name: string;
  avatar: string | null;
  voice: boolean;
  rate: number;
  messages: TutorMessage[];
};

type OpenResult = {
  conversation_id: string;
  display_name: string | null;
  avatar_url: string | null;
  reply_mode: string | null;
  speech_rate: number | null;
  messages: TutorMessage[];
};

const memoryCache = new Map<string, TutorState>();
const cacheKey = (uid: string) => `campusos.tutor.v1.${uid}`;

function withDeadline<T>(p: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([Promise.resolve(p), deadline]).finally(() => clearTimeout(timer));
}

function uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function toState(r: OpenResult): TutorState {
  return {
    conversationId: r.conversation_id,
    name: r.display_name || "CampusOS Tutor",
    avatar: r.avatar_url,
    voice: r.reply_mode === "voice_only",
    rate: Number(r.speech_rate ?? 1) || 1,
    messages: (r.messages ?? []).filter((m) => m.message_type !== "system"),
  };
}

function saveCache(uid: string, s: TutorState) {
  const trimmed = { ...s, messages: s.messages.filter((m) => !m.pending).slice(-40) };
  memoryCache.set(uid, trimmed);
  void AsyncStorage.setItem(cacheKey(uid), JSON.stringify(trimmed)).catch(() => undefined);
}

async function readTutorError(error: unknown): Promise<string | null> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const body = (await ctx.json()) as { error?: string };
      if (body?.error) return body.error;
    } catch {
      /* not JSON */
    }
  }
  return null;
}

/** The AI tutor chat: one screen, one server call to open, one call per reply. */
export function TutorChat() {
  const { user } = useAuth();
  const colors = useTheme();
  const { resolved } = useThemeControls();
  const palette = resolved === "dark" ? CHAT.dark : CHAT.light;
  const insets = useSafeAreaInsets();
  const uid = user?.id ?? null;

  const [state, setState] = useState<TutorState | null>(() => (uid ? (memoryCache.get(uid) ?? null) : null));
  const [openError, setOpenError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<{ text: string; retry?: () => void } | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const thinkingRef = useRef(false);
  const welcomed = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopSpeaking();
    };
  }, []);

  const update = useCallback(
    (fn: (s: TutorState) => TutorState) => {
      setState((prev) => {
        if (!prev) return prev;
        const next = fn(prev);
        if (uid) saveCache(uid, next);
        return next;
      });
    },
    [uid],
  );

  const speak = useCallback((msgId: string, text: string, rate: number) => {
    setSpeakingId(msgId);
    void speakText(stripMarkdown(text), {
      rate,
      onDone: () => setSpeakingId((cur) => (cur === msgId ? null : cur)),
      onError: () => {
        setSpeakingId(null);
        setError({ text: "Your phone's text-to-speech is off. Turn on Google Speech Services in Android settings." });
      },
    });
  }, []);

  const welcome = useCallback(
    async (conversationId: string) => {
      if (welcomed.current) return;
      welcomed.current = true;
      thinkingRef.current = true;
      setThinking(true);
      try {
        const { data } = await withDeadline(
          supabase.functions.invoke("study-tutor", {
            body: { conversationId, action: "welcome", rich: true },
            timeout: REPLY_DEADLINE_MS,
          }),
          REPLY_DEADLINE_MS + 2000,
        );
        const hello = (data as { message?: TutorMessage } | null)?.message;
        if (hello && mounted.current) {
          update((s) => (s.messages.some((m) => m.id === hello.id) ? s : { ...s, messages: [...s.messages, hello] }));
        }
      } catch {
        /* the student can still type the first question */
      } finally {
        thinkingRef.current = false;
        if (mounted.current) setThinking(false);
      }
    },
    [update],
  );

  const open = useCallback(async () => {
    if (!uid) return;
    if (!memoryCache.has(uid)) {
      const raw = await AsyncStorage.getItem(cacheKey(uid)).catch(() => null);
      if (raw && mounted.current) {
        try {
          const saved = JSON.parse(raw) as TutorState;
          memoryCache.set(uid, saved);
          setState((prev) => prev ?? saved);
        } catch {
          /* broken cache: the server copy replaces it */
        }
      }
    }
    try {
      const { data, error: rpcError } = await withDeadline(supabase.rpc("open_ai_tutor", { p_limit: 60 }), OPEN_DEADLINE_MS);
      if (rpcError || !data) throw rpcError ?? new Error("Could not open the tutor");
      if (!mounted.current) return;
      const fresh = toState(data as OpenResult);
      setOpenError(null);
      setState((prev) => {
        // Keep anything sent from this screen that the server list doesn't have yet.
        const local = (prev?.conversationId === fresh.conversationId ? prev.messages : []).filter(
          (m) => m.pending || !fresh.messages.some((f) => f.id === m.id),
        );
        const recent = local.filter((m) => m.pending || Date.now() - new Date(m.created_at).getTime() < 120_000);
        const next = { ...fresh, messages: [...fresh.messages, ...recent] };
        saveCache(uid, next);
        return next;
      });
      if (!fresh.messages.length && !thinkingRef.current) void welcome(fresh.conversationId);
    } catch (e) {
      if (!mounted.current) return;
      const msg =
        e instanceof Error && e.message === "timeout"
          ? "Your connection is slow. Check your internet and try again."
          : e && typeof e === "object" && "message" in e
            ? String((e as { message: unknown }).message)
            : "Could not open the tutor.";
      setOpenError(msg);
    }
  }, [uid, welcome]);

  useFocusEffect(
    useCallback(() => {
      void open();
    }, [open]),
  );

  const requestReply = useCallback(
    async (conversationId: string, text: string) => {
      thinkingRef.current = true;
      setThinking(true);
      setError(null);
      try {
        const { data, error: fnError } = await withDeadline(
          supabase.functions.invoke("study-tutor", {
            body: { conversationId, message: text, rich: true },
            timeout: REPLY_DEADLINE_MS,
          }),
          REPLY_DEADLINE_MS + 2000,
        );
        if (!mounted.current) return;
        if (fnError) {
          const serverText = await readTutorError(fnError);
          setError({
            text: serverText || "The tutor couldn't reply. Check your connection and try again.",
            retry: () => void requestReply(conversationId, text),
          });
          return;
        }
        const json = (data ?? {}) as { error?: string; message?: TutorMessage; speakLocally?: string };
        if (json.error) {
          setError({ text: json.error, retry: () => void requestReply(conversationId, text) });
          return;
        }
        const reply = json.message;
        if (reply) {
          update((s) => (s.messages.some((m) => m.id === reply.id) ? s : { ...s, messages: [...s.messages, reply] }));
          if (json.speakLocally) speak(reply.id, json.speakLocally, stateRef.current?.rate ?? 1);
        }
      } catch (e) {
        if (!mounted.current) return;
        setError({
          text:
            e instanceof Error && e.message === "timeout"
              ? "The tutor took too long. Try again."
              : "Network error. Check your internet and try again.",
          retry: () => void requestReply(conversationId, text),
        });
      } finally {
        thinkingRef.current = false;
        if (mounted.current) setThinking(false);
      }
    },
    [update, speak],
  );

  const deliver = useCallback(
    async (localId: string, text: string) => {
      const s = stateRef.current;
      if (!s || !uid) return;
      update((cur) => ({
        ...cur,
        messages: cur.messages.map((m) => (m.id === localId ? { ...m, pending: "sending" } : m)),
      }));
      try {
        const { data, error: insertError } = await withDeadline(
          supabase
            .from("messages")
            .insert({ conversation_id: s.conversationId, sender_id: uid, body: text, message_type: "text", client_id: localId })
            .select("id, body, sender_id, created_at, message_type")
            .single(),
          OPEN_DEADLINE_MS,
        );
        if (insertError || !data) throw insertError ?? new Error("Send failed");
        const saved = data as TutorMessage;
        update((cur) => ({ ...cur, messages: cur.messages.map((m) => (m.id === localId ? saved : m)) }));
        void requestReply(s.conversationId, text);
      } catch {
        update((cur) => ({
          ...cur,
          messages: cur.messages.map((m) => (m.id === localId ? { ...m, pending: "failed" } : m)),
        }));
      }
    },
    [uid, update, requestReply],
  );

  function onSend() {
    const text = draft.trim();
    if (!text || !state || thinking) return;
    setDraft("");
    setError(null);
    const localId = uuid();
    update((s) => ({
      ...s,
      messages: [
        ...s.messages,
        { id: localId, body: text, sender_id: uid, created_at: new Date().toISOString(), message_type: "text", pending: "sending" },
      ],
    }));
    void deliver(localId, text);
  }

  function onMessageMenu(m: TutorMessage) {
    const fromAi = m.sender_id !== uid;
    const buttons: { text: string; style?: "cancel" | "destructive"; onPress?: () => void }[] = [
      { text: "Copy", onPress: () => void Clipboard.setStringAsync(fromAi ? stripMarkdown(m.body) : m.body) },
    ];
    if (fromAi) buttons.push({ text: "Read aloud", onPress: () => speak(m.id, m.body, state?.rate ?? 1) });
    if (m.pending === "failed") {
      buttons.push({ text: "Try sending again", onPress: () => void deliver(m.id, m.body) });
      buttons.push({
        text: "Remove",
        style: "destructive",
        onPress: () => update((s) => ({ ...s, messages: s.messages.filter((x) => x.id !== m.id) })),
      });
    }
    actionSheet("Message", buttons);
  }

  function onMenu() {
    if (!state) return;
    actionSheet(state.name, [
      { text: "Tutor settings", onPress: () => router.push(`/inbox/ai-profile?conversationId=${state.conversationId}`) },
      {
        text: "Clear chat",
        style: "destructive",
        onPress: () =>
          notify("Clear this chat?", "Your tutor forgets this conversation.", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Clear",
              style: "destructive",
              onPress: () => {
                clearConversation(supabase, state.conversationId)
                  .then(() => {
                    welcomed.current = false;
                    update((s) => ({ ...s, messages: [] }));
                    setError(null);
                  })
                  .catch((e) => setError({ text: e instanceof Error ? e.message : "Could not clear the chat" }));
              },
            },
          ]),
      },
    ]);
  }

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  }

  const list = state ? [...state.messages].reverse() : [];
  const canSend = Boolean(draft.trim()) && Boolean(state) && !thinking;
  const statusFooter = (
    <View>
      {thinking ? <TypingBubble color={palette.theirs} dot={colors.muted} /> : null}
      {error ? (
        <View style={[styles.errorBanner, { backgroundColor: palette.theirs, borderColor: colors.danger }]}>
          <Ionicons name="alert-circle" size={18} color={colors.danger} />
          <AppText size={13} style={{ flex: 1 }}>
            {error.text}
          </AppText>
          {error.retry ? (
            <Pressable onPress={error.retry} hitSlop={8}>
              <AppText size={13} weight="700" style={{ color: colors.accent }}>
                Try again
              </AppText>
            </Pressable>
          ) : (
            <Pressable onPress={() => setError(null)} hitSlop={10}>
              <Ionicons name="close" size={16} color={colors.muted} />
            </Pressable>
          )}
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={[styles.top, { borderBottomColor: colors.border }]}>
        <Pressable onPress={goBack} style={styles.iconBtn} accessibilityLabel="Back">
          <Ionicons name="arrow-back" size={22} color={colors.fg} />
        </Pressable>
        <Pressable
          onPress={() => state && router.push(`/inbox/ai-profile?conversationId=${state.conversationId}`)}
          style={styles.headerMain}
        >
          <AiAvatar avatarKey={state?.avatar} size={40} />
          <View style={{ flex: 1 }}>
            <AppText weight="700" size={16} numberOfLines={1}>
              {state?.name ?? "CampusOS Tutor"}
            </AppText>
            <AppText size={12} numberOfLines={1} style={{ color: thinking ? colors.success : colors.muted }}>
              {thinking ? "typing…" : "AI tutor"}
            </AppText>
          </View>
        </Pressable>
        <Pressable onPress={onMenu} style={styles.iconBtn} accessibilityLabel="Tutor options">
          <Ionicons name="ellipsis-vertical" size={18} color={colors.fg} />
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: palette.wall }}
        behavior="padding"
        keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 56 : 24}
      >
        {!state ? (
          <View style={styles.center}>
            {openError ? (
              <View style={{ alignItems: "center", gap: 12, paddingHorizontal: 32 }}>
                <Ionicons name="cloud-offline-outline" size={32} color={colors.muted} />
                <AppText muted style={{ textAlign: "center" }}>
                  {openError}
                </AppText>
                <Pressable
                  onPress={() => {
                    setOpenError(null);
                    void open();
                  }}
                  style={[styles.pillBtn, { backgroundColor: colors.inverseBg }]}
                >
                  <AppText weight="700" style={{ color: colors.inverseFg }}>
                    Try again
                  </AppText>
                </Pressable>
              </View>
            ) : (
              <ActivityIndicator color={colors.fg} />
            )}
          </View>
        ) : !list.length ? (
          <View style={{ flex: 1, justifyContent: "flex-end", paddingHorizontal: 10, paddingVertical: 12 }}>
            {thinking ? null : (
              <View style={[styles.hint, { backgroundColor: palette.theirs }]}>
                <AppText size={13} muted style={{ textAlign: "center" }}>
                  Ask anything about your courses, exams or assignments.
                </AppText>
              </View>
            )}
            {statusFooter}
          </View>
        ) : (
          <FlatList
            inverted
            data={list}
            keyExtractor={(m) => m.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 12 }}
            initialNumToRender={12}
            windowSize={9}
            ListHeaderComponent={statusFooter}
            renderItem={({ item }) => (
              <Bubble
                item={item}
                mine={item.sender_id === uid}
                palette={palette}
                speaking={speakingId === item.id}
                onLongPress={onMessageMenu}
                onSpeak={(m) => {
                  if (speakingId === m.id) {
                    stopSpeaking();
                    setSpeakingId(null);
                  } else speak(m.id, m.body, state.rate);
                }}
                onRetry={(m) => void deliver(m.id, m.body)}
              />
            )}
          />
        )}

        <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 8) }]}>
          <View style={[styles.inputPill, { backgroundColor: palette.composer }]}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Ask your tutor"
              placeholderTextColor={colors.muted}
              multiline
              style={[styles.input, { color: colors.fg }]}
            />
          </View>
          <Pressable
            onPress={onSend}
            disabled={!canSend}
            style={[styles.send, { backgroundColor: colors.inverseBg, opacity: canSend ? 1 : 0.5 }]}
            accessibilityLabel="Send"
          >
            {thinking ? (
              <ActivityIndicator size="small" color={colors.inverseFg} />
            ) : (
              <Ionicons name="send" size={18} color={colors.inverseFg} />
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

type BubbleProps = {
  item: TutorMessage;
  mine: boolean;
  palette: (typeof CHAT)["light"];
  speaking: boolean;
  onLongPress: (m: TutorMessage) => void;
  onSpeak: (m: TutorMessage) => void;
  onRetry: (m: TutorMessage) => void;
};

const Bubble = memo(function Bubble({ item, mine, palette, speaking, onLongPress, onSpeak, onRetry }: BubbleProps) {
  const colors = useTheme();
  return (
    <Pressable
      onLongPress={() => onLongPress(item)}
      onPress={item.pending === "failed" ? () => onRetry(item) : undefined}
      delayLongPress={350}
      style={[
        styles.bubble,
        mine ? styles.tailMine : [styles.tailTheirs, styles.bubbleWide],
        { alignSelf: mine ? "flex-end" : "flex-start", backgroundColor: mine ? palette.mine : palette.theirs },
      ]}
    >
      {mine ? (
        <AppText size={15} style={{ color: colors.fg, lineHeight: 21 }}>
          {item.body}
        </AppText>
      ) : (
        <RichText text={item.body} />
      )}
      <View style={styles.meta}>
        {!mine ? (
          <Pressable
            onPress={() => onSpeak(item)}
            hitSlop={10}
            accessibilityLabel={speaking ? "Stop reading" : "Read aloud"}
            style={{ marginRight: "auto" }}
          >
            <Ionicons
              name={speaking ? "stop-circle" : "volume-medium-outline"}
              size={16}
              color={speaking ? colors.success : colors.muted}
            />
          </Pressable>
        ) : null}
        {item.pending === "failed" ? (
          <AppText size={11} style={{ color: colors.danger }}>
            Not sent · tap to retry
          </AppText>
        ) : (
          <AppText size={10} muted>
            {item.pending === "sending" ? "Sending…" : timeLabel(item.created_at)}
          </AppText>
        )}
      </View>
    </Pressable>
  );
});

function TypingBubble({ color, dot }: { color: string; dot: string }) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(anim, { toValue: 3, duration: 900, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [anim]);
  return (
    <View style={[styles.bubble, styles.tailTheirs, styles.typing, { backgroundColor: color, alignSelf: "flex-start" }]}>
      {[0, 1, 2].map((i) => (
        <Animated.View
          key={i}
          style={[
            styles.typingDot,
            {
              backgroundColor: dot,
              opacity: anim.interpolate({
                inputRange: [0, 1, 2, 3],
                outputRange: [i === 0 ? 1 : 0.35, i === 1 ? 1 : 0.35, i === 2 ? 1 : 0.35, i === 0 ? 1 : 0.35],
              }),
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  top: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 4,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
  iconBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  headerMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  pillBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 20 },
  hint: { alignSelf: "center", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, marginTop: 24, maxWidth: "86%" },
  bubble: {
    maxWidth: "82%",
    minWidth: 76,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 4,
    marginTop: 8,
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 1,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  bubbleWide: { maxWidth: "94%", paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6 },
  tailMine: { borderTopRightRadius: 3 },
  tailTheirs: { borderTopLeftRadius: 3 },
  meta: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4, marginTop: 2 },
  typing: { flexDirection: "row", gap: 5, paddingVertical: 12, minWidth: 0 },
  typingDot: { width: 7, height: 7, borderRadius: 4 },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
    padding: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 6, paddingHorizontal: 8, paddingTop: 6 },
  inputPill: {
    flex: 1,
    minHeight: 46,
    borderRadius: 23,
    paddingHorizontal: 14,
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  input: { maxHeight: 120, paddingVertical: 10, fontSize: 16 },
  send: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
});
