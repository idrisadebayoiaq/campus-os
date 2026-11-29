-- Exam-prep student journey fixes + curated CBT & past questions starter bank.

-- 1. Update save_exam_goals to also advance onboarding_progress cleanly.
create or replace function public.save_exam_goals(
  p_exams text[],
  p_subjects text[] default '{}'::text[],
  p_date date default null,
  p_school text default null,
  p_course text default null,
  p_campus uuid default null
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  v_subjects text[] := coalesce(p_subjects, '{}'::text[]);
  v_school text := nullif(trim(coalesce(p_school, '')), '');
  v_course text := nullif(trim(coalesce(p_course, '')), '');
  v_steps text[] := array['exam_goals'];
  v_tasks text[] := array['set_exam_goal'];
begin
  if me is null then raise exception 'Sign in first'; end if;
  if coalesce(array_length(p_exams, 1), 0) = 0 then raise exception 'Pick at least one exam.'; end if;
  if p_campus is not null and not exists (select 1 from public.campuses where id = p_campus and is_active) then
    raise exception 'That campus was not found.';
  end if;

  insert into public.student_profiles (user_id) values (me) on conflict (user_id) do nothing;
  update public.student_profiles
     set exam_targets = p_exams,
         exam_subjects = v_subjects,
         exam_date = p_date,
         target_school = v_school,
         target_course = v_course,
         target_campus_id = p_campus,
         updated_at = now()
   where user_id = me;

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

revoke execute on function public.save_exam_goals(text[], text[], date, text, text, uuid) from public, anon;
grant execute on function public.save_exam_goals(text[], text[], date, text, text, uuid) to authenticated, service_role;

-- 2. Mark 'start_study_plan' onboarding setup task when a prep student schedules a study block.
create or replace function public.mark_prep_study_plan_task()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.onboarding_progress
     set completed_setup_tasks = (
           select array_agg(distinct t)
           from unnest(coalesce(completed_setup_tasks, '{}'::text[]) || array['start_study_plan']) as t
         ),
         updated_at = now()
   where user_id = new.user_id
     and 'start_study_plan' = any (coalesce(setup_tasks, '{}'::text[]))
     and not ('start_study_plan' = any (coalesce(completed_setup_tasks, '{}'::text[])));
  return new;
end;
$$;

drop trigger if exists trg_mark_prep_study_plan_task on public.study_plan_blocks;
create trigger trg_mark_prep_study_plan_task
after insert on public.study_plan_blocks
for each row execute function public.mark_prep_study_plan_task();

-- 3. Update complete_admission to transition onboarding_progress setup_tasks cleanly while keeping all data.
create or replace function public.complete_admission(
  p_institution uuid,
  p_campus uuid,
  p_department_id uuid default null,
  p_department_name text default null,
  p_level text default null
)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  dept uuid := p_department_id;
  dept_name text;
  fac_name text;
  lvl text := nullif(trim(p_level), '');
  was_prep boolean;
  added int;
  init_status text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.institutions i where i.id = p_institution and i.is_active) then
    raise exception 'Choose your school';
  end if;
  if p_campus is null or not exists (select 1 from public.campuses c where c.id = p_campus and c.institution_id = p_institution) then
    raise exception 'Choose your campus';
  end if;
  if dept is not null and not exists (select 1 from public.departments d where d.id = dept and d.institution_id = p_institution) then
    dept := null;
  end if;
  if dept is null and nullif(trim(p_department_name), '') is not null then
    select d.id into dept from public.departments d
     where d.institution_id = p_institution and lower(d.name) = lower(trim(p_department_name))
     limit 1;
  end if;
  select d.name, f.name into dept_name, fac_name
    from public.departments d left join public.faculties f on f.id = d.faculty_id
   where d.id = dept;
  dept_name := coalesce(dept_name, nullif(trim(p_department_name), ''));

  select kind = 'exam_prep' into was_prep from public.student_profiles where user_id = me;

  perform set_config('app.kind_change', '1', true);
  insert into public.student_profiles (user_id, kind, student_status, academic_level, department_name, faculty_name, updated_at)
  values (me, 'enrolled', 'current', lvl, dept_name, fac_name, now())
  on conflict (user_id) do update set
    kind = 'enrolled',
    student_status = case when public.student_profiles.kind = 'exam_prep' then 'fresher' else public.student_profiles.student_status end,
    academic_level = coalesce(excluded.academic_level, public.student_profiles.academic_level),
    department_name = coalesce(excluded.department_name, public.student_profiles.department_name),
    faculty_name = coalesce(excluded.faculty_name, public.student_profiles.faculty_name),
    updated_at = now();

  update public.campus_memberships set is_primary = false where user_id = me and campus_id <> p_campus;
  insert into public.campus_memberships (user_id, institution_id, campus_id, department, department_id, year_of_study, is_primary)
  values (me, p_institution, p_campus, dept_name, dept, lvl, true)
  on conflict (user_id, campus_id) do update set
    institution_id = excluded.institution_id,
    department = coalesce(excluded.department, public.campus_memberships.department),
    department_id = coalesce(excluded.department_id, public.campus_memberships.department_id),
    year_of_study = coalesce(excluded.year_of_study, public.campus_memberships.year_of_study),
    is_primary = true;

  select case when exists (
    select 1 from public.student_enrollments e
    where e.user_id = me and e.institution_id = p_institution and e.verification_status = 'verified'
  ) then 'verified' else 'unverified' end into init_status;

  update public.student_enrollments set is_primary = false where user_id = me and (institution_id <> p_institution or campus_id <> p_campus);
  insert into public.student_enrollments (user_id, institution_id, campus_id, department_id, is_primary, verification_status)
  values (me, p_institution, p_campus, dept, true, init_status)
  on conflict (user_id, institution_id, campus_id) do update set
    department_id = coalesce(excluded.department_id, public.student_enrollments.department_id),
    is_primary = true;

  insert into public.onboarding_progress (
    user_id, current_step, completed_steps, setup_tasks, completed_setup_tasks, is_complete, updated_at
  )
  values (
    me,
    'done',
    case when coalesce(was_prep, false) then array['school','academic','admitted'] else array['school','academic'] end,
    array['add_courses','add_timetable','set_housing_budget','set_study_goal'],
    '{}'::text[],
    true,
    now()
  )
  on conflict (user_id) do update set
    current_step = 'done',
    completed_steps = (
      select array_agg(distinct s)
      from unnest(
        coalesce(public.onboarding_progress.completed_steps, '{}'::text[])
        || case when coalesce(was_prep, false) then array['school','academic','admitted'] else array['school','academic'] end
      ) as s
    ),
    setup_tasks = case
      when coalesce(was_prep, false) then array['add_courses','add_timetable','set_housing_budget','set_study_goal']
      else public.onboarding_progress.setup_tasks
    end,
    completed_setup_tasks = case
      when coalesce(was_prep, false) then '{}'::text[]
      else public.onboarding_progress.completed_setup_tasks
    end,
    is_complete = true,
    updated_at = now();

  added := public.assign_student_classes(me);

  if coalesce(was_prep, false) then
    insert into public.notifications (user_id, title, body, link)
    values (me, 'Welcome to your school',
            case when added > 0 then added || ' class' || case when added = 1 then '' else 'es' end || ' from your department were added.'
                 else 'Your courses, timetable and CGPA tools are ready.' end,
            '/study/classes');
  elsif added > 0 then
    insert into public.notifications (user_id, title, body, link)
    values (me, 'Your classes are ready',
            added || ' class' || case when added = 1 then '' else 'es' end || ' from your department were added.',
            '/study/classes');
  end if;

  return json_build_object('classes_added', added, 'department_id', dept, 'switched', coalesce(was_prep, false));
end;
$$;

revoke execute on function public.complete_admission(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.complete_admission(uuid, uuid, uuid, text, text) to authenticated, service_role;

-- 4. Prioritize prep rooms & matching exam subjects for exam-prep students in discover_rooms.
create or replace function public.discover_rooms(
  p_search text default null,
  p_category text default null,
  p_price text default null,
  p_section text default 'all',
  p_limit integer default 20,
  p_offset integer default 0
)
returns table(
  id uuid,
  slug text,
  title text,
  summary text,
  cover_url text,
  category text,
  subject text,
  price numeric,
  billing text,
  member_count integer,
  capacity integer,
  rating_avg numeric,
  rating_count integer,
  tutor_name text,
  tutor_logo text,
  verification_level text,
  featured boolean,
  audience_type text,
  joined boolean,
  "full" boolean,
  next_session timestamp with time zone,
  created_at timestamp with time zone
)
language plpgsql
stable security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  q text := nullif(trim(coalesce(p_search, '')), '');
  is_prep boolean := public.student_kind(me) = 'exam_prep';
begin
  if me is null then raise exception 'Sign in first'; end if;
  return query
  select r.id, r.slug, r.title, r.summary, r.cover_url, r.category, r.subject, r.price, r.billing,
         r.member_count, r.capacity, r.rating_avg, r.rating_count, b.display_name, b.logo_url, b.verification_level,
         (r.featured_until is not null and r.featured_until > now()), r.audience_type,
         public.is_room_member(r.id, me), (r.capacity is not null and r.member_count >= r.capacity),
         (select min(s.scheduled_at) from public.room_sessions s where s.room_id = r.id and s.status in ('scheduled', 'live') and s.scheduled_at > now() - interval '1 hour'),
         r.created_at
    from public.rooms r
    join public.business_profiles b on b.id = r.business_id
   where (r.status = 'published' or (p_section = 'mine' and r.status = 'paused'))
     and (public.is_staff() or p_section = 'mine' or public.room_audience_problem(r, me) is null)
     and (q is null or r.title ilike '%' || q || '%' or r.summary ilike '%' || q || '%' or coalesce(r.subject, '') ilike '%' || q || '%' or b.display_name ilike '%' || q || '%' or exists (select 1 from unnest(r.topics) t where t ilike '%' || q || '%'))
     and (p_category is null or p_category = 'all' or r.category = p_category)
     and (p_price is null or p_price = 'any' or (p_price = 'free' and r.billing = 'free') or (p_price = 'paid' and r.billing = 'monthly'))
     and (p_section = 'all'
          or (p_section = 'featured' and r.featured_until > now())
          or (p_section = 'free' and r.billing = 'free')
          or (p_section = 'new' and r.published_at > now() - interval '14 days')
          or (p_section = 'popular' and r.member_count > 0)
          or (p_section = 'mine' and public.is_room_member(r.id, me))
          or (p_section = 'for_you' and not public.is_room_member(r.id, me)))
   order by
     case when p_section = 'popular' then r.member_count end desc nulls last,
     case when p_section in ('all', 'featured') then (r.featured_until is not null and r.featured_until > now()) end desc nulls last,
     case when is_prep and p_section in ('all', 'for_you') then (
        (case when r.audience_type = 'prep' or r.category = 'exam_prep' then 2 else 0 end)
        + (case when r.subject is not null and exists (
             select 1 from public.student_profiles sp
              where sp.user_id = me and r.subject = any (coalesce(sp.exam_subjects, '{}'))) then 3 else 0 end)
     ) end desc nulls last,
     case when not is_prep and p_section = 'for_you' then (r.subject is not null and exists (
        select 1 from public.student_profiles sp
         where sp.user_id = me and lower(coalesce(sp.department_name, '')) like '%' || lower(r.subject) || '%')) end desc nulls last,
     r.rating_avg desc, r.published_at desc nulls last
   limit least(coalesce(p_limit, 20), 50) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke execute on function public.discover_rooms(text, text, text, text, integer, integer) from public, anon;
grant execute on function public.discover_rooms(text, text, text, text, integer, integer) to authenticated, service_role;

-- 5. Match prep peers by shared exam targets, subjects, and target campus in suggest_people.
create or replace function public.suggest_people(p_limit integer default 12)
returns setof jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  my_space text := public.user_space(auth.uid());
  mine public.campus_memberships;
  my_sp public.student_profiles;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into mine from public.campus_memberships where user_id = me and is_primary limit 1;
  select * into my_sp from public.student_profiles where user_id = me limit 1;
  return query
  select public.social_profile(u.id)
    from (
      select pr.id,
             (case when my_space = 'prep' then
                (case when coalesce(s.exam_targets, '{}') && coalesce(my_sp.exam_targets, '{}') then 3 else 0 end
               + case when coalesce(s.exam_subjects, '{}') && coalesce(my_sp.exam_subjects, '{}') then 2 else 0 end
               + case when s.target_campus_id is not null and s.target_campus_id = my_sp.target_campus_id then 2 else 0 end)
              else
                (case when cm.department_id is not null and cm.department_id = mine.department_id then 3 else 0 end
               + case when cm.campus_id is not null and cm.campus_id = mine.campus_id then 2 else 0 end
               + case when public.level_digits(cm.year_of_study) = public.level_digits(mine.year_of_study) then 1 else 0 end)
              end
            + least(coalesce(soc.followers_count, 0), 50) / 25.0) as score
        from public.profiles pr
        join public.student_profiles s on s.user_id = pr.id
        left join public.privacy_settings ps on ps.user_id = pr.id
        left join public.social_profiles soc on soc.user_id = pr.id
        left join public.campus_memberships cm on cm.user_id = pr.id and cm.is_primary
       where pr.id <> me and coalesce(ps.searchable, true) and public.user_space(pr.id) = my_space
         and not exists (select 1 from public.follows f where f.follower_id = me and f.followee_id = pr.id)
         and not public.is_blocked_between(me, pr.id)
       order by score desc, random()
       limit least(coalesce(p_limit, 12), 30)
    ) u;
end;
$$;

revoke execute on function public.suggest_people(integer) from public, anon;
grant execute on function public.suggest_people(integer) to authenticated, service_role;

-- 6. Curated CBT question bank for exam-prep practice.
create table if not exists public.prep_cbt_questions (
  id uuid primary key default gen_random_uuid(),
  exam_type text not null default 'jamb',
  subject text not null,
  year integer,
  topic text,
  prompt text not null,
  options jsonb not null,
  correct_index integer not null check (correct_index >= 0 and correct_index <= 3),
  explanation text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint prep_cbt_questions_unique unique (exam_type, subject, prompt)
);

create index if not exists idx_prep_cbt_questions_active_subject
  on public.prep_cbt_questions (subject, exam_type)
  where is_active;

alter table public.prep_cbt_questions enable row level security;

drop policy if exists "Authenticated read active prep CBT questions" on public.prep_cbt_questions;
create policy "Authenticated read active prep CBT questions"
  on public.prep_cbt_questions
  for select
  to authenticated
  using (is_active = true);

drop policy if exists "Staff manage prep CBT questions" on public.prep_cbt_questions;
create policy "Staff manage prep CBT questions"
  on public.prep_cbt_questions
  for all
  to authenticated
  using (public.is_staff())
  with check (public.is_staff());

revoke all on public.prep_cbt_questions from public, anon;
grant select on public.prep_cbt_questions to authenticated, service_role;

create or replace function public.list_prep_cbt_questions(
  p_subject text default null,
  p_exam text default null,
  p_limit integer default 20
)
returns table(
  id uuid,
  exam_type text,
  subject text,
  year integer,
  topic text,
  prompt text,
  options jsonb,
  correct_index integer,
  explanation text
)
language plpgsql
stable security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  subj text := nullif(trim(coalesce(p_subject, '')), '');
  ex text := nullif(lower(trim(coalesce(p_exam, ''))), '');
begin
  if me is null then raise exception 'Sign in first'; end if;
  return query
  select q.id, q.exam_type, q.subject, q.year, q.topic, q.prompt, q.options, q.correct_index, q.explanation
    from public.prep_cbt_questions q
   where q.is_active = true
     and (subj is null or subj = 'all' or lower(q.subject) = lower(subj))
     and (ex is null or ex = 'all' or lower(q.exam_type) = ex or q.exam_type = 'general')
   order by random()
   limit least(greatest(coalesce(p_limit, 20), 1), 60);
end;
$$;

revoke execute on function public.list_prep_cbt_questions(text, text, integer) from public, anon;
grant execute on function public.list_prep_cbt_questions(text, text, integer) to authenticated, service_role;

insert into public.prep_cbt_questions (exam_type, subject, year, topic, prompt, options, correct_index, explanation)
values
  -- English Language
  ('jamb', 'English Language', 2024, 'Lexis and Structure', 'Choose the option nearest in meaning to the word "adamant": The principal was adamant about the dress code.', '["Flexible", "Unyielding", "Careless", "Unsure"]'::jsonb, 1, '"Adamant" means refusing to be persuaded or unyielding.'),
  ('jamb', 'English Language', 2024, 'Concord', 'Complete the sentence: Neither the teacher nor the students ___ in the hall.', '["was", "were", "is", "has been"]'::jsonb, 1, 'With "neither ... nor", the verb agrees with the closer subject ("students", plural -> "were").'),
  ('waec', 'English Language', 2023, 'Antonyms', 'Choose the option opposite in meaning to "frugal": She is known for her frugal lifestyle.', '["Thrifty", "Extravagant", "Careful", "Modest"]'::jsonb, 1, '"Frugal" means economical; its opposite is "extravagant".'),
  ('jamb', 'English Language', 2023, 'Grammar', 'Pick the grammatically correct sentence.', '["She prefers rice than beans.", "She prefers rice to beans.", "She prefers rice more than beans.", "She prefers rice for beans."]'::jsonb, 1, 'The verb "prefer" takes the preposition "to", not "than".'),
  ('jamb', 'English Language', 2022, 'Oral English', 'Which word has a different vowel sound from the others?', '["Seat", "Beat", "Sit", "Heat"]'::jsonb, 2, '"Sit" has the short /ɪ/ sound while the others have the long /iː/ sound.'),
  ('waec', 'English Language', 2024, 'Spelling', 'Choose the correctly spelt word.', '["Accomodation", "Acommodation", "Accommodation", "Acomodation"]'::jsonb, 2, '"Accommodation" is spelt with double "c" and double "m".'),

  -- Mathematics
  ('jamb', 'Mathematics', 2024, 'Algebra', 'Solve for x: 3x - 7 = 2x + 5.', '["2", "12", "-2", "10"]'::jsonb, 1, 'Subtract 2x and add 7 to both sides: x = 12.'),
  ('jamb', 'Mathematics', 2024, 'Coordinate Geometry', 'What is the gradient of the line 2y = 6x - 4?', '["6", "-2", "3", "2"]'::jsonb, 2, 'Divide by 2 to get y = 3x - 2, so the gradient m = 3.'),
  ('waec', 'Mathematics', 2023, 'Logarithms', 'Evaluate log₁₀(1000) + log₁₀(10).', '["3", "4", "1010", "30"]'::jsonb, 1, 'log₁₀(1000) = 3 and log₁₀(10) = 1, so 3 + 1 = 4.'),
  ('waec', 'Mathematics', 2023, 'Mensuration', 'Find the area of a triangle with base 12 cm and height 7 cm.', '["84 cm²", "42 cm²", "19 cm²", "21 cm²"]'::jsonb, 1, 'Area = 1/2 × base × height = 1/2 × 12 × 7 = 42 cm².'),
  ('jamb', 'Mathematics', 2022, 'Statistics', 'If the mean of 4, 8, x, and 12 is 9, find x.', '["10", "12", "14", "9"]'::jsonb, 1, 'Sum = 4 × 9 = 36, so 4 + 8 + 12 + x = 36 -> x = 12.'),
  ('jamb', 'Mathematics', 2023, 'Indices', 'Simplify (2³ × 2⁴) ÷ 2⁵.', '["2", "4", "8", "16"]'::jsonb, 1, 'Add then subtract exponents: 2^(3+4-5) = 2² = 4.'),

  -- Physics
  ('jamb', 'Physics', 2024, 'Electricity', 'What is the SI unit of electric charge?', '["Volt", "Ampere", "Coulomb", "Ohm"]'::jsonb, 2, 'Electric charge is measured in coulombs (C).'),
  ('jamb', 'Physics', 2024, 'Mechanics', 'A body of mass 5 kg accelerates at 4 m/s². What is the net force acting on it?', '["1.25 N", "9 N", "20 N", "40 N"]'::jsonb, 2, 'From F = ma, F = 5 × 4 = 20 N.'),
  ('waec', 'Physics', 2023, 'Scalars & Vectors', 'Which of the following quantities is a vector?', '["Speed", "Mass", "Displacement", "Temperature"]'::jsonb, 2, 'Displacement has both magnitude and direction.'),
  ('jamb', 'Physics', 2023, 'Waves', 'A wave has frequency 50 Hz and wavelength 4 m. Calculate its speed.', '["12.5 m/s", "54 m/s", "200 m/s", "0.08 m/s"]'::jsonb, 2, 'Wave speed v = fλ = 50 × 4 = 200 m/s.'),
  ('waec', 'Physics', 2024, 'Circuits', 'Three 6 Ω resistors are connected in parallel. What is the equivalent resistance?', '["18 Ω", "2 Ω", "3 Ω", "1 Ω"]'::jsonb, 1, '1/R = 1/6 + 1/6 + 1/6 = 3/6, so R = 2 Ω.'),
  ('neco', 'Physics', 2023, 'Heat & Weather', 'Which instrument measures relative humidity?', '["Barometer", "Hygrometer", "Hydrometer", "Anemometer"]'::jsonb, 1, 'A hygrometer measures relative humidity in the air.'),

  -- Chemistry
  ('jamb', 'Chemistry', 2024, 'Acids & Bases', 'What is the pH of a neutral aqueous solution at 25°C?', '["0", "7", "10", "14"]'::jsonb, 1, 'A neutral aqueous solution at 25°C has pH 7.'),
  ('jamb', 'Chemistry', 2024, 'Atomic Structure', 'Which subatomic particle determines the atomic number of an element?', '["Neutron", "Proton", "Electron", "Positron"]'::jsonb, 1, 'The atomic number equals the number of protons in the nucleus.'),
  ('waec', 'Chemistry', 2023, 'Stoichiometry', 'How many moles are in 22 g of CO₂? (C = 12, O = 16)', '["0.25 mol", "0.5 mol", "1.0 mol", "2.0 mol"]'::jsonb, 1, 'Molar mass of CO₂ = 12 + 32 = 44 g/mol; 22 / 44 = 0.5 mol.'),
  ('waec', 'Chemistry', 2024, 'Qualitative Analysis', 'Which gas turns limewater milky?', '["Oxygen", "Carbon(IV) oxide", "Nitrogen", "Hydrogen"]'::jsonb, 1, 'Carbon(IV) oxide reacts with Ca(OH)₂ to form insoluble CaCO₃.'),
  ('jamb', 'Chemistry', 2023, 'Isotopy', 'Isotopes of an element have the same number of protons but different numbers of ___.', '["Electrons", "Neutrons", "Shells", "Valence bonds"]'::jsonb, 1, 'Isotopes differ in neutron count, giving different mass numbers.'),
  ('neco', 'Chemistry', 2023, 'Chemical Bonding', 'What type of bond is formed by transferring electrons from a metal to a non-metal?', '["Covalent", "Ionic", "Metallic", "Hydrogen"]'::jsonb, 1, 'Electron transfer forms oppositely charged ions held by an ionic bond.'),

  -- Biology
  ('jamb', 'Biology', 2024, 'Cell Biology', 'Which organelle is the main site of ATP production in a eukaryotic cell?', '["Ribosome", "Mitochondrion", "Golgi body", "Lysosome"]'::jsonb, 1, 'Cellular respiration in mitochondria produces most ATP.'),
  ('jamb', 'Biology', 2024, 'Plant Nutrition', 'In plants, water enters root hair cells from the soil mainly by ___.', '["Active transport", "Osmosis", "Translocation", "Fermentation"]'::jsonb, 1, 'Water moves across a selectively permeable membrane by osmosis.'),
  ('waec', 'Biology', 2023, 'Transport System', 'Which blood vessel carries oxygenated blood from the lungs to the heart?', '["Pulmonary artery", "Pulmonary vein", "Vena cava", "Aorta"]'::jsonb, 1, 'The pulmonary vein returns oxygenated blood to the left atrium.'),
  ('jamb', 'Biology', 2023, 'Photosynthesis', 'During photosynthesis, light energy is trapped by ___.', '["Stomata", "Chlorophyll", "Xylem", "Phloem"]'::jsonb, 1, 'Chlorophyll pigments absorb light energy inside chloroplasts.'),
  ('waec', 'Biology', 2024, 'Genetics', 'How many chromosomes are in a normal human body (somatic) cell?', '["23", "46", "44", "48"]'::jsonb, 1, 'Human somatic cells are diploid with 46 chromosomes (23 pairs).'),
  ('neco', 'Biology', 2023, 'Nutrition', 'Which vitamin deficiency causes rickets in children?', '["Vitamin A", "Vitamin C", "Vitamin D", "Vitamin K"]'::jsonb, 2, 'Vitamin D deficiency impairs calcium absorption for bone growth.'),

  -- Economics
  ('jamb', 'Economics', 2024, 'Basic Concepts', 'Scarcity in economics refers to ___.', '["High prices during inflation", "Limited resources relative to unlimited wants", "Lack of money in banks", "Shortage of imported goods only"]'::jsonb, 1, 'Scarcity is the fundamental mismatch between limited resources and unlimited wants.'),
  ('jamb', 'Economics', 2024, 'Basic Concepts', 'The cost of the next best alternative forgone when a choice is made is called ___.', '["Marginal cost", "Opportunity cost", "Fixed cost", "Average cost"]'::jsonb, 1, 'Opportunity cost measures the best alternative given up.'),
  ('waec', 'Economics', 2023, 'Demand & Supply', 'When price rises and quantity demanded falls, this illustrates the law of ___.', '["Supply", "Demand", "Diminishing returns", "Comparative advantage"]'::jsonb, 1, 'The law of demand states an inverse relationship between price and quantity demanded, ceteris paribus.'),
  ('jamb', 'Economics', 2023, 'Market Structures', 'Which market structure has only one seller of a product with no close substitutes?', '["Perfect competition", "Oligopoly", "Monopoly", "Monopsony"]'::jsonb, 2, 'A monopoly consists of a single dominant seller.'),
  ('waec', 'Economics', 2024, 'Money & Banking', 'Which institution serves as Nigeria''s central monetary authority?', '["NDIC", "CBN", "SEC", "BOI"]'::jsonb, 1, 'The Central Bank of Nigeria (CBN) regulates monetary policy and currency.'),
  ('neco', 'Economics', 2023, 'Inflation', 'A persistent rise in the general price level of goods and services is called ___.', '["Deflation", "Inflation", "Recession", "Devaluation"]'::jsonb, 1, 'Inflation is a sustained increase in general prices over time.'),

  -- Government
  ('jamb', 'Government', 2024, 'Nigerian History', 'In which year did Nigeria gain independence?', '["1957", "1960", "1963", "1966"]'::jsonb, 1, 'Nigeria gained independence on 1 October 1960.'),
  ('jamb', 'Government', 2024, 'Constitutional Principles', 'The principle of separation of powers divides government into ___.', '["Federal, state and local", "Legislature, executive and judiciary", "Senate, house and council", "Army, police and courts"]'::jsonb, 1, 'Powers are divided among the legislative, executive and judicial arms.'),
  ('waec', 'Government', 2023, 'Systems of Government', 'A system where power is constitutionally shared between central and component units is ___.', '["Unitary", "Federalism", "Confederacy", "Monarchy"]'::jsonb, 1, 'Federalism divides constitutional authority between national and state/regional tiers.'),
  ('jamb', 'Government', 2023, 'First Republic', 'Who was Nigeria''s first President in 1963?', '["Abubakar Tafawa Balewa", "Nnamdi Azikiwe", "Obafemi Awolowo", "Ahmadu Bello"]'::jsonb, 1, 'Dr. Nnamdi Azikiwe became ceremonial President when Nigeria became a Republic in 1963.'),
  ('waec', 'Government', 2024, '1999 Constitution', 'How many four-year terms can an elected President of Nigeria serve under the 1999 Constitution?', '["One", "Two", "Three", "Unlimited"]'::jsonb, 1, 'The 1999 Constitution limits a President to two four-year terms.'),
  ('neco', 'Government', 2023, 'Electoral Process', 'Universal adult suffrage means the right to vote belongs to ___.', '["Taxpayers only", "Property owners", "All qualified adult citizens", "Graduates only"]'::jsonb, 2, 'Every qualified adult citizen has the right to vote regardless of wealth or status.'),

  -- Literature in English
  ('jamb', 'Literature in English', 2024, 'Figures of Speech', 'A direct comparison between two unlike things using "like" or "as" is a ___.', '["Metaphor", "Simile", "Personification", "Hyperbole"]'::jsonb, 1, 'A simile compares using "like" or "as".'),
  ('jamb', 'Literature in English', 2024, 'Poetry', 'How many lines does a traditional sonnet have?', '["10", "12", "14", "16"]'::jsonb, 2, 'A sonnet consists of 14 lines.'),
  ('waec', 'Literature in English', 2023, 'Figures of Speech', 'Giving human qualities to non-human objects or ideas is called ___.', '["Alliteration", "Personification", "Oxymoron", "Onomatopoeia"]'::jsonb, 1, 'Personification attributes human traits to non-human things.'),
  ('jamb', 'Literature in English', 2023, 'Genres', 'A long narrative poem celebrating heroic deeds is an ___.', '["Elegy", "Epic", "Ode", "Ballad"]'::jsonb, 1, 'An epic is a long narrative poem focused on heroic exploits.'),
  ('waec', 'Literature in English', 2024, 'Sound Devices', 'The repetition of initial consonant sounds in nearby words is ___.', '["Assonance", "Alliteration", "Rhyme", "Irony"]'::jsonb, 1, 'Alliteration repeats starting consonant sounds (e.g. "wild wind").'),
  ('neco', 'Literature in English', 2023, 'Drama', 'A speech spoken by a character alone on stage to reveal inner thoughts is a ___.', '["Dialogue", "Soliloquy", "Prologue", "Epilogue"]'::jsonb, 1, 'A soliloquy reveals a character''s thoughts directly to the audience while alone.')
on conflict on constraint prep_cbt_questions_unique do nothing;

-- 7. Curated starter past question sets (Premium-gated for exam-prep via RPC).
create table if not exists public.prep_past_papers (
  id uuid primary key default gen_random_uuid(),
  exam_type text not null,
  subject text not null,
  session_label text not null,
  title text not null,
  content text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint prep_past_papers_unique unique (exam_type, subject, session_label, title)
);

alter table public.prep_past_papers enable row level security;

drop policy if exists "Staff manage prep past papers" on public.prep_past_papers;
create policy "Staff manage prep past papers"
  on public.prep_past_papers
  for all
  to authenticated
  using (public.is_staff())
  with check (public.is_staff());

revoke all on public.prep_past_papers from public, anon, authenticated;
grant select on public.prep_past_papers to service_role;

create or replace function public.list_prep_past_papers(
  p_subject text default null,
  p_exam text default null
)
returns table(
  id uuid,
  exam_type text,
  subject text,
  session_label text,
  title text,
  content text,
  created_at timestamptz
)
language plpgsql
stable security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  subj text := nullif(trim(coalesce(p_subject, '')), '');
  ex text := nullif(lower(trim(coalesce(p_exam, ''))), '');
begin
  if me is null then raise exception 'Sign in first'; end if;
  if public.student_kind(me) = 'exam_prep' and not (me = any (public.premium_ids(array[me]))) then
    raise exception 'Past questions are included with Premium.';
  end if;
  return query
  select p.id, p.exam_type, p.subject, p.session_label, p.title, p.content, p.created_at
    from public.prep_past_papers p
   where p.is_active = true
     and (subj is null or subj = 'all' or lower(p.subject) = lower(subj))
     and (ex is null or ex = 'all' or lower(p.exam_type) = ex)
   order by p.session_label desc, p.subject asc, p.title asc;
end;
$$;

revoke execute on function public.list_prep_past_papers(text, text) from public, anon;
grant execute on function public.list_prep_past_papers(text, text) to authenticated, service_role;

insert into public.prep_past_papers (exam_type, subject, session_label, title, content)
values
  ('jamb', 'English Language', '2024', 'JAMB Use of English · Lexis, Concord & Oral Drill',
   E'1. Choose the nearest in meaning: The committee gave a *candid* report.\nA) Honest  B) Biased  C) Secret  D) Brief\nAnswer: A — "Candid" means frank and honest.\n\n2. Fill in the gap: Each of the boys ___ given a workbook.\nA) were  B) are  C) was  D) have been\nAnswer: C — "Each" takes a singular verb ("was").\n\n3. Antonym: The speaker remained *optimistic* despite the delay.\nA) Hopeful  B) Pessimistic  C) Cheerful  D) Confident\nAnswer: B — "Pessimistic" is the opposite of optimistic.'),
  ('jamb', 'Mathematics', '2024', 'JAMB Mathematics · Algebra, Indices & Mensuration',
   E'1. Solve x² - 5x + 6 = 0.\nWorking: (x - 2)(x - 3) = 0 -> x = 2 or 3.\n\n2. Find the circumference of a circle of radius 7 cm (π = 22/7).\nWorking: C = 2πr = 2 × (22/7) × 7 = 44 cm.\n\n3. Simplify log₂(32) - log₂(4).\nWorking: 5 - 2 = 3 (or log₂(32/4) = log₂(8) = 3).'),
  ('jamb', 'Physics', '2024', 'JAMB Physics · Motion, Waves & Electricity',
   E'1. A car starts from rest and accelerates uniformly at 3 m/s² for 6 s. Find the distance covered.\nWorking: s = ut + 1/2 at² = 0 + 0.5 × 3 × 36 = 54 m.\n\n2. A 12 V battery drives 3 A through a resistor. Find its resistance and power.\nWorking: R = V/I = 12/3 = 4 Ω; P = VI = 12 × 3 = 36 W.\n\n3. What is the period of a 50 Hz wave?\nWorking: T = 1/f = 1/50 = 0.02 s.'),
  ('jamb', 'Chemistry', '2024', 'JAMB Chemistry · Moles, Bonding & Gas Laws',
   E'1. Calculate the mass of 0.25 mol of NaOH (Na=23, O=16, H=1).\nWorking: Molar mass = 40 g/mol. Mass = 0.25 × 40 = 10 g.\n\n2. Which gas is evolved when dilute HCl reacts with zinc?\nAnswer: Hydrogen gas (H₂), which burns with a pop sound.\n\n3. State Boyle''s Law.\nAnswer: At constant temperature, the volume of a fixed mass of gas is inversely proportional to its pressure (P₁V₁ = P₂V₂).'),
  ('jamb', 'Biology', '2024', 'JAMB Biology · Cells, Genetics & Ecology',
   E'1. Distinguish between mitosis and meiosis.\nMitosis produces two identical diploid daughter cells for growth and repair; meiosis produces four haploid gametes for sexual reproduction.\n\n2. Name the two stages of photosynthesis.\nLight-dependent stage (in thylakoid membranes) and light-independent/Calvin cycle (in the stroma).\n\n3. If both parents are heterozygous (Aa), what fraction of offspring are expected to be recessive (aa)?\nAnswer: 1/4 (25%).'),
  ('waec', 'Economics', '2024', 'WAEC Economics · Demand, Market & National Income',
   E'1. Distinguish between change in quantity demanded and change in demand.\nA change in quantity demanded is a movement along the same demand curve due to price change; a change in demand shifts the whole curve due to income, tastes, or prices of related goods.\n\n2. Formula for Price Elasticity of Demand (PED):\nPED = (% change in quantity demanded) / (% change in price).\n\n3. List three functions of money:\nMedium of exchange, unit of account (measure of value), store of value.'),
  ('waec', 'Government', '2024', 'WAEC Government · Nigerian Constitutional Milestones',
   E'1. Key dates to remember:\n- 1922 Clifford Constitution: introduced elective principle in Lagos & Calabar.\n- 1954 Lyttleton Constitution: established true federalism in Nigeria.\n- 1960: Independence (1 Oct); 1963: First Republic.\n\n2. Distinguish between a federal and a unitary constitution.\nA federal constitution divides power between national and state governments; a unitary constitution concentrates ultimate authority in the central government.'),
  ('jamb', 'Literature in English', '2024', 'JAMB Literature · Literary Devices & Unseen Prose',
   E'1. Key devices tested frequently:\n- Irony: contrast between expectation and reality.\n- Oxymoron: two opposite words placed side by side (e.g. "bitter sweet").\n- Paradox: a seemingly contradictory statement that reveals truth.\n- Enjambment: continuation of a sentence across poetic lines without punctuation.')
on conflict on constraint prep_past_papers_unique do nothing;
