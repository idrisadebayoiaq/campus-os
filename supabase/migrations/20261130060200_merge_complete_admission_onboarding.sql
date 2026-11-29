-- Merge onboarding_progress task transition into complete_admission while preserving school email verification from in_school_completeness.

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
  user_email text;
  user_confirmed boolean := false;
  email_matches boolean := false;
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

  select u.email, (u.email_confirmed_at is not null or u.confirmed_at is not null)
    into user_email, user_confirmed
    from auth.users u
   where u.id = me;

  email_matches := user_confirmed
    and user_email is not null
    and public.school_email_domain_allowed(p_institution, user_email);

  select case
    when exists (
      select 1 from public.student_enrollments e
      where e.user_id = me and e.institution_id = p_institution and e.verification_status = 'verified'
    ) then 'verified'
    when email_matches then 'verified'
    when exists (
      select 1 from public.student_verifications sv
      where sv.user_id = me and sv.method = 'integration' and sv.status = 'approved'
    ) then 'verified'
    else 'unverified'
  end into init_status;

  perform set_config('app.kind_change', '1', true);
  insert into public.student_profiles (user_id, kind, student_status, academic_level, department_name, faculty_name, school_email, verification_level, updated_at)
  values (
    me,
    'enrolled',
    'current',
    lvl,
    dept_name,
    fac_name,
    case when email_matches then lower(trim(user_email)) else null end,
    case when init_status = 'verified' then 'verified' else 'basic' end,
    now()
  )
  on conflict (user_id) do update set
    kind = 'enrolled',
    student_status = case when public.student_profiles.kind = 'exam_prep' then 'fresher' else public.student_profiles.student_status end,
    academic_level = coalesce(excluded.academic_level, public.student_profiles.academic_level),
    department_name = coalesce(excluded.department_name, public.student_profiles.department_name),
    faculty_name = coalesce(excluded.faculty_name, public.student_profiles.faculty_name),
    school_email = coalesce(excluded.school_email, public.student_profiles.school_email),
    verification_level = case when init_status = 'verified' then 'verified' else 'basic' end,
    updated_at = now();

  if email_matches and not exists (
    select 1 from public.student_verifications sv
    where sv.user_id = me and sv.method = 'school_email' and sv.status = 'approved'
  ) then
    insert into public.student_verifications (user_id, method, status, verified_by, reviewed_at, review_note)
    values (me, 'school_email', 'approved', me, now(), 'Verified from school signup email');
  end if;

  update public.campus_memberships set is_primary = false where user_id = me and campus_id <> p_campus;
  insert into public.campus_memberships (user_id, institution_id, campus_id, department, department_id, year_of_study, is_primary)
  values (me, p_institution, p_campus, dept_name, dept, lvl, true)
  on conflict (user_id, campus_id) do update set
    institution_id = excluded.institution_id,
    department = coalesce(excluded.department, public.campus_memberships.department),
    department_id = coalesce(excluded.department_id, public.campus_memberships.department_id),
    year_of_study = coalesce(excluded.year_of_study, public.campus_memberships.year_of_study),
    is_primary = true;

  update public.student_enrollments set is_primary = false where user_id = me and (institution_id <> p_institution or campus_id <> p_campus);
  insert into public.student_enrollments (user_id, institution_id, campus_id, department_id, is_primary, verification_status, verified_at, verified_by)
  values (
    me,
    p_institution,
    p_campus,
    dept,
    true,
    init_status,
    case when init_status = 'verified' then now() else null end,
    case when init_status = 'verified' then me else null end
  )
  on conflict (user_id, institution_id, campus_id) do update set
    department_id = coalesce(excluded.department_id, public.student_enrollments.department_id),
    is_primary = true,
    verification_status = case when public.student_enrollments.verification_status = 'verified' or init_status = 'verified' then 'verified' else 'unverified' end,
    verified_at = coalesce(public.student_enrollments.verified_at, excluded.verified_at),
    verified_by = coalesce(public.student_enrollments.verified_by, excluded.verified_by);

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
    insert into public.notifications (user_id, title, body, link, app_audience, category)
    values (me, 'Welcome to your school',
            case when added > 0 then added || ' class' || case when added = 1 then '' else 'es' end || ' from your department were added.'
                 else 'Your courses, timetable and CGPA tools are ready.' end,
            '/study/classes', 'student', 'school');
  elsif added > 0 then
    insert into public.notifications (user_id, title, body, link, app_audience, category)
    values (me, 'Your classes are ready',
            added || ' class' || case when added = 1 then '' else 'es' end || ' from your department were added.',
            '/study/classes', 'student', 'school');
  end if;

  return json_build_object('classes_added', added, 'department_id', dept, 'switched', coalesce(was_prep, false), 'verified', init_status = 'verified');
end;
$$;

revoke execute on function public.complete_admission(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.complete_admission(uuid, uuid, uuid, text, text) to authenticated, service_role;
