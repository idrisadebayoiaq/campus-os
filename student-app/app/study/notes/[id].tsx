import { router, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Group, ListRow, Notice, PageShell, Panel, Pill, Segmented } from "@/src/components/page";
import { AppText, Button, Input } from "@/src/components/ui";
import { callAi, errorText, rpc } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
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
};

const TOOLS = [
  { kind: "summary", label: "Summary", hint: "Key points and terms", icon: "list-outline" },
  { kind: "flashcards", label: "Flashcards", hint: "Flip cards to memorise", icon: "albums-outline" },
  { kind: "questions", label: "Practice questions", hint: "Exam-style multiple choice", icon: "help-circle-outline" },
  { kind: "revise", label: "Revise with me", hint: "Short lesson with checks", icon: "school-outline" },
] as const;

export default function NoteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const [note, setNote] = useState<Note | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<"tools" | "ask">("tools");
  const [open, setOpen] = useState<Output | null>(null);
  const [q, setQ] = useState("");
  const [chat, setChat] = useState<{ role: "user" | "assistant"; content: string }[]>([]);

  const load = useCallback(async () => {
    if (!id) {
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
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function generate(kind: string) {
    setBusy(kind);
    try {
      const r = await callAi<{ output: Output }>({ action: "generate", note_id: id, kind });
      await load();
      if (r.output) setOpen(r.output);
    } catch (e) {
      toast.error("Couldn't do that", errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function ask() {
    const question = q.trim();
    if (!question) return;
    const history = chat;
    setChat([...history, { role: "user", content: question }]);
    setQ("");
    setBusy("ask");
    try {
      const r = await callAi<{ answer: string }>({ action: "ask", note_id: id, question, history });
      setChat((c) => [...c, { role: "assistant", content: r.answer }]);
    } catch (e) {
      toast.error("No answer", errorText(e));
    } finally {
      setBusy(null);
    }
  }

  function remove() {
    notify("Delete this note?", "Its flashcards and questions are deleted too.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await rpc("delete_study_note", { p_note: id }).catch(() => undefined);
          if (router.canGoBack()) router.back();
          else router.replace("/study/notes");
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
    <PageShell title={note?.title ?? "Note"} subtitle={note ? `${note.char_count.toLocaleString()} characters` : undefined} loading={loading} onRefresh={load}>
      {note && !note.extracted && note.source_kind !== "text" ? <Notice icon="time-outline">Text will be extracted on first use.</Notice> : null}
      <Segmented value={tab} onChange={setTab} options={[{ value: "tools", label: "Study tools" }, { value: "ask", label: "Ask about it" }]} />

      {tab === "tools" ? (
        <>
          {note?.feed_item_id ? (
            <Group>
              <ListRow
                icon="bulb-outline"
                title="Read full guide"
                subtitle="Saved from For your course"
                chevron
                onPress={() => router.push(`/study/feed/${note.feed_item_id}` as Href)}
              />
            </Group>
          ) : null}
          <Group>
            {TOOLS.map((t) => (
              <ListRow
                key={t.kind}
                icon={t.icon}
                title={t.label}
                subtitle={busy === t.kind ? "Working on it…" : t.hint}
                chevron
                onPress={() => (busy ? undefined : void generate(t.kind))}
              />
            ))}
          </Group>

          {note && note.outputs.length > 0 ? (
            <>
              <AppText weight="700" size={17}>
                Saved
              </AppText>
              <Group>
                {note.outputs
                  .filter((o) => o.kind !== "answer")
                  .map((o) => (
                    <ListRow key={o.id} title={labelOf(o.kind)} subtitle={new Date(o.created_at).toLocaleString()} chevron onPress={() => setOpen(o)} />
                  ))}
              </Group>
            </>
          ) : null}
          <Button title="Delete note" variant="ghost" compact onPress={remove} />
        </>
      ) : (
        <View style={{ gap: 10 }}>
          {chat.length === 0 ? <Notice icon="chatbubbles-outline">Ask a question from these notes.</Notice> : null}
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
              <AppText size={14} style={m.role === "user" ? { color: colors.onAccent } : undefined}>
                {m.content}
              </AppText>
            </View>
          ))}
          {busy === "ask" ? <AppText muted size={13}>Thinking…</AppText> : null}
          <Input value={q} onChangeText={setQ} placeholder="Ask a question" multiline />
          <Button title="Ask" compact onPress={ask} disabled={!q.trim() || busy === "ask"} />
        </View>
      )}
    </PageShell>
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
      {output.kind === "flashcards" ? <Flashcards cards={c.cards ?? []} /> : null}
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
