import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { Empty, Group, ListRow, Notice, PageShell, Panel, Segmented } from "@/src/components/page";
import { AppText, Button, Field, Input } from "@/src/components/ui";
import { callAi, errorText, rpc, uploadPicked } from "@/src/lib/community";
import { MediaError, pickDocuments, pickFromCamera, pickFromLibrary, type PickedFile } from "@/src/lib/chat-media";
import { actionSheet, toast } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";

type NoteRow = {
  id: string;
  title: string;
  source_kind: string;
  extracted: boolean;
  char_count: number;
  created_at: string;
  outputs: Record<string, number>;
};

const ICONS: Record<string, "document-text-outline" | "image-outline" | "reader-outline" | "folder-outline"> = {
  text: "reader-outline",
  pdf: "document-text-outline",
  image: "image-outline",
  room_file: "folder-outline",
};

export default function StudyNotes() {
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<{ used: number; limit: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const [mode, setMode] = useState<"text" | "file">("text");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<PickedFile | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, u] = await Promise.all([rpc<NoteRow[]>("list_study_notes"), rpc<{ used: number; limit: number }>("my_ai_usage")]);
      setNotes(list ?? []);
      setUsage(u);
    } catch (e) {
      toast.error("Couldn't load your notes", errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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

  const canSave = mode === "text" ? text.trim().length >= 20 : !!file;

  return (
    <PageShell
      title="My study notes"
      subtitle="Turn your notes into summaries, flashcards and practice questions"
      loading={loading}
      onRefresh={load}
      footer={!adding ? <Button title="Add notes" onPress={() => setAdding(true)} /> : undefined}
    >
      {usage ? (
        <Notice icon="sparkles-outline">
          {`AI uses today: ${usage.used} of ${usage.limit}. It resets at midnight.`}
        </Notice>
      ) : null}

      {adding ? (
        <Panel>
          <Segmented value={mode} onChange={setMode} options={[{ value: "text", label: "Paste text" }, { value: "file", label: "PDF or photo" }]} />
          <Field label="Title">
            <Input value={title} onChangeText={setTitle} placeholder="e.g. MTH 101 Limits" maxLength={120} />
          </Field>
          {mode === "text" ? (
            <Field label="Your notes" hint="At least 20 characters.">
              <Input value={text} onChangeText={setText} placeholder="Paste or type your notes" multiline style={{ minHeight: 160, textAlignVertical: "top" }} />
            </Field>
          ) : (
            <View style={{ gap: 8 }}>
              <Button title={file ? `Change: ${file.name}` : "Choose a PDF or photo"} variant="secondary" compact onPress={chooseFile} />
              <AppText muted size={12}>
                Photos of handwritten or printed notes are read for you. Files up to 20 MB.
              </AppText>
            </View>
          )}
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="Cancel" variant="ghost" compact onPress={() => setAdding(false)} style={{ flex: 1 }} />
            <Button title="Save" compact loading={saving} disabled={!canSave} onPress={save} style={{ flex: 1 }} />
          </View>
        </Panel>
      ) : null}

      {notes.length === 0 && !adding ? (
        <Empty icon="reader-outline" title="No notes yet" body="Add your lecture notes, a PDF or a photo of your jotter. You can also add a file from a room you joined." />
      ) : (
        <Group>
          {notes.map((n) => (
            <ListRow
              key={n.id}
              icon={ICONS[n.source_kind] ?? "reader-outline"}
              title={n.title}
              subtitle={Object.keys(n.outputs ?? {}).length ? Object.keys(n.outputs).join(" · ") : "No study tools used yet"}
              chevron
              onPress={() => router.push(`/study/notes/${n.id}` as never)}
            />
          ))}
        </Group>
      )}
    </PageShell>
  );
}
