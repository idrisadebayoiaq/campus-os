import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Empty, Group, Notice, PageShell, Panel, ScrollChips, Segmented } from "@/src/components/page";
import { AppText, Button, Field, Input, SearchBar } from "@/src/components/ui";
import { callAi, errorText, rpc, uploadPicked } from "@/src/lib/community";
import { MediaError, pickDocuments, pickFromCamera, pickFromLibrary, type PickedFile } from "@/src/lib/chat-media";
import { actionSheet, notify, toast } from "@/src/lib/feedback";
import {
  NOTE_COLORS,
  deleteNote,
  editedAgo,
  isPlain,
  listNotes,
  noteHex,
  noteTitle,
  setNoteColor,
  setNotePinned,
  type NoteListRow,
} from "@/src/lib/notes";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

type Filter = "all" | "mine" | "ai";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "mine", label: "Mine" },
  { value: "ai", label: "AI & files" },
];

const KIND_LABEL: Record<string, string> = { text: "Text", pdf: "PDF", image: "Photo", room_file: "Room file" };
const TOOL_LABEL: Record<string, string> = { summary: "Summary", flashcards: "Flashcards", questions: "Questions", revise: "Revision", quiz_draft: "Quiz draft" };

export default function StudyNotes() {
  const { isExamPrep } = useStudentKind();
  const [notes, setNotes] = useState<NoteListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<{ used: number; limit: number } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [mode, setMode] = useState<"text" | "file">("text");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<PickedFile | null>(null);
  const [saving, setSaving] = useState(false);
  const queryRef = useRef("");
  const loadedQuery = useRef<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const q = queryRef.current.trim();
    const mine = ++requestId.current;
    try {
      const [list, u] = await Promise.all([listNotes(q), rpc<{ used: number; limit: number }>("my_ai_usage")]);
      if (mine !== requestId.current) return;
      loadedQuery.current = q;
      setNotes(list ?? []);
      setUsage(u);
    } catch (e) {
      if (mine === requestId.current) toast.error("Couldn't load your notes", errorText(e));
    } finally {
      if (mine === requestId.current) setLoading(false);
    }
  }, []);

  // Reload when coming back from a note, so edits, pins and deletes show straight away.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    queryRef.current = query;
    if (loadedQuery.current === null || loadedQuery.current === query.trim()) return;
    const t = setTimeout(() => void load(), 300);
    return () => clearTimeout(t);
  }, [query, load]);

  async function chooseFile() {
    try {
      actionSheet("Add a file", [
        {
          text: "Take a photo",
          onPress: async () => {
            const r = await pickFromCamera().catch(onMediaError);
            const f = r?.find((x) => x.kind === "image");
            if (f) setFile(f);
          },
        },
        {
          text: "Choose a photo",
          onPress: async () => {
            const r = await pickFromLibrary().catch(onMediaError);
            const f = r?.find((x) => x.kind === "image");
            if (f) setFile(f);
          },
        },
        {
          text: "Choose a PDF",
          onPress: async () => {
            const r = await pickDocuments().catch(onMediaError);
            const f = r?.find((x) => x.mime === "application/pdf" || x.name.toLowerCase().endsWith(".pdf"));
            if (f) setFile(f);
            else if (r?.length) toast.error("PDF only", "Pick a PDF file, or paste your notes as text.");
          },
        },
      ]);
    } catch (e) {
      onMediaError(e);
    }
  }

  function onMediaError(e: unknown) {
    toast.error("Couldn't add that", e instanceof MediaError ? e.message : errorText(e));
    return undefined;
  }

  async function save() {
    setSaving(true);
    try {
      let note: { id: string };
      if (mode === "text") {
        note = await rpc<{ id: string }>("add_study_note", { p_title: title || "My notes", p_kind: "text", p_text: text });
      } else {
        if (!file) throw new Error("Choose a PDF or photo first");
        const { data: sess } = await supabase.auth.getSession();
        const uid = sess.session?.user.id;
        if (!uid) throw new Error("Sign in first");
        const path = await uploadPicked("study-notes", uid, file);
        const kind = file.kind === "image" ? "image" : "pdf";
        note = await rpc<{ id: string }>("add_study_note", { p_title: title || file.name.replace(/\.[^.]+$/, ""), p_kind: kind, p_path: path, p_mime: file.mime });
        // Read the text now so the first study tool is quick. Failure is fine, it is retried later.
        void callAi({ action: "extract", note_id: note.id }).catch(() => undefined);
      }
      setAdding(false);
      setTitle("");
      setText("");
      setFile(null);
      await load();
      router.push(`/study/notes/${note.id}` as never);
    } catch (e) {
      toast.error("Couldn't save the note", errorText(e));
    } finally {
      setSaving(false);
    }
  }

  function noteMenu(n: NoteListRow) {
    actionSheet(noteTitle(n), [
      {
        text: n.pinned ? "Unpin" : "Pin to top",
        onPress: async () => {
          setNotes((list) => list.map((x) => (x.id === n.id ? { ...x, pinned: !n.pinned } : x)));
          await setNotePinned(n.id, !n.pinned).catch((e) => toast.error("Couldn't pin the note", errorText(e)));
          await load();
        },
      },
      {
        text: "Colour label",
        onPress: () =>
          actionSheet("Colour label", [
            ...NOTE_COLORS.map((c) => ({
              text: c.key === n.color ? `${c.label} ✓` : c.label,
              onPress: async () => {
                setNotes((list) => list.map((x) => (x.id === n.id ? { ...x, color: c.key } : x)));
                await setNoteColor(n.id, c.key).catch((e) => toast.error("Couldn't change the colour", errorText(e)));
              },
            })),
            {
              text: "No colour",
              onPress: async () => {
                setNotes((list) => list.map((x) => (x.id === n.id ? { ...x, color: null } : x)));
                await setNoteColor(n.id, null).catch((e) => toast.error("Couldn't change the colour", errorText(e)));
              },
            },
          ]),
      },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          notify("Delete this note?", isPlain(n.source_kind) ? "This can't be undone." : "Its saved study tools are deleted too. Flashcard decks stay in Flashcards.", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Delete",
              style: "destructive",
              onPress: async () => {
                setNotes((list) => list.filter((x) => x.id !== n.id));
                await deleteNote(n.id).catch((e) => toast.error("Couldn't delete the note", errorText(e)));
                await load();
              },
            },
          ]),
      },
    ]);
  }

  const canSave = mode === "text" ? text.trim().length >= 20 : !!file;
  const shown = notes.filter((n) => filter === "all" || (filter === "mine") === isPlain(n.source_kind));
  const pinned = shown.filter((n) => n.pinned);
  const others = shown.filter((n) => !n.pinned);
  const searching = query.trim().length > 0;

  return (
    <PageShell
      title="Notes"
      subtitle="Write freely, or let AI help you study"
      loading={loading}
      onRefresh={load}
      footer={
        !adding ? (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="New note" onPress={() => router.push("/study/notes/new" as never)} style={{ flex: 1 }} />
            <Button title="Add AI notes" variant="secondary" onPress={() => setAdding(true)} style={{ flex: 1 }} />
          </View>
        ) : undefined
      }
    >
      {adding ? (
        <Panel>
          <AppText weight="700" size={17}>
            Add study material for the AI
          </AppText>
          <Segmented value={mode} onChange={setMode} options={[{ value: "text", label: "Paste text" }, { value: "file", label: "PDF or photo" }]} />
          <Field label="Title">
            <Input
              value={title}
              onChangeText={setTitle}
              placeholder={isExamPrep ? "e.g. JAMB Biology: Cell division" : "e.g. MTH 101 Limits"}
              maxLength={120}
            />
          </Field>
          {mode === "text" ? (
            <Field label="Notes">
              <Input value={text} onChangeText={setText} placeholder="Paste or type notes (20+ chars)" multiline style={{ minHeight: 160, textAlignVertical: "top" }} />
            </Field>
          ) : (
            <View style={{ gap: 8 }}>
              <Button title={file ? `Change: ${file.name}` : "Choose PDF or photo"} variant="secondary" compact onPress={chooseFile} />
            </View>
          )}
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="Cancel" variant="ghost" compact onPress={() => setAdding(false)} style={{ flex: 1 }} />
            <Button title="Save" compact loading={saving} disabled={!canSave} onPress={save} style={{ flex: 1 }} />
          </View>
        </Panel>
      ) : null}

      <View style={{ gap: 12 }}>
        <SearchBar value={query} onChangeText={setQuery} placeholder="Search notes" />
        <ScrollChips options={FILTERS} value={filter} onChange={(v) => setFilter(v as Filter)} />
      </View>

      {usage && filter !== "mine" ? (
        <Notice icon="sparkles-outline">{`AI credits today: ${usage.used}/${usage.limit}. Writing and saving notes is free.`}</Notice>
      ) : null}

      {shown.length === 0 && !adding ? (
        searching ? (
          <Empty icon="search-outline" title="No matches" body={`Nothing in your notes matches “${query.trim()}”.`} />
        ) : filter === "mine" ? (
          <Empty icon="create-outline" title="No notes yet" body="Tap New note to jot down ideas, lists or reminders, like on your phone." />
        ) : filter === "ai" ? (
          <Empty icon="sparkles-outline" title="No AI notes yet" body="Add text, a PDF or a photo and turn it into summaries, flashcards and practice questions." />
        ) : (
          <Empty icon="reader-outline" title="Nothing here yet" body="Write a quick note, or add study material and let the AI help you revise." />
        )
      ) : null}

      {pinned.length ? (
        <NoteSection label="Pinned" notes={pinned} onMenu={noteMenu} />
      ) : null}
      {others.length ? (
        <NoteSection label={pinned.length ? "Others" : undefined} notes={others} onMenu={noteMenu} />
      ) : null}
      {shown.length ? (
        <AppText muted size={12} style={{ textAlign: "center" }}>
          Press and hold a note to pin, colour or delete it.
        </AppText>
      ) : null}
    </PageShell>
  );
}

function NoteSection({ label, notes, onMenu }: { label?: string; notes: NoteListRow[]; onMenu: (n: NoteListRow) => void }) {
  return (
    <View style={{ gap: 8 }}>
      {label ? (
        <AppText muted size={12} weight="700" style={{ letterSpacing: 0.6 }}>
          {label.toUpperCase()}
        </AppText>
      ) : null}
      <Group>
        {notes.map((n) => (
          <NoteRowView key={n.id} n={n} onMenu={() => onMenu(n)} />
        ))}
      </Group>
    </View>
  );
}

function NoteRowView({ n, onMenu }: { n: NoteListRow; onMenu: () => void }) {
  const c = useTheme();
  const plain = isPlain(n.source_kind);
  const hex = noteHex(n.color);
  const title = noteTitle(n);
  const tidy = (s: string) => s.replace(/[-*] \[[xX]\]/g, "☑").replace(/[-*] \[ \]/g, "☐");
  const preview = plain
    ? tidy(n.title.trim() ? n.preview : n.preview.slice(title.length)).trim()
    : Object.keys(n.outputs ?? {}).length
      ? Object.keys(n.outputs).map((k) => TOOL_LABEL[k] ?? k).join(" · ")
      : "No study tools used yet";
  const kind = plain ? "Note" : n.from_feed ? "From your course" : KIND_LABEL[n.source_kind] ?? "File";
  return (
    <Pressable
      onPress={() => router.push(`/study/notes/${n.id}` as never)}
      onLongPress={onMenu}
      delayLongPress={350}
      accessibilityHint="Press and hold for pin, colour and delete"
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
    >
      {hex ? <View style={[styles.bar, { backgroundColor: hex }]} /> : null}
      <View style={[styles.icon, { backgroundColor: plain ? c.soft : c.accentSoft }]}>
        <Ionicons name={plain ? "create-outline" : n.from_feed ? "bulb-outline" : "sparkles-outline"} size={17} color={c.fg} />
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <AppText weight="600" numberOfLines={1}>
          {title}
        </AppText>
        {preview ? (
          <AppText muted size={13} numberOfLines={2} style={{ lineHeight: 18 }}>
            {preview}
          </AppText>
        ) : null}
        <View style={styles.meta}>
          {n.pinned ? <Ionicons name="pin" size={11} color={c.accent} /> : null}
          <AppText muted size={11.5}>
            {`${kind} · ${editedAgo(n.updated_at)}`}
          </AppText>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={16} color={c.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 13, minHeight: 64 },
  bar: { position: "absolute", left: 0, top: 10, bottom: 10, width: 4, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  meta: { flexDirection: "row", alignItems: "center", gap: 4 },
});
