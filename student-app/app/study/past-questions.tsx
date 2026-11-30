import { Ionicons } from "@expo/vector-icons";
import { Redirect, router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { Empty, Pill } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { PremiumGate } from "@/src/components/premium-gate";
import {
  AddButton,
  AddForm,
  FormSheet,
  Row,
  StudyShell,
  SyncBanner,
  confirmDelete,
} from "@/src/components/study";
import { AppText, Button, SearchBar } from "@/src/components/ui";
import { errorText, rpc } from "@/src/lib/community";
import { EXAMS, EXAM_SUBJECTS, examLabel } from "@/src/lib/exams";
import { toast } from "@/src/lib/feedback";
import { CACHE_KEYS } from "@/src/lib/offline";
import { usePremium } from "@/src/lib/premium-state";
import { useStudentKind } from "@/src/lib/student-kind";
import type { LocalMeta } from "@/src/lib/study";
import { supabase } from "@/src/lib/supabase";
import { useStudyTable } from "@/src/lib/use-study-table";
import { useTheme } from "@/src/theme/ThemeProvider";

type PastQuestion = LocalMeta & {
  id: string;
  course_code: string;
  session_label?: string | null;
  title: string;
  content?: string | null;
};

type CuratedPaper = {
  id: string;
  exam_type: string;
  subject: string;
  session_label: string;
  title: string;
  content: string;
};

type ReaderPaper = {
  id: string;
  title: string;
  subject: string;
  session?: string | null;
  exam?: string | null;
  content: string;
  mine: boolean;
};

export default function PastQuestionsScreen() {
  const { isExamPrep, goals, loading: kindLoading } = useStudentKind();
  const premium = usePremium();
  const colors = useTheme();

  const mine = useStudyTable<PastQuestion>({
    table: "past_question_docs",
    cacheKey: CACHE_KEYS.pastQuestions,
    enabled: !kindLoading && isExamPrep && premium.active,
  });

  const [curated, setCurated] = useState<CuratedPaper[]>([]);
  const [curatedLoading, setCuratedLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [subject, setSubject] = useState("all");
  const [exam, setExam] = useState("all");
  const [adding, setAdding] = useState(false);
  const [reading, setReading] = useState<ReaderPaper | null>(null);
  const [sendingAi, setSendingAi] = useState(false);

  const loadCurated = useCallback(async () => {
    if (!isExamPrep || !premium.active) return;
    setCuratedLoading(true);
    const { data } = await supabase.rpc("list_prep_past_papers", {
      p_subject: null,
      p_exam: null,
    });
    setCurated((data as CuratedPaper[] | null) ?? []);
    setCuratedLoading(false);
  }, [isExamPrep, premium.active]);

  useEffect(() => {
    void loadCurated();
  }, [loadCurated]);

  const orderedSubjects = useMemo(() => {
    const picked = goals.subjects ?? [];
    return [...picked, ...EXAM_SUBJECTS.filter((s) => !picked.includes(s))];
  }, [goals.subjects]);

  const filteredCurated = useMemo(() => {
    const q = query.trim().toLowerCase();
    return curated.filter((p) => {
      if (subject !== "all" && p.subject.toLowerCase() !== subject.toLowerCase()) return false;
      if (exam !== "all" && p.exam_type.toLowerCase() !== exam.toLowerCase()) return false;
      if (q && !`${p.subject} ${p.title} ${p.session_label} ${p.content}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [curated, subject, exam, query]);

  const filteredMine = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mine.items.filter((p) => {
      if (subject !== "all" && p.course_code.toLowerCase() !== subject.toLowerCase()) return false;
      if (q && !`${p.course_code} ${p.title} ${p.session_label ?? ""} ${p.content ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [mine.items, subject, query]);

  // Past questions are only for exam candidates; students in school don't see them.
  if (!kindLoading && !isExamPrep) return <Redirect href="/(tabs)" />;

  if (isExamPrep && premium.loading) {
    return (
      <StudyShell title="Past questions" subtitle="One moment…">
        <View style={{ paddingVertical: 48, alignItems: "center" }}>
          <ActivityIndicator color={colors.fg} />
        </View>
      </StudyShell>
    );
  }

  if (isExamPrep && !premium.active) {
    return (
      <PremiumGate
        title="Past questions"
        subtitle="Practise the way the exam asks"
        feature="Past questions"
        price={premium.price}
        points={[
          "Practise with JAMB, WAEC and NECO past questions",
          "Save your own questions and notes, even offline",
          "Plus the AI tutor to explain every answer",
        ]}
      />
    );
  }

  async function sendToAiNotes(paper: ReaderPaper) {
    if ((paper.content ?? "").trim().length < 20) {
      toast.error("Not enough text", "Add at least 20 characters to use AI study notes.");
      return;
    }
    setSendingAi(true);
    try {
      const note = await rpc<{ id: string }>("add_study_note", {
        p_title: `${paper.subject} · ${paper.title}`.slice(0, 120),
        p_kind: "text",
        p_text: paper.content,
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
    <StudyShell
      title="Past questions"
      subtitle="JAMB, WAEC & NECO papers"
      refreshing={mine.refreshing || curatedLoading}
      onRefresh={() => {
        void mine.refresh();
        void loadCurated();
      }}
      right={<AddButton onPress={() => setAdding(true)} label="Add past question" />}
      banner={<SyncBanner offline={mine.offline} pending={mine.pendingCount} error={mine.error} />}
    >
      <SearchBar value={query} onChangeText={setQuery} placeholder="Search papers or topics…" />

      <View style={{ flexDirection: "row", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Select
            compact
            label="Subject"
            value={subject}
            options={[
              { value: "all", label: "All subjects" },
              ...orderedSubjects.map((s) => ({ value: s, label: goals.subjects.includes(s) ? `${s} ★` : s })),
            ]}
            onChange={setSubject}
            searchable
          />
        </View>
        <View style={{ flex: 1 }}>
          <Select
            compact
            label="Exam"
            value={exam}
            options={[
              { value: "all", label: "All exams" },
              ...EXAMS.map((e) => ({ value: e.key, label: e.label.split(" ")[0] })),
            ]}
            onChange={setExam}
          />
        </View>
      </View>

      {filteredMine.length > 0 ? (
        <View style={{ gap: 8 }}>
          <AppText muted size={12} weight="700" style={{ marginLeft: 4 }}>
            MY SAVED PAPERS
          </AppText>
          {filteredMine.map((p) => (
            <Row
              key={p.id}
              pending={p._pending}
              icon="document-text-outline"
              info={{
                title: `${p.course_code} · ${p.title}`,
                subtitle: p.content ? (p.content.length > 110 ? `${p.content.slice(0, 110)}…` : p.content) : undefined,
                meta: p.session_label ?? undefined,
                badge: "Read",
                onPress: () =>
                  setReading({
                    id: p.id,
                    title: p.title,
                    subject: p.course_code,
                    session: p.session_label,
                    content: p.content || "No text added yet.",
                    mine: true,
                  }),
              }}
              onDelete={() =>
                confirmDelete(p.title, async () => {
                  const res = await mine.remove(p.id);
                  if (res.error) toast.error("Could not delete", res.error);
                })
              }
            />
          ))}
        </View>
      ) : null}

      <View style={{ gap: 8 }}>
        <AppText muted size={12} weight="700" style={{ marginLeft: 4 }}>
          PAST QUESTION PACKS
        </AppText>
        {filteredCurated.length === 0 ? (
          <Empty
            icon="document-text-outline"
            title="No matching papers"
            body={query || subject !== "all" || exam !== "all" ? "Try clearing a filter." : "Add your own past questions anytime."}
          />
        ) : (
          filteredCurated.map((p) => (
            <Row
              key={p.id}
              icon="book-outline"
              info={{
                title: `${p.subject} · ${p.title}`,
                subtitle: p.content.length > 110 ? `${p.content.slice(0, 110)}…` : p.content,
                meta: `${examLabel(p.exam_type).split(" ")[0]} · ${p.session_label}`,
                badge: "Read",
                onPress: () =>
                  setReading({
                    id: p.id,
                    title: p.title,
                    subject: p.subject,
                    session: p.session_label,
                    exam: examLabel(p.exam_type).split(" ")[0],
                    content: p.content,
                    mine: false,
                  }),
              }}
            />
          ))
        )}
      </View>

      <FormSheet visible={adding} title="Add past question" onClose={() => setAdding(false)}>
        <AddForm
          bare
          fields={[
            {
              key: "course_code",
              label: "Subject",
              type: "select",
              required: true,
              options: orderedSubjects.map((s) => ({ label: s, value: s })),
            },
            { key: "title", label: "Title", placeholder: "JAMB 2024 paper", required: true },
            { key: "session_label", label: "Year / session", placeholder: "2024" },
            { key: "content", label: "Questions / notes", type: "multiline" },
          ]}
          submitLabel="Save"
          onSubmit={async (d) => {
            const res = await mine.add(d);
            if (res.error) return res.error;
            setAdding(false);
            toast.success(res.queued ? "Saved offline" : "Saved");
            return null;
          }}
        />
      </FormSheet>

      <FormSheet visible={!!reading} title={reading?.subject ?? "Past paper"} onClose={() => setReading(null)}>
        {reading ? (
          <View style={{ gap: 14 }}>
            <AppText size={18} weight="700">
              {reading.title}
            </AppText>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {reading.exam ? <Pill label={reading.exam} /> : null}
              {reading.session ? <Pill label={reading.session} /> : null}
            </View>
            <View style={{ backgroundColor: colors.surface, borderRadius: 14, padding: 14 }}>
              <AppText size={14} style={{ lineHeight: 22 }}>
                {reading.content}
              </AppText>
            </View>
            <Button
              title="Practice in AI study notes"
              loading={sendingAi}
              onPress={() => void sendToAiNotes(reading)}
            />
            <Button
              title="Practise with the AI tutor"
              variant="secondary"
              onPress={() => {
                const r = reading;
                setReading(null);
                router.push({
                  pathname: "/study/ai",
                  params: {
                    ask: `Past question practice: ${r.subject}${r.exam ? ` (${r.exam}${r.session ? ` ${r.session}` : ""})` : ""}. Ask me questions like "${r.title}" one at a time and mark my answers.`,
                  },
                } as never);
              }}
            />
            {reading.mine ? (
              <Pressable
                onPress={() => {
                  const id = reading.id;
                  const title = reading.title;
                  setReading(null);
                  confirmDelete(title, async () => {
                    await mine.remove(id);
                  });
                }}
                style={{ alignSelf: "center", paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Ionicons name="trash-outline" size={16} color={colors.danger} />
                <AppText size={13} weight="600" style={{ color: colors.danger }}>
                  Delete saved paper
                </AppText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </FormSheet>
    </StudyShell>
  );
}
