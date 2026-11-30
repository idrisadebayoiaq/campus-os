-- Exam-prep students: a target score on their exam goals (the AI tutor plans toward it), and
-- celebrations that fit them: exam day, results day and admission. Saving exam goals with a date
-- keeps one automatic "exam day" celebration in step with that date.

alter table public.student_profiles
  add column if not exists exam_target_score smallint
  check (exam_target_score is null or exam_target_score between 1 and 400);

/* ------------------------------------------------------------ celebrations -- */

alter table public.celebrations add column if not exists auto_key text;

alter table public.celebrations drop constraint if exists celebrations_kind_check;
alter table public.celebrations add constraint celebrations_kind_check
  check (kind in ('matriculation', 'graduation', 'birthday', 'convocation', 'custom', 'exam_day', 'results_day', 'admission'));

create or replace function public._celebration_default_theme(p_kind text)
returns text language sql immutable set search_path = public
as $$
  select case p_kind when 'graduation' then 'gown' when 'convocation' then 'fireworks'
                     when 'matriculation' then 'stars' when 'exam_day' then 'stars'
                     when 'admission' then 'fireworks' else 'confetti' end;
$$;

create or replace function public._celebration_emoji(p_kind text)
returns text language sql immutable set search_path = public
as $$
  select case p_kind when 'graduation' then E'\U0001F393' when 'convocation' then E'\U0001F393'
                     when 'matriculation' then E'\U0001F31F' when 'birthday' then E'\U0001F382'
                     when 'exam_day' then E'\U0001F4DD' when 'results_day' then E'\U0001F3C6'
                     when 'admission' then E'\U0001F3EB'
                     else E'\U0001F389' end;
$$;

create or replace function public._celebration_default_message(p_kind text)
returns text language sql immutable set search_path = public
as $$
  select case p_kind
    when 'matriculation' then 'Welcome to the family. Your story starts today.'
    when 'graduation' then 'You did it. Every late night was worth it.'
    when 'convocation' then 'A big day for you. Wear that gown with pride.'
    when 'birthday' then 'Another year of you. Make it a good one.'
    when 'exam_day' then 'You prepared for this. Read every question twice. You''ve got this.'
    when 'results_day' then 'Whatever the score says, you showed up and did the work.'
    when 'admission' then 'You got in. A new chapter starts now.'
    else 'Today is yours. Enjoy every minute.' end;
$$;

create or replace function public._celebration_headline(p_kind text, p_name text)
returns text language sql immutable set search_path = public
as $$
  select case p_kind
    when 'exam_day' then 'Good luck today, ' || p_name || '!'
    when 'results_day' then 'Results day, ' || p_name || '!'
    when 'birthday' then 'Happy birthday, ' || p_name || '!'
    else 'Congratulations, ' || p_name || '!' end;
$$;

create or replace function public._celebration_push(p_id uuid)
returns integer language plpgsql volatile security definer set search_path = public
as $$
declare
  c public.celebrations;
  v_count integer := 0;
begin
  select * into c from public.celebrations where id = p_id;
  if not found then return 0; end if;
  insert into public.notifications (user_id, title, body, link, category, group_key, app_audience)
  select u.uid,
         left(public._celebration_emoji(c.kind) || ' ' || public._celebration_headline(c.kind,
              coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), 'friend')), 100),
         left(coalesce(nullif(trim(c.message), ''), c.title), 160),
         '/celebrations', 'celebration', 'celebration-' || c.id::text, 'student'
  from (
    select c.user_id as uid where c.user_id is not null
    union
    select m.user_id from public.campus_memberships m
    left join public.student_profiles sp on sp.user_id = m.user_id
    where c.user_id is null
      and m.institution_id = c.institution_id
      and (c.campus_id is null or m.campus_id = c.campus_id)
      and (c.department_id is null or m.department_id = c.department_id)
      and (c.level is null or coalesce(nullif(sp.academic_level, ''), m.year_of_study) = c.level)
  ) u
  left join public.profiles p on p.id = u.uid
  where u.uid is not null;
  get diagnostics v_count = row_count;
  update public.celebrations set notified_on = public._lagos_today() where id = c.id;
  return v_count;
end;
$$;

create or replace function public.set_my_celebration(
  p_kind text, p_date date, p_title text default null, p_message text default null, p_theme text default null
) returns uuid
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_title text := nullif(trim(coalesce(p_title, '')), '');
  v_msg text := nullif(trim(coalesce(p_message, '')), '');
begin
  if v_uid is null then raise exception 'Sign in first.'; end if;
  if p_kind is null or p_kind not in ('matriculation', 'graduation', 'birthday', 'convocation', 'custom',
                                      'exam_day', 'results_day', 'admission') then
    raise exception 'Pick what you are celebrating.';
  end if;
  if p_date is null then raise exception 'Pick a date.'; end if;
  if (select count(*) from public.celebrations where user_id = v_uid) >= 20 then
    raise exception 'You can keep up to 20 celebrations.';
  end if;
  if p_theme is not null and p_theme not in ('confetti', 'fireworks', 'gown', 'stars') then
    raise exception 'Unknown style.';
  end if;
  v_title := left(coalesce(v_title, case p_kind when 'exam_day' then 'Exam day'
                                                when 'results_day' then 'Results day'
                                                else initcap(p_kind) end), 60);
  insert into public.celebrations (user_id, kind, title, message, theme, event_date, yearly, created_by, created_by_role)
  values (v_uid, p_kind, v_title, left(v_msg, 160), coalesce(p_theme, public._celebration_default_theme(p_kind)),
          p_date, p_kind = 'birthday', v_uid, 'self')
  returning id into v_id;
  return v_id;
end;
$$;

/* ------------------------------------------------------------- exam goals -- */

drop function if exists public.save_exam_goals(text[], text[], date, text, text, uuid);

-- p_target_score: null keeps the saved score, 0 (or less) clears it.
create or replace function public.save_exam_goals(
  p_exams text[],
  p_subjects text[] default '{}'::text[],
  p_date date default null,
  p_school text default null,
  p_course text default null,
  p_campus uuid default null,
  p_target_score integer default null
)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_subjects text[] := coalesce(p_subjects, '{}'::text[]);
  v_school text := nullif(trim(coalesce(p_school, '')), '');
  v_course text := nullif(trim(coalesce(p_course, '')), '');
  v_steps text[] := array['exam_goals'];
  v_tasks text[] := array['set_exam_goal'];
  v_label text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if coalesce(array_length(p_exams, 1), 0) = 0 then raise exception 'Pick at least one exam.'; end if;
  if p_campus is not null and not exists (select 1 from public.campuses where id = p_campus and is_active) then
    raise exception 'That campus was not found.';
  end if;
  if p_target_score is not null and p_target_score > 400 then
    raise exception 'Target score can be at most 400.';
  end if;

  insert into public.student_profiles (user_id) values (me) on conflict (user_id) do nothing;
  update public.student_profiles
     set exam_targets = p_exams,
         exam_subjects = v_subjects,
         exam_date = p_date,
         target_school = v_school,
         target_course = v_course,
         target_campus_id = p_campus,
         exam_target_score = case when p_target_score is null then exam_target_score
                                  when p_target_score <= 0 then null
                                  else p_target_score end,
         updated_at = now()
   where user_id = me;

  -- One automatic "exam day" celebration that follows the saved exam date.
  delete from public.celebrations where user_id = me and auto_key = 'exam_goal';
  if p_date is not null and p_date >= public._lagos_today() then
    v_label := case lower(p_exams[1])
      when 'jamb' then 'JAMB' when 'waec' then 'WAEC' when 'neco' then 'NECO' when 'post_utme' then 'Post-UTME'
      else null end;
    insert into public.celebrations (user_id, kind, title, theme, event_date, yearly, created_by, created_by_role, auto_key)
    values (me, 'exam_day', coalesce(v_label || ' exam day', 'Exam day'), public._celebration_default_theme('exam_day'),
            p_date, false, me, 'self', 'exam_goal');
  end if;

  if coalesce(array_length(v_subjects, 1), 0) > 0 then
    v_steps := v_steps || array['subjects'];
    v_tasks := v_tasks || array['pick_subjects'];
  end if;
  if p_date is not null then
    v_steps := v_steps || array['exam_date'];
  end if;
  if p_campus is not null or v_school is not null then
    v_steps := v_steps || array['target_school'];
  end if;

  insert into public.onboarding_progress (
    user_id, current_step, completed_steps, setup_tasks, completed_setup_tasks, is_complete, updated_at
  )
  values (
    me,
    'done',
    v_steps,
    array['set_exam_goal','pick_subjects','start_study_plan'],
    v_tasks,
    true,
    now()
  )
  on conflict (user_id) do update set
    current_step = 'done',
    completed_steps = (
      select array_agg(distinct s)
      from unnest(coalesce(public.onboarding_progress.completed_steps, '{}'::text[]) || v_steps) as s
    ),
    completed_setup_tasks = (
      select array_agg(distinct t)
      from unnest(coalesce(public.onboarding_progress.completed_setup_tasks, '{}'::text[]) || v_tasks) as t
    ),
    is_complete = true,
    updated_at = now();
end;
$$;

/* ----------------------------------------------------------------- grants -- */

revoke execute on function
  public._celebration_default_theme(text),
  public._celebration_emoji(text),
  public._celebration_default_message(text),
  public._celebration_headline(text, text),
  public._celebration_push(uuid)
from public, anon, authenticated;

revoke execute on function public.set_my_celebration(text, date, text, text, text) from public, anon;
grant execute on function public.set_my_celebration(text, date, text, text, text) to authenticated;

revoke execute on function public.save_exam_goals(text[], text[], date, text, text, uuid, integer) from public, anon;
grant execute on function public.save_exam_goals(text[], text[], date, text, text, uuid, integer) to authenticated;
