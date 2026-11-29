import { notFound, redirect } from "next/navigation";
import { QuizBuilder } from "@/components/quiz-builder";
import { Container, PageHeader } from "@/components/ui";
import type { DraftQuestion } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Edit quiz" };
export const instant = false;

export default async function EditQuizPage({ params }: { params: Promise<{ id: string; quiz: string }> }) {
  const { id, quiz } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/rooms/${id}/quizzes/${quiz}`);

  const { data: canManage } = await supabase.rpc("can_manage_room", { p_room: id });
  if (!canManage) notFound();

  const { data: q } = await supabase.from("room_quizzes").select("*").eq("id", quiz).eq("room_id", id).maybeSingle();
  if (!q) notFound();
  const { data: questions } = await supabase
    .from("room_quiz_questions")
    .select("kind, body, options, answer, points, explanation")
    .eq("quiz_id", quiz)
    .order("position");
  const { count } = await supabase.from("room_quiz_attempts").select("id", { count: "exact", head: true }).eq("quiz_id", quiz);

  return (
    <Container>
      <div className="mx-auto max-w-2xl space-y-8 py-8 sm:py-12">
        <PageHeader title="Edit quiz" description={q.title} />
        {q.status === "live" || q.status === "closed" || (count ?? 0) > 0 ? (
          <p className="rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-muted">
            This quiz already has attempts, so its questions are locked. Make a new quiz to change them.
          </p>
        ) : (
          <QuizBuilder roomId={id} quizId={quiz} initial={q} initialQuestions={(questions ?? []) as unknown as DraftQuestion[]} />
        )}
      </div>
    </Container>
  );
}
