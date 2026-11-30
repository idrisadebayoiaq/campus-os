import { schoolOnly } from "@/src/components/school-only";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { Notice, PageShell, Panel, Pill } from "@/src/components/page";
import { AppText, Button, Field, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { pickDocuments, pickFromCamera, pickFromLibrary, type PickedFile } from "@/src/lib/chat-media";
import { errorText, formatWhen, rpc, signedFileUrl } from "@/src/lib/community";
import { actionSheet, toast } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { uploadLocalFile } from "@/src/lib/upload";
import { celebrateWin } from "@/src/lib/win";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Submission = {
  id: string;
  body: string | null;
  file_path: string | null;
  file_name: string | null;
  file_url: string | null;
  submitted_at: string;
  score: number | null;
  feedback: string | null;
  graded_at: string | null;
  graded_by: string | null;
};

type AssignmentDetail = {
  id: string;
  class_id: string;
  course_code: string;
  course_title: string;
  lecturer: string;
  title: string;
  description: string | null;
  due_at: string | null;
  max_score: number | null;
  created_at: string;
  can_submit: boolean;
  submission: Submission | null;
};

function safeExt(name: string, mime: string) {
  const fromName = name.includes(".") ? name.split(".").pop() : "";
  if (fromName && fromName.length <= 6) return fromName.toLowerCase();
  const fromMime = mime.split("/")[1];
  return (fromMime || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 6).toLowerCase() || "bin";
}

function randomId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default schoolOnly(ClassAssignmentScreen, { redirect: "/(tabs)/study" });

function ClassAssignmentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const assignmentId = String(id || "");
  const { user } = useAuth();
  const colors = useTheme();
  const [detail, setDetail] = useState<AssignmentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [picked, setPicked] = useState<PickedFile | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!assignmentId) {
      setError("Assignment not found.");
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setError(null);
    try {
      const data = await rpc<AssignmentDetail>("class_assignment_detail", { p_assignment_id: assignmentId });
      setDetail(data);
      setBody(data.submission?.body ?? "");
    } catch (e) {
      setError(errorText(e, "Couldn't load assignment."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [assignmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  function chooseFile() {
    actionSheet("Attach file", [
      {
        text: "Choose file or PDF",
        onPress: () => {
          void pickDocuments()
            .then((files) => files[0] && setPicked(files[0]))
            .catch((e) => toast.error("Couldn't pick file", errorText(e)));
        },
      },
      {
        text: "Choose photo",
        onPress: () => {
          void pickFromLibrary()
            .then((files) => files[0] && setPicked(files[0]))
            .catch((e) => toast.error("Couldn't pick photo", errorText(e)));
        },
      },
      {
        text: "Take photo",
        onPress: () => {
          void pickFromCamera()
            .then((files) => files[0] && setPicked(files[0]))
            .catch((e) => toast.error("Couldn't take photo", errorText(e)));
        },
      },
    ]);
  }

  async function openSubmissionFile() {
    const sub = detail?.submission;
    if (!sub) return;
    if (sub.file_path) {
      const url = await signedFileUrl("class-files", sub.file_path);
      if (url) await Linking.openURL(url);
      else toast.error("Couldn't open file");
    } else if (sub.file_url) {
      await Linking.openURL(sub.file_url);
    }
  }

  async function submit() {
    if (!detail || !user) return;
    if (!body.trim() && !picked && !detail.submission?.file_path && !detail.submission?.file_url) {
      toast.error("Nothing to submit", "Write an answer or attach a file.");
      return;
    }
    setSubmitting(true);
    try {
      let filePath = detail.submission?.file_path ?? null;
      let fileName = detail.submission?.file_name ?? null;

      if (picked) {
        const ext = safeExt(picked.name, picked.mime);
        const path = `${detail.class_id}/submissions/${detail.id}/${user.id}/${randomId()}.${ext}`;
        await uploadLocalFile("class-files", path, picked.uri, picked.mime);
        filePath = path;
        fileName = picked.name;
      }

      await rpc("submit_class_assignment", {
        p_assignment_id: detail.id,
        p_body: body.trim() || null,
        p_file_path: filePath,
        p_file_name: fileName,
        p_file_url: detail.submission?.file_url ?? null,
      });

      setPicked(null);
      toast.success(detail.submission ? "Submission updated" : "Assignment submitted");
      if (!detail.submission) celebrateWin("assignment", { title: "Assignment submitted" });
      await load();
    } catch (e) {
      toast.error("Couldn't submit", errorText(e));
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <PageShell title="Assignment" loading>{null}</PageShell>;
  if (error || !detail) {
    return (
      <PageShell title="Assignment">
        <Notice tone="danger">{error ?? "Assignment not found."}</Notice>
      </PageShell>
    );
  }

  const sub = detail.submission;
  const graded = Boolean(sub?.graded_at);
  const pastDue = detail.due_at ? new Date(detail.due_at).getTime() < Date.now() : false;

  return (
    <PageShell
      title={detail.title}
      subtitle={`${detail.course_code} · ${detail.lecturer}`}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
    >
      <View style={[styles.hero, { backgroundColor: colors.heroBg }]}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Pill
            label={detail.due_at ? `Due ${formatWhen(detail.due_at)}` : "No due date"}
            tone={pastDue && !sub ? "warn" : "neutral"}
          />
          {detail.max_score != null ? <Pill label={`${detail.max_score} marks`} /> : null}
          {graded ? (
            <Pill label={`Graded · ${sub?.score ?? 0}/${detail.max_score ?? 100}`} tone="success" />
          ) : sub ? (
            <Pill label="Submitted" tone="success" />
          ) : null}
        </View>
        {detail.description ? (
          <AppText size={15} style={{ color: colors.heroFg, marginTop: 6 }}>
            {detail.description}
          </AppText>
        ) : null}
        <Pressable
          onPress={() => router.push({ pathname: "/study/class/[id]", params: { id: detail.class_id } })}
          style={{ marginTop: 4 }}
        >
          <AppText size={13} weight="600" style={{ color: colors.heroMuted }}>
            {detail.course_code} · {detail.course_title} →
          </AppText>
        </Pressable>
      </View>

      {graded && sub ? (
        <Panel>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <AppText weight="700" size={16}>
              Grade
            </AppText>
            <AppText size={22} weight="700" style={{ color: colors.success }}>
              {sub.score}
              {detail.max_score != null ? ` / ${detail.max_score}` : ""}
            </AppText>
          </View>
          {sub.feedback ? <AppText size={14}>{sub.feedback}</AppText> : null}
          <AppText muted size={12}>
            {sub.graded_by ? `Graded by ${sub.graded_by} · ` : ""}
            {sub.graded_at ? formatWhen(sub.graded_at) : ""}
          </AppText>
        </Panel>
      ) : null}

      {sub ? (
        <Panel>
          <AppText weight="700">Your submission</AppText>
          <AppText muted size={12}>
            Submitted {formatWhen(sub.submitted_at)}
          </AppText>
          {sub.body ? <AppText size={14}>{sub.body}</AppText> : null}
          {sub.file_path || sub.file_url ? (
            <Button
              title={sub.file_name ? `Open ${sub.file_name}` : "Open attached file"}
              variant="secondary"
              compact
              onPress={() => void openSubmissionFile()}
            />
          ) : null}
        </Panel>
      ) : null}

      {detail.can_submit && !graded ? (
        <Panel>
          <AppText weight="700">{sub ? "Update submission" : "Submit work"}</AppText>
          <Field label="Answer">
            <Input
              value={body}
              onChangeText={setBody}
              placeholder="Write your answer"
              multiline
              style={{ minHeight: 120, paddingTop: 12, textAlignVertical: "top" }}
            />
          </Field>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Button
              title={picked ? picked.name : sub?.file_name ? `Replace: ${sub.file_name}` : "Attach file or photo"}
              variant="secondary"
              compact
              onPress={chooseFile}
              style={{ flex: 1 }}
            />
            {picked ? (
              <Pressable onPress={() => setPicked(null)} hitSlop={8}>
                <Ionicons name="close-circle" size={22} color={colors.muted} />
              </Pressable>
            ) : null}
          </View>
          <Button
            title={sub ? "Update submission" : "Submit assignment"}
            loading={submitting}
            onPress={() => void submit()}
          />
        </Panel>
      ) : !detail.can_submit ? (
        <Notice>Only enrolled students can submit.</Notice>
      ) : null}
    </PageShell>
  );
}

const styles = {
  hero: { borderRadius: radii.xl, padding: 20, gap: 8 },
} as const;
