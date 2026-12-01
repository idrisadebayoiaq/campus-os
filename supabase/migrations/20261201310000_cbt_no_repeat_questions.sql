-- CBT practice without repeats: each student's seen questions are remembered per question, a new
-- test picks questions they have not seen, and the history for a pool (subject + exam) is cleared
-- only once that pool runs out. Options come back shuffled with correct_index remapped.
-- The bank itself is seeded by the 2026120132xxxx..2026120134xxxx migrations; the study-feed
-- function can add AI-written questions (source 'ai') when a subject's bank is small.

alter table public.prep_cbt_questions
  add column if not exists source text not null default 'curated',
  add column if not exists difficulty text;

alter table public.prep_cbt_questions drop constraint if exists prep_cbt_questions_source_check;
alter table public.prep_cbt_questions add constraint prep_cbt_questions_source_check
  check (source in ('curated', 'ai'));
alter table public.prep_cbt_questions drop constraint if exists prep_cbt_questions_difficulty_check;
alter table public.prep_cbt_questions add constraint prep_cbt_questions_difficulty_check
  check (difficulty is null or difficulty in ('easy', 'medium', 'hard'));
alter table public.prep_cbt_questions drop constraint if exists prep_cbt_questions_options_check;
alter table public.prep_cbt_questions add constraint prep_cbt_questions_options_check
  check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 4
         and correct_index < jsonb_array_length(options));

create table if not exists public.prep_cbt_seen (
  user_id uuid not null references auth.users (id) on delete cascade,
  question_id uuid not null references public.prep_cbt_questions (id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (user_id, question_id)
);
create index if not exists prep_cbt_seen_question_idx on public.prep_cbt_seen (question_id);

alter table public.prep_cbt_seen enable row level security;
drop policy if exists prep_cbt_seen_read on public.prep_cbt_seen;
create policy prep_cbt_seen_read on public.prep_cbt_seen
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.prep_cbt_seen from public, anon, authenticated;
grant select on public.prep_cbt_seen to authenticated;

-- p_subject null/'all': mixed test from the student's chosen exam subjects (all subjects if none
-- are chosen or none of them has questions). p_exam: jamb, waec, neco... ('general' rows always fit).
-- unseen_left: questions in this pool the student has not seen yet, after this pick.
create or replace function public.cbt_next_questions(
  p_subject text default null,
  p_exam text default null,
  p_count integer default 10
)
returns table (
  id uuid, exam_type text, subject text, year integer, topic text, prompt text,
  options jsonb, correct_index integer, explanation text, unseen_left integer
)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  v_subj text := nullif(btrim(coalesce(p_subject, '')), '');
  v_exam text := nullif(lower(btrim(coalesce(p_exam, ''))), '');
  v_n integer := least(greatest(coalesce(p_count, 10), 1), 60);
  v_mine text[];
  v_pool uuid[];
  v_pick uuid[];
  v_more uuid[];
  v_left integer;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if lower(v_subj) = 'all' then v_subj := null; end if;
  if v_exam = 'all' then v_exam := null; end if;

  if v_subj is null then
    select array_agg(distinct lower(btrim(s))) into v_mine
      from public.student_profiles sp, unnest(sp.exam_subjects) s
     where sp.user_id = me and btrim(s) <> '';
  end if;

  select array_agg(q.id) into v_pool
    from public.prep_cbt_questions q
   where q.is_active
     and (v_subj is null or lower(q.subject) = lower(v_subj))
     and (v_subj is not null or v_mine is null or lower(q.subject) = any (v_mine))
     and (v_exam is null or lower(q.exam_type) = v_exam or q.exam_type = 'general');

  if v_pool is null and v_mine is not null then
    select array_agg(q.id) into v_pool
      from public.prep_cbt_questions q
     where q.is_active
       and (v_exam is null or lower(q.exam_type) = v_exam or q.exam_type = 'general');
  end if;
  if v_pool is null then return; end if;

  select array_agg(t.qid) into v_pick
    from (select x as qid
            from unnest(v_pool) x
           where not exists (select 1 from public.prep_cbt_seen s where s.user_id = me and s.question_id = x)
           order by random()
           limit v_n) t;
  v_pick := coalesce(v_pick, '{}'::uuid[]);

  if cardinality(v_pick) < v_n then
    -- Pool used up: start this pool over, keeping today's picks out of the refill.
    delete from public.prep_cbt_seen s
     where s.user_id = me and s.question_id = any (v_pool) and not (s.question_id = any (v_pick));
    select array_agg(t.qid) into v_more
      from (select x as qid from unnest(v_pool) x
             where not (x = any (v_pick))
             order by random()
             limit v_n - cardinality(v_pick)) t;
    v_pick := v_pick || coalesce(v_more, '{}'::uuid[]);
  end if;

  insert into public.prep_cbt_seen (user_id, question_id)
  select me, x from unnest(v_pick) x
  on conflict (user_id, question_id) do update set seen_at = now();

  select count(*) into v_left
    from unnest(v_pool) x
   where not exists (select 1 from public.prep_cbt_seen s where s.user_id = me and s.question_id = x);

  return query
  select q.id, q.exam_type, q.subject, q.year, q.topic, q.prompt,
         sh.opts, sh.new_idx, q.explanation, v_left
    from unnest(v_pick) with ordinality p(qid, ord)
    join public.prep_cbt_questions q on q.id = p.qid
    cross join lateral (
      select jsonb_agg(o.val order by o.pos) as opts,
             (min(o.pos) filter (where o.i = q.correct_index + 1))::integer - 1 as new_idx
        from (select e.val, e.i, row_number() over (order by random()) as pos
                from jsonb_array_elements(q.options) with ordinality e(val, i)) o
    ) sh
   order by p.ord;
end;
$$;

revoke all on function public.cbt_next_questions(text, text, integer) from public, anon;
grant execute on function public.cbt_next_questions(text, text, integer) to authenticated;

-- How many questions each subject has, for the setup sheet.
create or replace function public.cbt_bank_counts(p_exam text default null)
returns table (subject text, total integer)
language sql
stable
security definer
set search_path = public
as $$
  select q.subject, count(*)::integer
    from public.prep_cbt_questions q
   where q.is_active
     and (nullif(lower(btrim(coalesce(p_exam, ''))), '') is null or lower(p_exam) = 'all'
          or lower(q.exam_type) = lower(btrim(p_exam)) or q.exam_type = 'general')
   group by q.subject;
$$;

revoke all on function public.cbt_bank_counts(text) from public, anon;
grant execute on function public.cbt_bank_counts(text) to authenticated;
