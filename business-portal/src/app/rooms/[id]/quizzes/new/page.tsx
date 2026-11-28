import { notFound, redirect } from "next/navigation";
import { QuizBuilder } from "@/components/quiz-builder";
import { Container, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "New quiz" };
export const instant = false;

export default async function NewQuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/rooms/${id}/quizzes/new`);
  const { data: ok } = await supabase.rpc("can_manage_room", { p_room: id });
  if (!ok) notFound();

  return (
    <Container>
      <div className="mx-auto max-w-2xl space-y-8 py-8 sm:py-12">
        <PageHeader title="New quiz" description="Write questions yourself or let AI draft them from your notes." />
        <QuizBuilder roomId={id} />
      </div>
    </Container>
  );
}
