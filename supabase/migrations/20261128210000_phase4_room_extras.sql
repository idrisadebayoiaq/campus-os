-- Phase 4: room extras. Quizzes, debates, groups, reviews, tutor levels, insights, monthly statements.
-- Everything here is run by the room owner (tutor) unless said otherwise.

alter table public.rooms add column if not exists members_can_group boolean not null default false;
alter table public.business_profiles add column if not exists tutor_level text not null default 'new'
  check (tutor_level in ('new', 'verified', 'trusted', 'top'));

-- ---------------------------------------------------------------------------
-- Reviews (only members who attended at least one class)
-- ---------------------------------------------------------------------------
create table if not exists public.room_reviews (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 1000),
  tutor_reply text check (tutor_reply is null or char_length(tutor_reply) <= 1000),
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Quizzes
-- ---------------------------------------------------------------------------
create table if not exists public.room_quizzes (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 120),
  instructions text not null default '',
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'live', 'closed')),
  open_at timestamptz,
  close_at timestamptz,
  duration_min integer not null default 20 check (duration_min between 1 and 240),
  attempts_allowed integer not null default 1 check (attempts_allowed between 1 and 5),
  show_answers text not null default 'after_close' check (show_answers in ('immediately', 'after_close', 'never')),
  pass_mark numeric not null default 50 check (pass_mark between 0 and 100),
  shuffle boolean not null default true,
  block_screenshots boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists room_quizzes_room_idx on public.room_quizzes (room_id, status);

create table if not exists public.room_quiz_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.room_quizzes(id) on delete cascade,
  position integer not null default 0,
  kind text not null default 'mcq' check (kind in ('mcq', 'multi', 'truefalse', 'short')),
  body text not null,
  options jsonb not null default '[]'::jsonb,
  answer jsonb not null default '[]'::jsonb,
  points numeric not null default 1 check (points > 0),
  explanation text not null default ''
);
create index if not exists room_quiz_questions_idx on public.room_quiz_questions (quiz_id, position);

create table if not exists public.room_quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.room_quizzes(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted')),
  started_at timestamptz not null default now(),
  deadline_at timestamptz not null,
  submitted_at timestamptz,
  answers jsonb not null default '{}'::jsonb,
  score numeric,
  max_score numeric,
  flags integer not null default 0
);
create index if not exists room_quiz_attempts_quiz_idx on public.room_quiz_attempts (quiz_id, user_id);
create unique index if not exists room_quiz_attempts_one_open on public.room_quiz_attempts (quiz_id, user_id) where status = 'in_progress';

-- ---------------------------------------------------------------------------
-- Debates
-- ---------------------------------------------------------------------------
create table if not exists public.room_debates (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  title text not null,
  motion text not null,
  turn_seconds integer not null default 120 check (turn_seconds between 30 and 600),
  rounds integer not null default 2 check (rounds between 1 and 5),
  status text not null default 'draft' check (status in ('draft', 'live', 'voting', 'closed')),
  current_turn_id uuid,
  started_at timestamptz,
  voting_ends_at timestamptz,
  votes_for integer not null default 0,
  votes_against integer not null default 0,
  winner text check (winner in ('for', 'against', 'tie')),
  summary text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.room_debate_speakers (
  debate_id uuid not null references public.room_debates(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  side text not null check (side in ('for', 'against')),
  position integer not null default 0,
  primary key (debate_id, user_id)
);

create table if not exists public.room_debate_turns (
  id uuid primary key default gen_random_uuid(),
  debate_id uuid not null references public.room_debates(id) on delete cascade,
  seq integer not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  side text not null check (side in ('for', 'against')),
  seconds integer not null,
  status text not null default 'pending' check (status in ('pending', 'live', 'done', 'skipped')),
  started_at timestamptz,
  ended_at timestamptz,
  unique (debate_id, seq)
);

create table if not exists public.room_debate_votes (
  debate_id uuid not null references public.room_debates(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  side text not null check (side in ('for', 'against')),
  created_at timestamptz not null default now(),
  primary key (debate_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Groups inside rooms (each group has its own chat)
-- ---------------------------------------------------------------------------
create table if not exists public.room_groups (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  description text not null default '',
  max_members integer not null default 12 check (max_members between 2 and 100),
  conversation_id uuid references public.conversations(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.room_group_members (
  group_id uuid not null references public.room_groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Monthly statements
-- ---------------------------------------------------------------------------
create table if not exists public.tutor_statements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.business_profiles(id) on delete cascade,
  month date not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  unique (business_id, month)
);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.room_reviews enable row level security;
alter table public.room_quizzes enable row level security;
alter table public.room_quiz_questions enable row level security;
alter table public.room_quiz_attempts enable row level security;
alter table public.room_debates enable row level security;
alter table public.room_debate_speakers enable row level security;
alter table public.room_debate_turns enable row level security;
alter table public.room_debate_votes enable row level security;
alter table public.room_groups enable row level security;
alter table public.room_group_members enable row level security;
alter table public.tutor_statements enable row level security;

revoke all on public.room_reviews, public.room_quizzes, public.room_quiz_questions, public.room_quiz_attempts, public.room_debates,
  public.room_debate_speakers, public.room_debate_turns, public.room_debate_votes, public.room_groups, public.room_group_members,
  public.tutor_statements from anon, authenticated;
grant select on public.room_reviews, public.room_quizzes, public.room_quiz_attempts, public.room_debates, public.room_debate_speakers,
  public.room_debate_turns, public.room_groups, public.room_group_members, public.tutor_statements to authenticated;
-- Questions hold the answers: only the tutor reads this table; students get questions through quiz_start().
grant select on public.room_quiz_questions to authenticated;
grant all on public.room_reviews, public.room_quizzes, public.room_quiz_questions, public.room_quiz_attempts, public.room_debates,
  public.room_debate_speakers, public.room_debate_turns, public.room_debate_votes, public.room_groups, public.room_group_members,
  public.tutor_statements to service_role;

create policy room_reviews_read on public.room_reviews for select to authenticated
  using (exists (select 1 from public.rooms r where r.id = room_id and r.status in ('published', 'paused')) or public.can_manage_room(room_id));
create policy room_quizzes_read on public.room_quizzes for select to authenticated
  using (public.can_manage_room(room_id) or (status <> 'draft' and public.is_room_member(room_id)));
create policy room_quiz_questions_read on public.room_quiz_questions for select to authenticated
  using (exists (select 1 from public.room_quizzes q where q.id = quiz_id and public.can_manage_room(q.room_id)));
create policy room_quiz_attempts_read on public.room_quiz_attempts for select to authenticated
  using (user_id = auth.uid() or public.can_manage_room(room_id));
create policy room_debates_read on public.room_debates for select to authenticated
  using (public.can_manage_room(room_id) or (status <> 'draft' and public.is_room_member(room_id)));
create policy room_debate_speakers_read on public.room_debate_speakers for select to authenticated
  using (exists (select 1 from public.room_debates d where d.id = debate_id and (public.can_manage_room(d.room_id) or (d.status <> 'draft' and public.is_room_member(d.room_id)))));
create policy room_debate_turns_read on public.room_debate_turns for select to authenticated
  using (exists (select 1 from public.room_debates d where d.id = debate_id and (public.can_manage_room(d.room_id) or (d.status <> 'draft' and public.is_room_member(d.room_id)))));
create policy room_groups_read on public.room_groups for select to authenticated
  using (public.is_room_member(room_id) or public.can_manage_room(room_id));
create policy room_group_members_read on public.room_group_members for select to authenticated
  using (exists (select 1 from public.room_groups g where g.id = group_id and (public.is_room_member(g.room_id) or public.can_manage_room(g.room_id))));
create policy tutor_statements_read on public.tutor_statements for select to authenticated
  using (public.can_manage_business(business_id) or public.is_staff());

do $$
begin
  begin alter publication supabase_realtime add table public.room_debates; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.room_debate_turns; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.room_quizzes; exception when duplicate_object then null; end;
end $$;

-- ---------------------------------------------------------------------------
-- Reviews
-- ---------------------------------------------------------------------------
create or replace function public.rooms_refresh_rating()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_room uuid := case when tg_op = 'DELETE' then old.room_id else new.room_id end;
begin
  update public.rooms r set
    rating_avg = coalesce((select round(avg(rating)::numeric, 2) from public.room_reviews where room_id = v_room), 0),
    rating_count = (select count(*) from public.room_reviews where room_id = v_room)
  where r.id = v_room;
  return null;
end;
$$;
drop trigger if exists rooms_refresh_rating on public.room_reviews;
create trigger rooms_refresh_rating after insert or update of rating or delete on public.room_reviews
  for each row execute function public.rooms_refresh_rating();

create or replace function public.review_room(p_room uuid, p_rating integer, p_comment text default '')
returns public.room_reviews
language plpgsql security definer
set search_path = public
as $$
declare
  rv public.room_reviews;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.room_session_attendance a where a.room_id = p_room and a.user_id = auth.uid()) then
    raise exception 'Attend at least one class before reviewing';
  end if;
  if p_rating not between 1 and 5 then raise exception 'Choose 1 to 5 stars'; end if;
  insert into public.room_reviews (room_id, user_id, rating, comment)
  values (p_room, auth.uid(), p_rating, left(coalesce(trim(p_comment), ''), 1000))
  on conflict (room_id, user_id) do update set rating = excluded.rating, comment = excluded.comment, updated_at = now()
  returning * into rv;
  perform public.notify_business_team((select business_id from public.rooms where id = p_room), 'New review', p_rating || ' stars for ' || (select title from public.rooms where id = p_room), '/rooms/' || p_room);
  return rv;
end;
$$;

create or replace function public.reply_room_review(p_room uuid, p_user uuid, p_reply text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.rooms r where r.id = p_room and (public.can_manage_business(r.business_id) or public.is_staff())) then
    raise exception 'Only the tutor can reply';
  end if;
  update public.room_reviews set tutor_reply = left(trim(p_reply), 1000), replied_at = now() where room_id = p_room and user_id = p_user;
end;
$$;

create or replace function public.room_review_list(p_room uuid, p_limit integer default 30, p_offset integer default 0)
returns table (user_id uuid, name text, rating smallint, comment text, tutor_reply text, created_at timestamptz)
language sql stable security definer
set search_path = public
as $$
  select v.user_id,
         case when sp.kind = 'exam_prep' then coalesce(nullif(trim(p.first_name), ''), 'Student') else coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), 'Student') end,
         v.rating, v.comment, v.tutor_reply, v.created_at
    from public.room_reviews v
    left join public.profiles p on p.id = v.user_id
    left join public.student_profiles sp on sp.user_id = v.user_id
   where v.room_id = p_room
   order by v.created_at desc
   limit least(coalesce(p_limit, 30), 100) offset greatest(coalesce(p_offset, 0), 0);
$$;

-- Tutor levels: staff can mark a tutor verified; the rest follows from reviews and members.
create or replace function public.refresh_tutor_levels()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  n integer := 0;
begin
  with stats as (
    select b.id,
           coalesce(sum(r.rating_count), 0) as reviews,
           case when coalesce(sum(r.rating_count), 0) > 0 then sum(r.rating_avg * r.rating_count) / sum(r.rating_count) else 0 end as avg,
           coalesce(sum(r.member_count), 0) as members,
           (b.verification_level is not null and b.verification_level <> 'none') as verified
      from public.business_profiles b
      left join public.rooms r on r.business_id = b.id
     where b.business_type::text = 'tutor'
     group by b.id, b.verification_level
  ), lv as (
    select id, case
      when reviews >= 20 and avg >= 4.5 and members >= 50 then 'top'
      when reviews >= 5 and avg >= 4.0 then 'trusted'
      when verified then 'verified'
      else 'new' end as level
    from stats
  )
  update public.business_profiles b set tutor_level = lv.level from lv where lv.id = b.id and b.tutor_level is distinct from lv.level;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Quiz functions
-- ---------------------------------------------------------------------------
create or replace function public.save_quiz(p_room uuid, p_quiz uuid, p jsonb)
returns public.room_quizzes
language plpgsql security definer
set search_path = public
as $$
declare
  q public.room_quizzes;
  item jsonb;
  pos integer := 0;
  v_kind text;
begin
  if not public.can_manage_room(p_room) then raise exception 'Only the tutor can set quizzes'; end if;
  if char_length(trim(coalesce(p ->> 'title', ''))) < 3 then raise exception 'Give the quiz a title'; end if;
  if jsonb_array_length(coalesce(p -> 'questions', '[]'::jsonb)) < 1 then raise exception 'Add at least one question'; end if;
  if jsonb_array_length(p -> 'questions') > 100 then raise exception 'A quiz can have up to 100 questions'; end if;
  if p_quiz is null then
    insert into public.room_quizzes (room_id, title, instructions, duration_min, open_at, close_at, attempts_allowed, show_answers, pass_mark, shuffle, block_screenshots, created_by)
    values (p_room, trim(p ->> 'title'), coalesce(p ->> 'instructions', ''), coalesce(nullif(p ->> 'duration_min', '')::int, 20),
      nullif(p ->> 'open_at', '')::timestamptz, nullif(p ->> 'close_at', '')::timestamptz, coalesce(nullif(p ->> 'attempts_allowed', '')::int, 1),
      coalesce(p ->> 'show_answers', 'after_close'), coalesce(nullif(p ->> 'pass_mark', '')::numeric, 50),
      coalesce((p ->> 'shuffle')::boolean, true), coalesce((p ->> 'block_screenshots')::boolean, true), auth.uid())
    returning * into q;
  else
    select * into q from public.room_quizzes where id = p_quiz and room_id = p_room for update;
    if not found then raise exception 'Quiz not found'; end if;
    if q.status in ('live', 'closed') or exists (select 1 from public.room_quiz_attempts a where a.quiz_id = p_quiz) then
      raise exception 'This quiz already has attempts. Make a copy to change the questions.';
    end if;
    update public.room_quizzes set title = trim(p ->> 'title'), instructions = coalesce(p ->> 'instructions', instructions),
      duration_min = coalesce(nullif(p ->> 'duration_min', '')::int, duration_min),
      open_at = case when p ? 'open_at' then nullif(p ->> 'open_at', '')::timestamptz else open_at end,
      close_at = case when p ? 'close_at' then nullif(p ->> 'close_at', '')::timestamptz else close_at end,
      attempts_allowed = coalesce(nullif(p ->> 'attempts_allowed', '')::int, attempts_allowed),
      show_answers = coalesce(p ->> 'show_answers', show_answers), pass_mark = coalesce(nullif(p ->> 'pass_mark', '')::numeric, pass_mark),
      shuffle = coalesce((p ->> 'shuffle')::boolean, shuffle), block_screenshots = coalesce((p ->> 'block_screenshots')::boolean, block_screenshots),
      updated_at = now()
    where id = p_quiz returning * into q;
    delete from public.room_quiz_questions where quiz_id = q.id;
  end if;
  for item in select value from jsonb_array_elements(p -> 'questions') loop
    v_kind := coalesce(item ->> 'kind', 'mcq');
    if char_length(trim(coalesce(item ->> 'body', ''))) < 2 then raise exception 'Question % has no text', pos + 1; end if;
    if jsonb_array_length(coalesce(item -> 'answer', '[]'::jsonb)) < 1 then raise exception 'Question % needs a correct answer', pos + 1; end if;
    if v_kind in ('mcq', 'multi') and jsonb_array_length(coalesce(item -> 'options', '[]'::jsonb)) < 2 then raise exception 'Question % needs at least two options', pos + 1; end if;
    insert into public.room_quiz_questions (quiz_id, position, kind, body, options, answer, points, explanation)
    values (q.id, pos, v_kind, trim(item ->> 'body'),
      case when v_kind = 'truefalse' then '[{"id":"true","text":"True"},{"id":"false","text":"False"}]'::jsonb else coalesce(item -> 'options', '[]'::jsonb) end,
      item -> 'answer', coalesce(nullif(item ->> 'points', '')::numeric, 1), coalesce(item ->> 'explanation', ''));
    pos := pos + 1;
  end loop;
  return q;
end;
$$;

create or replace function public.set_quiz_status(p_quiz uuid, p_status text)
returns public.room_quizzes
language plpgsql security definer
set search_path = public
as $$
declare
  q public.room_quizzes;
  r public.rooms;
begin
  select * into q from public.room_quizzes where id = p_quiz for update;
  if not found or not public.can_manage_room(q.room_id) then raise exception 'Not allowed'; end if;
  if p_status not in ('draft', 'scheduled', 'live', 'closed') then raise exception 'Invalid status'; end if;
  if p_status = 'scheduled' and (q.open_at is null or q.open_at <= now()) then raise exception 'Pick a start time in the future'; end if;
  if p_status = 'draft' and exists (select 1 from public.room_quiz_attempts a where a.quiz_id = p_quiz) then raise exception 'This quiz has attempts'; end if;
  update public.room_quizzes set status = p_status, updated_at = now(),
    open_at = case when p_status = 'live' and (open_at is null or open_at > now()) then now() else open_at end
   where id = p_quiz returning * into q;
  select * into r from public.rooms where id = q.room_id;
  if p_status = 'live' then
    perform public._room_notify_members(q.room_id, 'Quiz is open', q.title || ' · ' || q.duration_min || ' minutes · ' || r.title, '/rooms/' || q.room_id, true);
  elsif p_status = 'closed' then
    update public.room_quiz_attempts set status = 'submitted', submitted_at = now(),
      score = (public._quiz_mark(q.id, answers) ->> 'score')::numeric, max_score = (public._quiz_mark(q.id, answers) ->> 'max')::numeric
     where quiz_id = q.id and status = 'in_progress';
  end if;
  return q;
end;
$$;

create or replace function public._quiz_mark(p_quiz uuid, p_answers jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  qq public.room_quiz_questions;
  mine jsonb;
  total numeric := 0;
  got numeric := 0;
  ok boolean;
begin
  for qq in select * from public.room_quiz_questions where quiz_id = p_quiz loop
    total := total + qq.points;
    mine := p_answers -> qq.id::text;
    if mine is null or jsonb_typeof(mine) = 'null' then continue; end if;
    if jsonb_typeof(mine) <> 'array' then mine := jsonb_build_array(mine); end if;
    if qq.kind in ('mcq', 'truefalse') then
      ok := (mine ->> 0) is not null and (mine ->> 0) = (qq.answer ->> 0);
    elsif qq.kind = 'multi' then
      ok := (select coalesce(array_agg(x order by x), '{}') from jsonb_array_elements_text(mine) x)
          = (select coalesce(array_agg(x order by x), '{}') from jsonb_array_elements_text(qq.answer) x);
    else
      ok := exists (
        select 1 from jsonb_array_elements_text(qq.answer) a
         where lower(trim(a)) = lower(trim(coalesce(mine ->> 0, '')))
      );
    end if;
    if ok then got := got + qq.points; end if;
  end loop;
  return jsonb_build_object('score', got, 'max', total);
end;
$$;

create or replace function public.quiz_start(p_quiz uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  q public.room_quizzes;
  a public.room_quiz_attempts;
  used integer;
begin
  select * into q from public.room_quizzes where id = p_quiz;
  if not found or q.status <> 'live' then raise exception 'This quiz is not open'; end if;
  if not public.is_room_member(q.room_id) then raise exception 'Join the room first'; end if;
  if q.close_at is not null and q.close_at <= now() then raise exception 'This quiz has closed'; end if;
  select * into a from public.room_quiz_attempts where quiz_id = p_quiz and user_id = me and status = 'in_progress';
  if not found then
    select count(*) into used from public.room_quiz_attempts where quiz_id = p_quiz and user_id = me;
    if used >= q.attempts_allowed then raise exception 'You have used all your attempts'; end if;
    insert into public.room_quiz_attempts (quiz_id, room_id, user_id, deadline_at)
    values (p_quiz, q.room_id, me, least(now() + make_interval(mins => q.duration_min), coalesce(q.close_at, now() + make_interval(mins => q.duration_min))))
    returning * into a;
  end if;
  return jsonb_build_object(
    'attempt_id', a.id, 'deadline_at', a.deadline_at, 'server_now', now(), 'title', q.title, 'instructions', q.instructions,
    'block_screenshots', q.block_screenshots, 'saved', a.answers,
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'body', x.body, 'options', x.options, 'points', x.points)
             order by case when q.shuffle then md5(a.id::text || x.id::text) else lpad(x.position::text, 6, '0') end)
        from public.room_quiz_questions x where x.quiz_id = p_quiz), '[]'::jsonb)
  );
end;
$$;

create or replace function public.quiz_save(p_attempt uuid, p_answers jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  update public.room_quiz_attempts set answers = coalesce(p_answers, '{}'::jsonb)
   where id = p_attempt and user_id = auth.uid() and status = 'in_progress' and deadline_at + interval '15 seconds' > now();
end;
$$;

create or replace function public.quiz_submit(p_attempt uuid, p_answers jsonb default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  a public.room_quiz_attempts;
  q public.room_quizzes;
  m jsonb;
begin
  select * into a from public.room_quiz_attempts where id = p_attempt and user_id = auth.uid() for update;
  if not found then raise exception 'Attempt not found'; end if;
  if a.status = 'submitted' then
    return jsonb_build_object('score', a.score, 'max', a.max_score);
  end if;
  select * into q from public.room_quizzes where id = a.quiz_id;
  -- Late answers are not trusted: only what was saved before the deadline counts.
  if p_answers is not null and a.deadline_at + interval '15 seconds' > now() then
    a.answers := p_answers;
  end if;
  m := public._quiz_mark(a.quiz_id, a.answers);
  update public.room_quiz_attempts set status = 'submitted', submitted_at = now(), answers = a.answers,
    score = (m ->> 'score')::numeric, max_score = (m ->> 'max')::numeric where id = a.id;
  return jsonb_build_object('score', (m ->> 'score')::numeric, 'max', (m ->> 'max')::numeric,
    'passed', (m ->> 'max')::numeric > 0 and (m ->> 'score')::numeric / (m ->> 'max')::numeric * 100 >= q.pass_mark);
end;
$$;

create or replace function public.quiz_flag(p_attempt uuid, p_reason text default null)
returns void
language sql security definer
set search_path = public
as $$
  update public.room_quiz_attempts set flags = flags + 1 where id = p_attempt and user_id = auth.uid() and status = 'in_progress';
$$;

create or replace function public.quiz_leaderboard(p_quiz uuid)
returns table (rank bigint, user_id uuid, name text, score numeric, max_score numeric, seconds integer, attempts integer, flags integer)
language plpgsql stable security definer
set search_path = public
as $$
declare
  q public.room_quizzes;
begin
  select * into q from public.room_quizzes where id = p_quiz;
  if not found then raise exception 'Quiz not found'; end if;
  if not (public.can_manage_room(q.room_id) or (public.is_room_member(q.room_id) and exists (select 1 from public.room_quiz_attempts a where a.quiz_id = p_quiz and a.user_id = auth.uid() and a.status = 'submitted'))) then
    raise exception 'Finish the quiz to see the results';
  end if;
  return query
  select row_number() over (order by b.score desc, b.secs asc), b.uid, b.nm, b.score, b.max_score, b.secs, b.n, b.flags
    from (
      select distinct on (a.user_id) a.user_id as uid,
             case when sp.kind = 'exam_prep' and not public.can_manage_room(q.room_id) then coalesce(nullif(trim(p.first_name), ''), 'Student')
                  else coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Student') end as nm,
             a.score, a.max_score, extract(epoch from (a.submitted_at - a.started_at))::int as secs,
             (select count(*) from public.room_quiz_attempts z where z.quiz_id = p_quiz and z.user_id = a.user_id and z.status = 'submitted')::int as n,
             a.flags
        from public.room_quiz_attempts a
        left join public.profiles p on p.id = a.user_id
        left join public.student_profiles sp on sp.user_id = a.user_id
       where a.quiz_id = p_quiz and a.status = 'submitted'
       order by a.user_id, a.score desc, a.submitted_at - a.started_at asc
    ) b
   order by 1;
end;
$$;

create or replace function public.quiz_review(p_attempt uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  a public.room_quiz_attempts;
  q public.room_quizzes;
  allowed boolean;
begin
  select * into a from public.room_quiz_attempts where id = p_attempt;
  if not found or not (a.user_id = auth.uid() or public.can_manage_room(a.room_id)) then raise exception 'Not allowed'; end if;
  select * into q from public.room_quizzes where id = a.quiz_id;
  allowed := public.can_manage_room(a.room_id) or q.show_answers = 'immediately' or (q.show_answers = 'after_close' and q.status = 'closed');
  return jsonb_build_object(
    'score', a.score, 'max', a.max_score, 'status', a.status, 'show_answers', allowed,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'body', x.body, 'kind', x.kind, 'options', x.options, 'points', x.points,
        'mine', a.answers -> x.id::text,
        'answer', case when allowed then x.answer end,
        'explanation', case when allowed then x.explanation end) order by x.position)
        from public.room_quiz_questions x where x.quiz_id = a.quiz_id), '[]'::jsonb));
end;
$$;

-- Opens scheduled quizzes, closes finished ones, finishes timed-out attempts.
create or replace function public.quizzes_tick()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  q public.room_quizzes;
  n integer := 0;
begin
  for q in select * from public.room_quizzes where status = 'scheduled' and open_at <= now() for update skip locked loop
    update public.room_quizzes set status = 'live' where id = q.id;
    perform public._room_notify_members(q.room_id, 'Quiz is open', q.title || ' · ' || q.duration_min || ' minutes', '/rooms/' || q.room_id, true);
    n := n + 1;
  end loop;
  update public.room_quiz_attempts a set status = 'submitted', submitted_at = a.deadline_at,
    score = (public._quiz_mark(a.quiz_id, a.answers) ->> 'score')::numeric, max_score = (public._quiz_mark(a.quiz_id, a.answers) ->> 'max')::numeric
   where a.status = 'in_progress' and a.deadline_at + interval '30 seconds' < now();
  update public.room_quizzes set status = 'closed' where status = 'live' and close_at is not null and close_at <= now();
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Debates
-- ---------------------------------------------------------------------------
create or replace function public.save_debate(p_room uuid, p_debate uuid, p jsonb)
returns public.room_debates
language plpgsql security definer
set search_path = public
as $$
declare
  d public.room_debates;
  sp jsonb;
  pos integer := 0;
begin
  if not public.can_manage_room(p_room) then raise exception 'Only the tutor can set up debates'; end if;
  if char_length(trim(coalesce(p ->> 'motion', ''))) < 8 then raise exception 'Write the motion (what is being argued)'; end if;
  if p_debate is null then
    insert into public.room_debates (room_id, title, motion, turn_seconds, rounds, created_by)
    values (p_room, coalesce(nullif(trim(p ->> 'title'), ''), left(trim(p ->> 'motion'), 80)), trim(p ->> 'motion'),
      coalesce(nullif(p ->> 'turn_seconds', '')::int, 120), coalesce(nullif(p ->> 'rounds', '')::int, 2), auth.uid())
    returning * into d;
  else
    select * into d from public.room_debates where id = p_debate and room_id = p_room for update;
    if not found or d.status <> 'draft' then raise exception 'Only draft debates can be edited'; end if;
    update public.room_debates set title = coalesce(nullif(trim(p ->> 'title'), ''), title), motion = trim(p ->> 'motion'),
      turn_seconds = coalesce(nullif(p ->> 'turn_seconds', '')::int, turn_seconds), rounds = coalesce(nullif(p ->> 'rounds', '')::int, rounds)
     where id = p_debate returning * into d;
    delete from public.room_debate_speakers where debate_id = d.id;
  end if;
  for sp in select value from jsonb_array_elements(coalesce(p -> 'speakers', '[]'::jsonb)) loop
    if not public.is_room_member(p_room, (sp ->> 'user_id')::uuid) then raise exception 'Speakers must be members of the room'; end if;
    insert into public.room_debate_speakers (debate_id, user_id, side, position)
    values (d.id, (sp ->> 'user_id')::uuid, sp ->> 'side', pos)
    on conflict (debate_id, user_id) do update set side = excluded.side, position = excluded.position;
    pos := pos + 1;
  end loop;
  return d;
end;
$$;

create or replace function public._debate_activate_turn(p_debate uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  t public.room_debate_turns;
  d public.room_debates;
begin
  select * into d from public.room_debates where id = p_debate;
  select * into t from public.room_debate_turns where debate_id = p_debate and status = 'pending' order by seq limit 1;
  if not found then
    update public.room_debates set status = 'voting', current_turn_id = null, voting_ends_at = now() + interval '5 minutes' where id = p_debate;
    perform public._room_notify_members(d.room_id, 'Vote now', 'The debate "' || d.title || '" is over. Pick the side that won you over.', '/rooms/' || d.room_id, true);
    return;
  end if;
  update public.room_debate_turns set status = 'live', started_at = now() where id = t.id;
  update public.room_debates set current_turn_id = t.id where id = p_debate;
  perform public.notify_user(t.user_id, 'Your turn to speak', 'Speak for ' || t.seconds || ' seconds on "' || d.title || '".', '/rooms/' || d.room_id);
end;
$$;

create or replace function public.debate_start(p_debate uuid)
returns public.room_debates
language plpgsql security definer
set search_path = public
as $$
declare
  d public.room_debates;
  fors uuid[];
  againsts uuid[];
  seq integer := 0;
  rnd integer;
  i integer;
begin
  select * into d from public.room_debates where id = p_debate for update;
  if not found or not public.can_manage_room(d.room_id) then raise exception 'Not allowed'; end if;
  if d.status <> 'draft' then raise exception 'This debate already started'; end if;
  select coalesce(array_agg(user_id order by position), '{}') into fors from public.room_debate_speakers where debate_id = p_debate and side = 'for';
  select coalesce(array_agg(user_id order by position), '{}') into againsts from public.room_debate_speakers where debate_id = p_debate and side = 'against';
  if coalesce(array_length(fors, 1), 0) < 1 or coalesce(array_length(againsts, 1), 0) < 1 then
    raise exception 'Add at least one speaker on each side';
  end if;
  for rnd in 1..d.rounds loop
    for i in 1..greatest(array_length(fors, 1), array_length(againsts, 1)) loop
      if i <= array_length(fors, 1) then
        insert into public.room_debate_turns (debate_id, seq, user_id, side, seconds) values (p_debate, seq, fors[i], 'for', d.turn_seconds); seq := seq + 1;
      end if;
      if i <= array_length(againsts, 1) then
        insert into public.room_debate_turns (debate_id, seq, user_id, side, seconds) values (p_debate, seq, againsts[i], 'against', d.turn_seconds); seq := seq + 1;
      end if;
    end loop;
  end loop;
  update public.room_debates set status = 'live', started_at = now() where id = p_debate returning * into d;
  perform public._room_notify_members(d.room_id, 'Debate is live', d.title, '/rooms/' || d.room_id, true);
  perform public._debate_activate_turn(p_debate);
  select * into d from public.room_debates where id = p_debate;
  return d;
end;
$$;

create or replace function public.debate_next(p_debate uuid)
returns public.room_debates
language plpgsql security definer
set search_path = public
as $$
declare
  d public.room_debates;
begin
  select * into d from public.room_debates where id = p_debate for update;
  if not found or not public.can_manage_room(d.room_id) then raise exception 'Not allowed'; end if;
  if d.status <> 'live' then raise exception 'This debate is not live'; end if;
  update public.room_debate_turns set status = 'done', ended_at = now() where debate_id = p_debate and status = 'live';
  perform public._debate_activate_turn(p_debate);
  select * into d from public.room_debates where id = p_debate;
  return d;
end;
$$;

create or replace function public.debate_vote(p_debate uuid, p_side text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  d public.room_debates;
begin
  select * into d from public.room_debates where id = p_debate;
  if not found or d.status <> 'voting' then raise exception 'Voting is not open'; end if;
  if not public.is_room_member(d.room_id) then raise exception 'Join the room to vote'; end if;
  if exists (select 1 from public.room_debate_speakers s where s.debate_id = p_debate and s.user_id = auth.uid()) then
    raise exception 'Speakers cannot vote';
  end if;
  if p_side not in ('for', 'against') then raise exception 'Choose a side'; end if;
  insert into public.room_debate_votes (debate_id, user_id, side) values (p_debate, auth.uid(), p_side)
  on conflict (debate_id, user_id) do update set side = excluded.side;
end;
$$;

create or replace function public._debate_close(p_debate uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  f integer;
  a integer;
  d public.room_debates;
begin
  select count(*) filter (where side = 'for'), count(*) filter (where side = 'against') into f, a from public.room_debate_votes where debate_id = p_debate;
  update public.room_debates set status = 'closed', votes_for = f, votes_against = a,
    winner = case when f > a then 'for' when a > f then 'against' else 'tie' end, voting_ends_at = coalesce(voting_ends_at, now()), current_turn_id = null
   where id = p_debate and status in ('voting', 'live') returning * into d;
  if found then
    perform public._room_notify_members(d.room_id, 'Debate result', d.title || ': ' || case when f > a then 'For wins ' when a > f then 'Against wins ' else 'Tie ' end || f || ' - ' || a, '/rooms/' || d.room_id, true);
  end if;
end;
$$;

create or replace function public.debate_close(p_debate uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.can_manage_room((select room_id from public.room_debates where id = p_debate)) then raise exception 'Not allowed'; end if;
  perform public._debate_close(p_debate);
end;
$$;

create or replace function public.debate_set_summary(p_debate uuid, p_summary text)
returns void
language sql security definer
set search_path = public
as $$
  update public.room_debates set summary = left(p_summary, 4000) where id = p_debate;
$$;

create or replace function public.debates_tick()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  t public.room_debate_turns;
  d public.room_debates;
  n integer := 0;
begin
  for t in select * from public.room_debate_turns where status = 'live' and started_at + make_interval(secs => seconds) < now() loop
    update public.room_debate_turns set status = 'done', ended_at = now() where id = t.id;
    perform public._debate_activate_turn(t.debate_id);
    n := n + 1;
  end loop;
  for d in select * from public.room_debates where status = 'voting' and voting_ends_at < now() loop
    perform public._debate_close(d.id);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Groups
-- ---------------------------------------------------------------------------
create or replace function public.create_room_group(p_room uuid, p_name text, p_description text default '', p_max integer default 12)
returns public.room_groups
language plpgsql security definer
set search_path = public
as $$
declare
  g public.room_groups;
  r public.rooms;
  v_conv uuid;
begin
  select * into r from public.rooms where id = p_room;
  if not found then raise exception 'Room not found'; end if;
  if not (public.can_manage_room(p_room) or (r.members_can_group and public.is_room_member(p_room))) then
    raise exception 'Only the tutor can create groups here';
  end if;
  insert into public.conversations (kind, subject, created_by) values ('group', left(trim(p_name), 60), auth.uid()) returning id into v_conv;
  insert into public.room_groups (room_id, name, description, max_members, conversation_id, created_by)
  values (p_room, left(trim(p_name), 60), coalesce(p_description, ''), greatest(2, least(coalesce(p_max, 12), 100)), v_conv, auth.uid())
  returning * into g;
  insert into public.room_group_members (group_id, user_id) values (g.id, auth.uid());
  insert into public.conversation_participants (conversation_id, user_id, role, last_read_at) values (v_conv, auth.uid(), 'admin', now());
  return g;
end;
$$;

create or replace function public.join_room_group(p_group uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  g public.room_groups;
begin
  select * into g from public.room_groups where id = p_group;
  if not found or not public.is_room_member(g.room_id) then raise exception 'Join the room first'; end if;
  if (select count(*) from public.room_group_members where group_id = p_group) >= g.max_members then raise exception 'This group is full'; end if;
  insert into public.room_group_members (group_id, user_id) values (p_group, auth.uid()) on conflict do nothing;
  insert into public.conversation_participants (conversation_id, user_id, role, last_read_at) values (g.conversation_id, auth.uid(), 'member', now()) on conflict do nothing;
end;
$$;

create or replace function public.leave_room_group(p_group uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  g public.room_groups;
begin
  select * into g from public.room_groups where id = p_group;
  if not found then return; end if;
  delete from public.room_group_members where group_id = p_group and user_id = auth.uid();
  delete from public.conversation_participants where conversation_id = g.conversation_id and user_id = auth.uid();
end;
$$;

create or replace function public.delete_room_group(p_group uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  g public.room_groups;
begin
  select * into g from public.room_groups where id = p_group;
  if not found then return; end if;
  if not (public.can_manage_room(g.room_id) or g.created_by = auth.uid()) then raise exception 'Not allowed'; end if;
  delete from public.room_groups where id = p_group;
  delete from public.conversations where id = g.conversation_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Insights and statements
-- ---------------------------------------------------------------------------
create or replace function public.room_insights(p_room uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.can_manage_room(p_room) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'joins_by_week', coalesce((
      select jsonb_agg(jsonb_build_object('week', w, 'joined', c) order by w)
        from (select date_trunc('week', m.joined_at)::date as w, count(*) as c from public.room_members m
               where m.room_id = p_room and m.role = 'member' and m.joined_at > now() - interval '8 weeks' group by 1) z), '[]'::jsonb),
    'active_members', (select count(*) from public.room_members where room_id = p_room and status = 'active' and role = 'member'),
    'left_members', (select count(*) from public.room_members where room_id = p_room and status in ('left', 'expired', 'removed')),
    'avg_attendance', coalesce((
      select round(avg(c)::numeric, 1) from (select count(*) as c from public.room_session_attendance a where a.room_id = p_room group by a.session_id) z), 0),
    'sessions_held', (select count(*) from public.room_sessions where room_id = p_room and status = 'ended'),
    'quiz_average', coalesce((
      select round(avg(a.score / nullif(a.max_score, 0) * 100)::numeric, 1) from public.room_quiz_attempts a where a.room_id = p_room and a.status = 'submitted'), 0),
    'rating_avg', (select rating_avg from public.rooms where id = p_room),
    'rating_count', (select rating_count from public.rooms where id = p_room),
    'rating_breakdown', coalesce((
      select jsonb_object_agg(rating::text, c) from (select rating, count(*) as c from public.room_reviews where room_id = p_room group by rating) z), '{}'::jsonb),
    'inactive_members', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'last_attended_at', m.last_attended_at))
        from public.room_members m
       where m.room_id = p_room and m.status = 'active' and m.role = 'member' and coalesce(m.last_attended_at, m.joined_at) < now() - interval '14 days'), '[]'::jsonb)
  );
end;
$$;

create or replace function public.tutor_statement_data(p_business uuid, p_month date)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'month', to_char(date_trunc('month', p_month), 'YYYY-MM'),
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object('room_id', r.id, 'title', r.title, 'payments', x.cnt, 'gross', x.gross, 'refunded', x.refunded) order by x.gross desc)
        from public.rooms r
        join lateral (
          select count(*) filter (where rp.status <> 'refunded') as cnt,
                 coalesce(sum(rp.amount) filter (where rp.status <> 'refunded'), 0) as gross,
                 coalesce(sum(rp.amount) filter (where rp.status = 'refunded'), 0) as refunded
            from public.room_payments rp
           where rp.room_id = r.id and rp.created_at >= date_trunc('month', p_month) and rp.created_at < date_trunc('month', p_month) + interval '1 month'
        ) x on x.cnt > 0 or x.refunded > 0
       where r.business_id = p_business), '[]'::jsonb),
    'gross', coalesce((select sum(amount) from public.room_payments where business_id = p_business and status <> 'refunded' and created_at >= date_trunc('month', p_month) and created_at < date_trunc('month', p_month) + interval '1 month'), 0),
    'refunded', coalesce((select sum(amount) from public.room_payments where business_id = p_business and status = 'refunded' and created_at >= date_trunc('month', p_month) and created_at < date_trunc('month', p_month) + interval '1 month'), 0),
    'fee_pct', public.setting_num('room_share_pct', 0)
  );
$$;

create or replace function public.tutor_statement(p_business uuid, p_month date)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.can_manage_business(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  return public.tutor_statement_data(p_business, p_month);
end;
$$;

create or replace function public.generate_tutor_statements()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  b record;
  m date := (date_trunc('month', now()) - interval '1 month')::date;
  data jsonb;
  n integer := 0;
begin
  for b in select id from public.business_profiles where business_type::text = 'tutor' loop
    data := public.tutor_statement_data(b.id, m);
    continue when (data ->> 'gross')::numeric = 0 and (data ->> 'refunded')::numeric = 0;
    insert into public.tutor_statements (business_id, month, data) values (b.id, m, data) on conflict (business_id, month) do nothing;
    if found then
      perform public.notify_business_team(b.id, 'Your statement is ready', 'Room income for ' || to_char(m, 'Month YYYY') || ': ₦' || (data ->> 'gross'), '/earnings');
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants and schedules
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'review_room(uuid, integer, text)', 'reply_room_review(uuid, uuid, text)', 'room_review_list(uuid, integer, integer)',
    'save_quiz(uuid, uuid, jsonb)', 'set_quiz_status(uuid, text)', 'quiz_start(uuid)', 'quiz_save(uuid, jsonb)', 'quiz_submit(uuid, jsonb)',
    'quiz_flag(uuid, text)', 'quiz_leaderboard(uuid)', 'quiz_review(uuid)', 'save_debate(uuid, uuid, jsonb)', 'debate_start(uuid)', 'debate_next(uuid)',
    'debate_vote(uuid, text)', 'debate_close(uuid)', 'create_room_group(uuid, text, text, integer)', 'join_room_group(uuid)', 'leave_room_group(uuid)',
    'delete_room_group(uuid)', 'room_insights(uuid)', 'tutor_statement(uuid, date)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
  foreach fn in array array[
    'rooms_refresh_rating()', 'refresh_tutor_levels()', '_quiz_mark(uuid, jsonb)', 'quizzes_tick()', '_debate_activate_turn(uuid)', '_debate_close(uuid)',
    'debate_set_summary(uuid, text)', 'debates_tick()', 'tutor_statement_data(uuid, date)', 'generate_tutor_statements()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end $$;

select cron.schedule('campusos-quizzes-tick', '* * * * *', $$select public.quizzes_tick()$$);
select cron.schedule('campusos-debates-tick', '* * * * *', $$select public.debates_tick()$$);
select cron.schedule('campusos-tutor-levels', '20 4 * * *', $$select public.refresh_tutor_levels()$$);
select cron.schedule('campusos-tutor-statements', '0 6 1 * *', $$select public.generate_tutor_statements()$$);
