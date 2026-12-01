import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Group, ListRow, Notice, PageShell, Panel, Pill, Segmented } from "@/src/components/page";
import { PlainNoteEditor } from "@/src/components/plain-note-editor";
import { RichText } from "@/src/components/rich-text";
import { AppText, Button, Input } from "@/src/components/ui";
import { callAi, errorText, rpc } from "@/src/lib/community";
import { actionSheet, notify, toast } from "@/src/lib/feedback";
import { NOTE_COLORS, deleteNote, editedAgo, noteHex, setNoteColor, setNotePinned, usePlainNoteDraft } from "@/src/lib/notes";
import { useTheme } from "@/src/theme/ThemeProvider";

type Output = { id: string; kind: string; content: any; created_at: string };
type Note = {
  id: string;
  title: string;
  source_kind: string;
  extracted: boolean;
  char_count: number;
  text_preview: string;
  feed_item_id?: string | null;
  outputs: Output[];
  updated_at?: string;
  pinned?: boolean;
  color?: string | null;
  /** Full text, only for plain notes. */
  body?: string | null;
};
type Turn = { role: "user" | "assistant"; content: string };

const TOOLS = [
  { kind: "summary", label: "Summary", hint: "Key points and terms", icon: "list-outline" },
  { kind: "flashcards", label: "Flashcards", hint: "Flip cards to memorise", icon: "albums-outline" },
  { kind: "questions", label: "Practice questions", hint: "Exam-style multiple choice", icon: "help-circle-outline" },
  { kind: "revise", label: "Revise with me", hint: "Short lesson with checks", icon: "school-outline" },
] as const;

export default function NoteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const [note, setNote] = useState<Note | null>(null);
  const [loading, setLoading] = useState(!isNew);

  const load = useCallback(async () => {
    if (!id || isNew) {
      setLoading(false);
      return;
    }
    try {
      setNote(await rpc<Note>("get_study_note", { p_note: id }));
    } catch (e) {
      toast.error("Couldn't open the note", errorText(e));
    } finally {
      setLoading(false);
    }
  }, [id, isNew]);

  useEffect(() => {
    void load();
  }, [load]);

  if (isNew) return <PlainNote note={null} />;
  if (note?.source_kind === "plain") return <PlainNote note={note} />;
  return <AiNote id={id} note={note} loading={loading} load={load} />;
}

const leave = () => (router.canGoBack() ? router.back() : router.replace("/study/notes"));

/* ------------------------------ plain notes ------------------------------ */

function PlainNote({ note }: { note: Note | null }) {
  const draft = usePlainNoteDraft({ id: note?.id ?? null, title: note?.title ?? "", body: note?.body ?? "" });
  const [tab, setTab] = useState<"write" | "tools" | "ask">("write");
  const [pinned, setPinned] = useState(!!note?.pinned);
  const [color, setColor] = useState<string | null>(note?.color ?? null);
  const [outputs, setOutputs] = useState<Output[]>(note?.outputs ?? []);
  const [open, setOpen] = useState<Output | null>(null);
  const [chat, setChat] = useState<Turn[]>([]);

  async function ensureSaved() {
    const noteId = await draft.flush();
    if (!noteId) toast.info("Write something first");
    return noteId;
  }

  // The AI tools read the saved note, so save first. Plain writing never costs AI credits.
  async function prepareAi() {
    if (draft.body.trim().length < 20) {
      toast.info("Write a little more first", "The AI tools need at least 20 characters in the note.");
      return null;
    }
    return ensureSaved();
  }

  async function reloadOutputs(noteId: string) {
    const n = await rpc<Note>("get_study_note", { p_note: noteId }).catch(() => null);
    if (n) setOutputs(n.outputs);
  }

  async function togglePin() {
    const noteId = await ensureSaved();
    if (!noteId) return;
    const next = !pinned;
    setPinned(next);
    await setNotePinned(noteId, next).catch((e) => {
      setPinned(!next);
      toast.error("Couldn't pin the note", errorText(e));
    });
  }

  async function applyColor(next: string | null) {
    const noteId = await ensureSaved();
    if (!noteId) return;
    const before = color;
    setColor(next);
    await setNoteColor(noteId, next).catch((e) => {
      setColor(before);
      toast.error("Couldn't change the colour", errorText(e));
    });
  }

  function remove() {
    notify("Delete this note?", "This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          draft.discard();
          if (draft.id) await deleteNote(draft.id).catch(() => undefined);
          leave();
        },
      },
    ]);
  }

  if (open) {
    return (
      <OutputView
        output={open}
        onBack={() => setOpen(null)}
        onDelete={async () => {
          await rpc("delete_study_output", { p_output: open.id }).catch(() => undefined);
          setOpen(null);
          if (draft.id) await reloadOutputs(draft.id);
        }}
      />
    );
  }

  const status =
    draft.status === "saving"
      ? "Saving…"
      : draft.status === "saved"
        ? "Saved"
        : draft.status === "error"
          ? "Not saved yet, retrying"
          : draft.id
            ? `Edited ${editedAgo(draft.savedAt ?? note?.updated_at)}`
            : "New note";

  return (
    <PageShell
      title={note ? "Note" : "New note"}
      subtitle={status}
      right={<NoteActions pinned={pinned} color={color} onPin={togglePin} onColor={applyColor} onDelete={remove} />}
    >
      <Segmented
        value={tab}
        onChange={(t) => {
          if (t !== "write") void draft.flush();
          setTab(t);
        }}
        options={[
          { value: "write", label: "Write" },
          { value: "tools", label: "Study tools" },
          { value: "ask", label: "Ask AI" },
        ]}
      />
      {tab === "write" ? (
        <PlainNoteEditor
          title={draft.title}
          body={draft.body}
          onTitle={draft.setTitle}
          onBody={draft.setBody}
          onBlur={() => void draft.flush()}
          autoFocus={!note}
        />
      ) : tab === "tools" ? (
        <StudyTools
          prepare={prepareAi}
          outputs={outputs}
          onOpen={setOpen}
          onChanged={reloadOutputs}
          intro={<Notice icon="sparkles-outline">Turn this note into a summary, flashcards or practice questions. AI tools use credits; writing notes is free.</Notice>}
        />
      ) : (
        <AskAbout prepare={prepareAi} chat={chat} setChat={setChat} />
      )}
    </PageShell>
  );
}

function NoteActions({
  pinned,
  color,
  onPin,
  onColor,
  onDelete,
}: {
  pinned: boolean;
  color: string | null;
  onPin: () => void;
  onColor: (c: string | null) => void;
  onDelete?: () => void;
}) {
  const colors = useTheme();
  const hex = noteHex(color);
  const pickColor = () =>
    actionSheet("Colour label", [
      ...NOTE_COLORS.map((c) => ({ text: c.key === color ? `${c.label} ✓` : c.label, onPress: () => onColor(c.key) })),
      { text: "No colour", onPress: () => onColor(null) },
    ]);
  const btn = { width: 40, height: 40, borderRadius: 20, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: colors.surface };
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Pressable onPress={onPin} hitSlop={6} accessibilityLabel={pinned ? "Unpin note" : "Pin note"} style={btn}>
        <Ionicons name={pinned ? "pin" : "pin-outline"} size={18} color={pinned ? colors.accent : colors.fg} />
      </Pressable>
      <Pressable onPress={pickColor} hitSlop={6} accessibilityLabel="Colour label" style={btn}>
        {hex ? <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: hex }} /> : <Ionicons name="color-palette-outline" size={18} color={colors.fg} />}
      </Pressable>
      {onDelete ? (
        <Pressable onPress={onDelete} hitSlop={6} accessibilityLabel="Delete note" style={btn}>
          <Ionicons name="trash-outline" size={18} color={colors.fg} />
        </Pressable>
      ) : null}
    </View>
  );
}

/* ------------------------------ AI and file notes ------------------------------ */

function AiNote({ id, note, loading, load }: { id: string; note: Note | null; loading: boolean; load: () => Promise<void> }) {
  const [tab, setTab] = useState<"tools" | "ask">("tools");
  const [open, setOpen] = useState<Output | null>(null);
  const [chat, setChat] = useState<Turn[]>([]);
  const [pinned, setPinned] = useState(!!note?.pinned);
  const [color, setColor] = useState<string | null>(note?.color ?? null);

  useEffect(() => {
    setPinned(!!note?.pinned);
    setColor(note?.color ?? null);
  }, [note?.pinned, note?.color]);

  function remove() {
    notify("Delete this note?", "Its saved study tools are deleted too. Flashcard decks stay in Flashcards.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await deleteNote(id).catch(() => undefined);
          leave();
        },
      },
    ]);
  }

  if (open) return <OutputView output={open} onBack={() => setOpen(null)} onDelete={async () => { await rpc("delete_study_output", { p_output: open.id }).catch(() => undefined); setOpen(null); await load(); }} />;

  if (!loading && !note) {
    return (
      <PageShell title="Note" onRefresh={load}>
        <Notice tone="warn">This note isn&apos;t available.</Notice>
      </PageShell>
    );
  }

  return (
    <PageShell
      title={note?.title ?? "Note"}
      subtitle={note ? `${note.char_count.toLocaleString()} characters` : undefined}
      loading={loading}
      onRefresh={load}
      right={
        note ? (
          <NoteActions
            pinned={pinned}
            color={color}
            onPin={() => {
              const next = !pinned;
              setPinned(next);
              void setNotePinned(id, next).catch(() => setPinned(!next));
            }}
            onColor={(c) => {
              const before = color;
              setColor(c);
              void setNoteColor(id, c).catch(() => setColor(before));
            }}
          />
        ) : undefined
      }
    >
      {note && !note.extracted && note.source_kind !== "text" ? <Notice icon="time-outline">Text will be extracted on first use.</Notice> : null}
      <Segmented value={tab} onChange={setTab} options={[{ value: "tools", label: "Study tools" }, { value: "ask", label: "Ask about it" }]} />

      {tab === "tools" ? (
        <>
          <StudyTools
            prepare={async () => id}
            outputs={note?.outputs ?? []}
            onOpen={setOpen}
            onChanged={() => load()}
            intro={
              note?.feed_item_id ? (
                <Group>
                  <ListRow
                    icon="bulb-outline"
                    title="Read full guide"
                    subtitle="Saved from For your course"
                    chevron
                    onPress={() => router.push(`/study/feed/${note.feed_item_id}` as Href)}
                  />
                </Group>
              ) : null
            }
          />
          <Button title="Delete note" variant="ghost" compact onPress={remove} />
        </>
      ) : (
        <AskAbout prepare={async () => id} chat={chat} setChat={setChat} />
      )}
    </PageShell>
  );
}

/* ------------------------------ shared AI tools ------------------------------ */

function StudyTools({
  prepare,
  outputs,
  onOpen,
  onChanged,
  intro,
}: {
  /** Returns the saved note id to use, or null to stop. */
  prepare: () => Promise<string | null>;
  outputs: Output[];
  onOpen: (o: Output) => void;
  onChanged: (noteId: string) => Promise<void>;
  intro?: ReactNode;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const saved = outputs.filter((o) => o.kind !== "answer");

  async function generate(kind: string) {
    if (busy) return;
    setBusy(kind);
    try {
      const noteId = await prepare();
      if (!noteId) return;
      const r = await callAi<{ output: Output }>({ action: "generate", note_id: noteId, kind });
      await onChanged(noteId);
      if (r.output) onOpen(r.output);
    } catch (e) {
      toast.error("Couldn't do that", errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {intro}
      <Group>
        {TOOLS.map((t) => (
          <ListRow
            key={t.kind}
            icon={t.icon}
            title={t.label}
            subtitle={busy === t.kind ? "Working on it…" : t.hint}
            chevron
            onPress={() => void generate(t.kind)}
          />
        ))}
      </Group>
      {saved.length > 0 ? (
        <>
          <AppText weight="700" size={17}>
            Saved
          </AppText>
          <Group>
            {saved.map((o) => (
              <ListRow key={o.id} title={labelOf(o.kind)} subtitle={new Date(o.created_at).toLocaleString()} chevron onPress={() => onOpen(o)} />
            ))}
          </Group>
        </>
      ) : null}
    </>
  );
}

function AskAbout({ prepare, chat, setChat }: { prepare: () => Promise<string | null>; chat: Turn[]; setChat: (fn: (c: Turn[]) => Turn[]) => void }) {
  const colors = useTheme();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  async function ask() {
    const question = q.trim();
    if (!question || busy) return;
    setBusy(true);
    try {
      const noteId = await prepare();
      if (!noteId) return;
      const history = chat;
      setChat(() => [...history, { role: "user", content: question }]);
      setQ("");
      const r = await callAi<{ answer: string }>({ action: "ask", note_id: noteId, question, history });
      setChat((c) => [...c, { role: "assistant", content: r.answer }]);
    } catch (e) {
      toast.error("No answer", errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 10 }}>
      {chat.length === 0 ? <Notice icon="chatbubbles-outline">Ask a question from this note.</Notice> : null}
      {chat.map((m, i) => (
        <View
          key={i}
          style={{
            alignSelf: m.role === "user" ? "flex-end" : "flex-start",
            maxWidth: "88%",
            backgroundColor: m.role === "user" ? colors.accent : colors.surface,
            borderRadius: 16,
            padding: 12,
          }}
        >
          {m.role === "user" ? (
            <AppText size={14} style={{ color: colors.onAccent }}>
              {m.content}
            </AppText>
          ) : (
            <RichText text={m.content} selectable />
          )}
        </View>
      ))}
      {busy ? <AppText muted size={13}>Thinking…</AppText> : null}
      <Input value={q} onChangeText={setQ} placeholder="Ask a question" multiline />
      <Button title="Ask" compact onPress={ask} disabled={!q.trim() || busy} />
    </View>
  );
}

function labelOf(kind: string) {
  return TOOLS.find((t) => t.kind === kind)?.label ?? (kind === "quiz_draft" ? "Quiz draft" : kind);
}

function OutputView({ output, onBack, onDelete }: { output: Output; onBack: () => void; onDelete: () => void }) {
  const c = output.content;
  return (
    <PageShell title={labelOf(output.kind)} onBack={onBack}>
      {output.kind === "summary" ? <SummaryView c={c} /> : null}
      {output.kind === "flashcards" ? (
        <>
          <SavedDeck outputId={output.id} />
          <Flashcards cards={c.cards ?? []} />
        </>
      ) : null}
      {output.kind === "questions" ? <Questions questions={c.questions ?? []} /> : null}
      {output.kind === "revise" ? <Revise steps={c.steps ?? []} /> : null}
      <Button title="Delete this" variant="ghost" compact onPress={onDelete} />
    </PageShell>
  );
}

function SummaryView({ c }: { c: { title?: string; bullets?: string[]; key_terms?: { term: string; meaning: string }[] } }) {
  return (
    <View style={{ gap: 12 }}>
      {c.title ? (
        <AppText size={20} weight="700">
          {c.title}
        </AppText>
      ) : null}
      <Panel>
        {(c.bullets ?? []).map((b, i) => (
          <AppText key={i} size={14}>
            {"\u2022 "}
            {b}
          </AppText>
        ))}
      </Panel>
      {c.key_terms?.length ? (
        <>
          <AppText weight="700" size={17}>
            Key terms
          </AppText>
          <Group>
            {c.key_terms.map((t, i) => (
              <ListRow key={i} title={t.term} subtitle={t.meaning} numberOfLines={4} />
            ))}
          </Group>
        </>
      ) : null}
    </View>
  );
}

type DeckInfo = { deck_id: string; title: string; total: number };

/** AI flashcards are saved to a deck in Flashcards (server-side on generate). */
function SavedDeck({ outputId }: { outputId: string }) {
  const [deck, setDeck] = useState<DeckInfo | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    rpc<DeckInfo | null>("get_output_flashcard_deck", { p_output: outputId })
      .then((d) => {
        if (live) setDeck(d ?? null);
      })
      .catch(() => {
        if (live) setDeck(null);
      });
    return () => {
      live = false;
    };
  }, [outputId]);

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      setDeck(await rpc<DeckInfo>("save_output_flashcards", { p_output: outputId }));
      toast.success("Saved to your flashcards");
    } catch (e) {
      toast.error("Couldn't save the cards", errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (deck === undefined) return null;
  const openDeck = () => deck && router.push(`/study/flashcards?deck=${deck.deck_id}` as Href);
  return (
    <Group>
      {deck ? (
        <ListRow
          icon="checkmark-circle-outline"
          title="Saved to your flashcards"
          subtitle={`${deck.title} · ${deck.total} card${deck.total === 1 ? "" : "s"}`}
          onPress={openDeck}
          right={<Button title="Open deck" compact variant="secondary" onPress={openDeck} />}
        />
      ) : (
        <ListRow
          icon="albums-outline"
          title="Save to my flashcards"
          subtitle={busy ? "Saving…" : "Keep these cards in Flashcards to study later"}
          onPress={() => void save()}
          right={<Button title="Save" compact onPress={() => void save()} disabled={busy} />}
        />
      )}
    </Group>
  );
}

function Flashcards({ cards }: { cards: { front: string; back: string }[] }) {
  const colors = useTheme();
  const [i, setI] = useState(0);
  const [flip, setFlip] = useState(false);
  if (!cards.length) return <Notice>No cards.</Notice>;
  const card = cards[i];
  return (
    <View style={{ gap: 14 }}>
      <AppText muted size={13}>
        Card {i + 1} of {cards.length}
      </AppText>
      <Pressable
        onPress={() => setFlip((f) => !f)}
        style={{ minHeight: 220, borderRadius: 20, backgroundColor: flip ? colors.accent : colors.surface, padding: 24, alignItems: "center", justifyContent: "center" }}
      >
        <AppText size={flip ? 17 : 20} weight="700" style={{ textAlign: "center", color: flip ? colors.onAccent : colors.fg }}>
          {flip ? card.back : card.front}
        </AppText>
        <AppText size={12} style={{ marginTop: 16, color: flip ? colors.onAccent : colors.muted }}>
          Tap to {flip ? "see the question" : "see the answer"}
        </AppText>
      </Pressable>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button title="Back" variant="secondary" compact disabled={i === 0} onPress={() => { setI(i - 1); setFlip(false); }} style={{ flex: 1 }} />
        <Button title="Next" compact disabled={i >= cards.length - 1} onPress={() => { setI(i + 1); setFlip(false); }} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

type Q = { q: string; options: string[]; answer_index: number; explanation?: string };

function Questions({ questions }: { questions: Q[] }) {
  const [picked, setPicked] = useState<Record<number, number>>({});
  const done = Object.keys(picked).length;
  const right = questions.filter((q, i) => picked[i] === q.answer_index).length;
  return (
    <View style={{ gap: 12 }}>
      {done > 0 ? <Pill label={`${right} / ${done} right`} /> : null}
      {questions.map((q, i) => (
        <QuestionCard key={i} n={i + 1} q={q} picked={picked[i]} onPick={(k) => setPicked((p) => (p[i] === undefined ? { ...p, [i]: k } : p))} />
      ))}
    </View>
  );
}

function QuestionCard({ n, q, picked, onPick }: { n: number; q: Q; picked?: number; onPick: (k: number) => void }) {
  const colors = useTheme();
  const answered = picked !== undefined;
  return (
    <Panel>
      <AppText weight="700">
        {n}. {q.q}
      </AppText>
      {q.options.map((o, k) => {
        const good = answered && k === q.answer_index;
        const bad = answered && k === picked && k !== q.answer_index;
        return (
          <Pressable
            key={k}
            onPress={() => onPick(k)}
            style={{
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: good ? colors.success : bad ? colors.danger : colors.border,
              backgroundColor: colors.bg,
            }}
          >
            <AppText size={14}>
              {String.fromCharCode(65 + k)}. {o}
            </AppText>
          </Pressable>
        );
      })}
      {answered && q.explanation ? (
        <AppText muted size={13}>
          {q.explanation}
        </AppText>
      ) : null}
    </Panel>
  );
}

function Revise({ steps }: { steps: { heading: string; explain: string; check: Q }[] }) {
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number | undefined>();
  if (!steps.length) return <Notice>No steps.</Notice>;
  const s = steps[i];
  return (
    <View style={{ gap: 12 }}>
      <AppText muted size={13}>
        Step {i + 1} of {steps.length}
      </AppText>
      <AppText size={20} weight="700">
        {s.heading}
      </AppText>
      <AppText size={15}>{s.explain}</AppText>
      <QuestionCard n={i + 1} q={s.check} picked={picked} onPick={(k) => setPicked((p) => (p === undefined ? k : p))} />
      <Button
        title={i >= steps.length - 1 ? "Done" : "Next step"}
        disabled={picked === undefined}
        onPress={() => {
          if (i >= steps.length - 1) router.back();
          else {
            setI(i + 1);
            setPicked(undefined);
          }
        }}
      />
    </View>
  );
}
