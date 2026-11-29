-- Completeness audit fixes for school onboarding, school authorities, lecturers, classes,
-- verification, announcements, timetable/assignment sync, live rooms, and class chat membership.

-- ---------------------------------------------------------------------------
-- 1. Normalized academic level matching (100..600, ND1..ND2, HND1..HND2, Postgraduate)
-- ---------------------------------------------------------------------------
create or replace function public.level_digits(p text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when nullif(trim(coalesce(p, '')), '') is null then null
    when lower(trim(p)) ~ '(postgrad|^pg$|^pg\b|masters|msc|phd|mphil)' then 'Postgraduate'
    when lower(replace(trim(p), ' ', '')) ~ '^hnd[12]$' then upper(replace(trim(p), ' ', ''))
    when lower(replace(trim(p), ' ', '')) ~ '^nd[12]$' then upper(replace(trim(p), ' ', ''))
    when nullif(regexp_replace(p, '\D', '', 'g'), '') is not null then regexp_replace(p, '\D', '', 'g')
    else trim(p)
  end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Link academic_tasks to class_assignments so joins/submissions/deletes stay in sync
-- ---------------------------------------------------------------------------
alter table public.academic_tasks
  add column if not exists assignment_id uuid references public.class_assignments(id) on delete cascade;

create unique index if not exists academic_tasks_user_assignment_idx
  on public.academic_tasks (user_id, assignment_id)
  where assignment_id is not null;

create or replace function public.add_class_tasks_for(p_class uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  cls public.class_offerings%rowtype;
begin
  select * into cls from public.class_offerings where id = p_class;
  if not found then return; end if;

  insert into public.academic_tasks (user_id, title, course_code, description, due_at, priority, is_done, assignment_id)
  select p_user,
         a.title,
         cls.course_code,
         coalesce(a.description, ''),
         a.due_at,
         'high',
         exists (
           select 1 from public.class_assignment_submissions sub
           where sub.assignment_id = a.id and sub.student_user_id = p_user
         ),
         a.id
  from public.class_assignments a
  where a.class_id = p_class
    and (a.due_at is null or a.due_at >= now() - interval '14 days')
    and not exists (
      select 1 from public.academic_tasks t
      where t.user_id = p_user
        and (
          t.assignment_id = a.id
          or (t.assignment_id is null
              and t.title = a.title
              and t.course_code is not distinct from cls.course_code
              and t.due_at is not distinct from a.due_at)
        )
    )
  on conflict (user_id, assignment_id) where assignment_id is not null do nothing;
end;
$$;

create or replace function public.push_assignment_to_student_tasks(p_assignment_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.class_assignments%rowtype;
  cls public.class_offerings%rowtype;
  enr record;
  n int := 0;
begin
  select * into a from public.class_assignments where id = p_assignment_id;
  if not found then raise exception 'Assignment not found'; end if;
  if not public.can_manage_class(a.class_id) then raise exception 'Not allowed'; end if;
  select * into cls from public.class_offerings where id = a.class_id;

  for enr in select student_user_id from public.class_enrollments where class_id = a.class_id and status = 'active' loop
    update public.academic_tasks t
       set assignment_id = a.id,
           title = a.title,
           course_code = cls.course_code,
           description = coalesce(a.description, ''),
           due_at = a.due_at,
           updated_at = now()
     where t.user_id = enr.student_user_id
       and (t.assignment_id = a.id
            or (t.assignment_id is null
                and t.title = a.title
                and t.course_code is not distinct from cls.course_code
                and t.due_at is not distinct from a.due_at));

    if not found then
      insert into public.academic_tasks (user_id, title, course_code, description, due_at, priority, is_done, assignment_id)
      values (
        enr.student_user_id,
        a.title,
        cls.course_code,
        coalesce(a.description, ''),
        a.due_at,
        'high',
        false,
        a.id
      )
      on conflict (user_id, assignment_id) where assignment_id is not null do nothing;
    end if;

    begin
      insert into public.notifications (user_id, title, body, link, app_audience, category)
      values (
        enr.student_user_id,
        'New assignment: ' || a.title,
        left(coalesce(nullif(trim(a.description), ''), cls.course_code), 400),
        '/study/assignment/' || a.id,
        'student',
        'school'
      );
    exception when others then
      null;
    end;
    n := n + 1;
  end loop;
  return n;
end;
$$;

create or replace function public.submit_class_assignment(
  p_assignment_id uuid,
  p_body text default null,
  p_file_path text default null,
  p_file_name text default null,
  p_file_url text default null
)
returns public.class_assignment_submissions
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  a public.class_assignments%rowtype;
  existing public.class_assignment_submissions%rowtype;
  res public.class_assignment_submissions%rowtype;
  v_body text := nullif(trim(coalesce(p_body, '')), '');
  v_path text := nullif(trim(coalesce(p_file_path, '')), '');
  v_name text := nullif(trim(coalesce(p_file_name, '')), '');
  v_url text := nullif(trim(coalesce(p_file_url, '')), '');
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into a from public.class_assignments where id = p_assignment_id;
  if not found then raise exception 'Assignment not found'; end if;
  if not public.is_enrolled_in_class(a.class_id) then
    raise exception 'Join this class before handing in work';
  end if;
  if v_body is null and v_path is null and v_url is null then
    raise exception 'Write an answer or attach a file';
  end if;
  if v_path is not null and v_path not like (a.class_id::text || '/submissions/' || a.id::text || '/' || me::text || '/%') then
    raise exception 'Invalid file path';
  end if;
  select * into existing from public.class_assignment_submissions
   where assignment_id = p_assignment_id and student_user_id = me for update;
  if found and existing.graded_at is not null then
    raise exception 'This assignment has already been graded';
  end if;

  insert into public.class_assignment_submissions (
    assignment_id, student_user_id, body, file_path, file_name, file_url, submitted_at, updated_at
  )
  values (
    p_assignment_id, me, v_body, v_path, left(v_name, 200), v_url, now(), now()
  )
  on conflict (assignment_id, student_user_id) do update
    set body = excluded.body,
        file_path = coalesce(excluded.file_path, public.class_assignment_submissions.file_path),
        file_name = case
          when excluded.file_path is not null then excluded.file_name
          else public.class_assignment_submissions.file_name
        end,
        file_url = excluded.file_url,
        submitted_at = now(),
        updated_at = now()
  returning * into res;

  update public.academic_tasks
     set is_done = true, updated_at = now()
   where user_id = me and assignment_id = p_assignment_id;

  return res;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Automatic timetable sync on slot insert/update + class enrollment sync
-- ---------------------------------------------------------------------------
create or replace function public.sync_timetable_slot_to_students()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cls public.class_offerings%rowtype;
  lecturer_name text;
begin
  select * into cls from public.class_offerings where id = new.class_id;
  if not found then return new; end if;

  select coalesce(p.preferred_name, p.full_name, p.first_name, 'Lecturer')
    into lecturer_name
    from public.profiles p
   where p.id = cls.lecturer_user_id;

  if tg_op = 'UPDATE' then
    update public.timetable_entries
       set course_code = cls.course_code,
           course_title = cls.course_title,
           day_of_week = new.day_of_week,
           start_time = new.start_time,
           end_time = new.end_time,
           venue = new.venue,
           lecturer = lecturer_name
     where class_slot_id = new.id;
  end if;

  insert into public.timetable_entries (
    user_id, course_code, course_title, day_of_week, start_time, end_time, venue, lecturer, class_slot_id
  )
  select e.student_user_id,
         cls.course_code,
         cls.course_title,
         new.day_of_week,
         new.start_time,
         new.end_time,
         new.venue,
         lecturer_name,
         new.id
    from public.class_enrollments e
   where e.class_id = new.class_id
     and e.status = 'active'
     and not exists (
       select 1 from public.timetable_entries te
       where te.user_id = e.student_user_id and te.class_slot_id = new.id
     );

  return new;
end;
$$;

drop trigger if exists class_timetable_slots_sync on public.class_timetable_slots;
create trigger class_timetable_slots_sync
  after insert or update on public.class_timetable_slots
  for each row execute function public.sync_timetable_slot_to_students();

create or replace function public.class_room_on_enrollment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cid uuid;
  cls uuid := coalesce(new.class_id, old.class_id);
  uid uuid := coalesce(new.student_user_id, old.student_user_id);
  became_active boolean := (tg_op = 'INSERT' and new.status = 'active')
                        or (tg_op = 'UPDATE' and new.status = 'active' and old.status is distinct from 'active');
begin
  cid := public.class_room_id(cls);

  if tg_op <> 'DELETE' and new.status = 'active' then
    if cid is not null then
      insert into public.conversation_participants (conversation_id, user_id, role, last_read_at)
      values (cid, uid, 'member', now())
      on conflict do nothing;
    end if;
    if became_active then
      perform public.add_class_timetable_for(cls, uid);
      perform public.add_class_tasks_for(cls, uid);
    end if;
  else
    update public.class_staff
       set status = 'ended'
     where class_id = cls
       and user_id = uid
       and role in ('class_rep', 'assistant_rep')
       and status in ('invited', 'active');

    if cid is not null then
      delete from public.conversation_participants cp
       where cp.conversation_id = cid
         and cp.user_id = uid
         and uid is distinct from (select lecturer_user_id from public.class_offerings where id = cls)
         and not exists (
           select 1 from public.class_staff s
            where s.class_id = cls
              and s.user_id = uid
              and s.role in ('co_lecturer', 'ta')
              and s.status = 'active'
         );
    end if;

    delete from public.timetable_entries te
     using public.class_timetable_slots s
     where te.class_slot_id = s.id
       and s.class_id = cls
       and te.user_id = uid;

    delete from public.academic_tasks t
     using public.class_assignments a
     where t.assignment_id = a.id
       and a.class_id = cls
       and t.user_id = uid
       and not coalesce(t.is_done, false);
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Remove student / Leave class / Add teaching staff RPCs
-- ---------------------------------------------------------------------------
create or replace function public.remove_class_student(p_class uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  cls public.class_offerings%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into cls from public.class_offerings where id = p_class;
  if not found then raise exception 'Class not found'; end if;
  if not (public.can_manage_class(p_class) or public.is_staff() or public.is_school_admin_for(cls.institution_id)) then
    raise exception 'Not allowed';
  end if;
  if p_user = cls.lecturer_user_id then
    raise exception 'Cannot remove the lead lecturer';
  end if;

  update public.class_enrollments
     set status = 'removed'
   where class_id = p_class
     and student_user_id = p_user
     and status in ('active', 'invited');

  if not found then
    raise exception 'Student is not enrolled in this class';
  end if;

  perform public._push(
    p_user,
    'Removed from ' || cls.course_code,
    'Your lecturer removed you from ' || cls.course_code || ' · ' || cls.course_title || '.',
    '/study/classes',
    'school'
  );
end;
$$;

create or replace function public.leave_class(p_class uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  enr public.class_enrollments%rowtype;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into enr from public.class_enrollments where class_id = p_class and student_user_id = me;
  if not found then raise exception 'You are not in this class'; end if;
  if enr.status = 'removed' then raise exception 'You were already removed from this class'; end if;
  if enr.source = 'auto' and enr.status = 'active' then
    raise exception 'Auto-enrolled classes come from your department and level.';
  end if;

  delete from public.class_enrollments where id = enr.id;
end;
$$;

create or replace function public.add_class_staff(p_class uuid, p_user uuid, p_role text default 'ta')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  cls public.class_offerings%rowtype;
  v_role text := case when p_role = 'co_lecturer' then 'co_lecturer' else 'ta' end;
  sid uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into cls from public.class_offerings where id = p_class;
  if not found then raise exception 'Class not found'; end if;
  if not (
    cls.lecturer_user_id = me
    or public.is_staff()
    or exists (
      select 1 from public.class_staff s
      where s.class_id = p_class and s.user_id = me and s.role = 'co_lecturer' and s.status = 'active'
    )
  ) then
    raise exception 'Only the lead lecturer or a co-lecturer can manage teaching staff';
  end if;
  if p_user = cls.lecturer_user_id then
    raise exception 'This user is already the lead lecturer';
  end if;
  if exists (select 1 from public.business_profiles bp where bp.owner_user_id = p_user) then
    raise exception 'Business owner accounts cannot be added as teaching staff';
  end if;

  insert into public.class_staff (class_id, user_id, role, status, appointed_by)
  values (p_class, p_user, v_role, 'active', me)
  on conflict (class_id, user_id) do update
    set role = excluded.role,
        status = 'active',
        appointed_by = me,
        responded_at = now()
  returning id into sid;

  perform set_config('campusos.app_audience', 'business', true);
  perform public._push(
    p_user,
    'Added to ' || cls.course_code,
    'You were added as ' || case when v_role = 'co_lecturer' then 'co-lecturer' else 'teaching assistant' end || ' for ' || cls.course_code || ' · ' || cls.course_title || '.',
    '/classes/' || p_class,
    'school'
  );
  perform set_config('campusos.app_audience', '', true);

  return sid;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Fix auto-enroll level matching (no null-student-level wildcard) + school_students
-- ---------------------------------------------------------------------------
create or replace function public.assign_student_classes(p_user uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
  lvl text;
  cls record;
  added int := 0;
  n int;
begin
  select institution_id, campus_id, department_id, year_of_study into m
    from public.campus_memberships
   where user_id = p_user and is_primary
   order by created_at desc limit 1;
  if not found then return 0; end if;
  lvl := public.level_digits(m.year_of_study);

  delete from public.timetable_entries te
   using public.class_timetable_slots s, public.class_enrollments e, public.class_offerings c
   where te.class_slot_id = s.id and s.class_id = e.class_id and te.user_id = p_user
     and e.student_user_id = p_user and e.source = 'auto' and c.id = e.class_id
     and not (c.institution_id = m.institution_id
              and (c.campus_id is null or m.campus_id is null or c.campus_id = m.campus_id)
              and (c.department_id is null or c.department_id = m.department_id)
              and (public.level_digits(c.level) is null or (lvl is not null and public.level_digits(c.level) = lvl)));

  delete from public.class_enrollments e
   using public.class_offerings c
   where e.student_user_id = p_user and e.source = 'auto' and c.id = e.class_id
     and not (c.institution_id = m.institution_id
              and (c.campus_id is null or m.campus_id is null or c.campus_id = m.campus_id)
              and (c.department_id is null or c.department_id = m.department_id)
              and (public.level_digits(c.level) is null or (lvl is not null and public.level_digits(c.level) = lvl)));

  for cls in
    select c.id from public.class_offerings c
     where c.is_active and c.auto_enroll and c.institution_id = m.institution_id
       and (c.campus_id is null or m.campus_id is null or c.campus_id = m.campus_id)
       and (c.department_id is null or c.department_id = m.department_id)
       and (public.level_digits(c.level) is null or (lvl is not null and public.level_digits(c.level) = lvl))
       and c.lecturer_user_id is distinct from p_user
  loop
    insert into public.class_enrollments (class_id, student_user_id, status, added_by, source)
    values (cls.id, p_user, 'active', p_user, 'auto')
    on conflict (class_id, student_user_id) do nothing;
    get diagnostics n = row_count;
    if n > 0 then
      added := added + 1;
    end if;
  end loop;
  return added;
end;
$$;

create or replace function public.class_offerings_auto_join()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
  lvl text := public.level_digits(new.level);
begin
  if not (new.is_active and new.auto_enroll) then return new; end if;
  for m in
    select distinct cm.user_id from public.campus_memberships cm
     where cm.is_primary and cm.institution_id = new.institution_id
       and (new.campus_id is null or cm.campus_id is null or cm.campus_id = new.campus_id)
       and (new.department_id is null or cm.department_id = new.department_id)
       and (lvl is null or (public.level_digits(cm.year_of_study) is not null and public.level_digits(cm.year_of_study) = lvl))
       and cm.user_id <> new.lecturer_user_id
  loop
    insert into public.class_enrollments (class_id, student_user_id, status, added_by, source)
    values (new.id, m.user_id, 'active', new.lecturer_user_id, 'auto')
    on conflict (class_id, student_user_id) do nothing;
  end loop;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Verification & complete_admission domain / school-switch fixes
-- ---------------------------------------------------------------------------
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
set search_path = public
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

create or replace function public.mark_student_verified(
  p_user_id uuid,
  p_method text,
  p_verified_by uuid,
  p_evidence_path text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_method text;
  v_inst uuid;
  v_email text;
begin
  if me is null then raise exception 'Not authenticated'; end if;

  if p_user_id is distinct from me then
    if not (
      public.has_role('admin'::public.app_role)
      or public.has_role('moderator'::public.app_role)
      or public.is_staff()
      or public.can_review_student_verification(p_user_id)
      or exists (
        select 1 from public.lecturer_profiles lp
        join public.campus_memberships cm on cm.institution_id = lp.institution_id
        where lp.user_id = me and lp.status = 'approved' and cm.user_id = p_user_id
      )
      or exists (
        select 1 from public.lecturer_profiles lp
        join public.student_enrollments se on se.institution_id = lp.institution_id
        where lp.user_id = me and lp.status = 'approved' and se.user_id = p_user_id
      )
      or exists (
        select 1 from public.class_enrollments ce
        where ce.student_user_id = p_user_id
          and public.can_manage_class(ce.class_id)
      )
    ) then
      raise exception 'Not allowed to verify this user';
    end if;
  else
    if coalesce(p_method, '') <> 'school_email' then
      raise exception 'Self-verify only allowed with school_email';
    end if;
    select school_email into v_email from public.student_profiles where user_id = me;
    select institution_id into v_inst
      from public.campus_memberships
     where user_id = me and is_primary
     order by created_at desc limit 1;

    if nullif(trim(coalesce(v_email, '')), '') is null then
      raise exception 'Save a valid school email first';
    end if;
    if v_inst is not null then
      if not public.school_email_domain_allowed(v_inst, v_email) then
        raise exception 'Email domain is not allowed for your school';
      end if;
    elsif not exists (
      select 1 from public.institutions i
      where i.is_active and public.school_email_domain_allowed(i.id, v_email)
    ) then
      raise exception 'Email domain is not registered for an active school';
    end if;
  end if;

  v_method := case
    when coalesce(p_method, '') in ('school_email', 'document', 'manual', 'integration') then p_method
    when p_method in ('id_document', 'drivers_license', 'nin', 'voters_card', 'student_id') then 'document'
    when p_method = 'institution_invite' then 'manual'
    else 'manual'
  end;

  update public.student_enrollments
  set verification_status = 'verified', verified_by = coalesce(p_verified_by, me), verified_at = now()
  where user_id = p_user_id and is_primary = true;

  update public.student_profiles
  set verification_level = 'verified', updated_at = now()
  where user_id = p_user_id;

  update public.student_verifications
  set status = 'approved',
      reviewed_at = now(),
      reviewed_by = coalesce(p_verified_by, me),
      verified_by = coalesce(p_verified_by, me),
      review_note = coalesce(review_note, 'Verified')
  where user_id = p_user_id and status = 'pending';

  insert into public.student_verifications (user_id, method, status, evidence_path, verified_by, reviewed_by, reviewed_at)
  values (p_user_id, v_method, 'approved', p_evidence_path, coalesce(p_verified_by, me), coalesce(p_verified_by, me), now());
end;
$$;

create or replace function public.review_student_id_verification(
  p_verification_id uuid,
  p_approve boolean,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  select user_id into v_user from public.student_verifications where id = p_verification_id for update;
  if v_user is null then raise exception 'Verification not found'; end if;

  if not (public.can_review_student_verification(v_user) or auth.role() = 'service_role') then
    raise exception 'Not allowed to review verifications for this student';
  end if;

  if p_approve then
    update public.student_verifications
       set status = 'approved',
           review_note = p_note,
           reviewed_by = auth.uid(),
           reviewed_at = now(),
           verified_by = auth.uid()
     where id = p_verification_id;

    update public.student_verifications
       set status = 'approved',
           reviewed_by = auth.uid(),
           reviewed_at = now(),
           verified_by = auth.uid()
     where user_id = v_user and status = 'pending' and id <> p_verification_id;

    update public.student_enrollments
       set verification_status = 'verified',
           verified_by = auth.uid(),
           verified_at = now()
     where user_id = v_user and is_primary = true;

    update public.student_profiles
       set verification_level = 'verified',
           updated_at = now()
     where user_id = v_user;
  else
    update public.student_verifications
       set status = 'rejected',
           review_note = p_note,
           reviewed_by = auth.uid(),
           reviewed_at = now()
     where id = p_verification_id;
  end if;
end;
$$;

create or replace function public.notify_student_id_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status <> 'pending' or new.method not in ('document', 'integration') then
    return new;
  end if;
  insert into public.notifications (user_id, title, body, link, app_audience, category)
  select sap.user_id,
         'Student ID to review',
         case when new.method = 'integration'
           then 'An automatic ID check needs manual review.'
           else 'A student sent an ID for verification.' end,
         '/school/verifications',
         'business',
         'school'
    from public.campus_memberships cm
    join public.school_authority_profiles sap on sap.institution_id = cm.institution_id
   where cm.user_id = new.user_id and cm.is_primary;
  return new;
end;
$$;

create or replace function public.notify_verification_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  if new.status not in ('approved', 'rejected') then
    return new;
  end if;
  perform set_config('campusos.app_audience', 'student', true);
  perform public._push(
    new.user_id,
    case
      when new.status = 'approved' then 'Student ID verified'
      else 'Student ID not verified'
    end,
    coalesce(nullif(trim(new.review_note), ''), 'Open Verify student ID for details.'),
    '/verify',
    'school'
  );
  perform set_config('campusos.app_audience', '', true);
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Notifications, deep links, announcements fan-out & live room join gating
-- ---------------------------------------------------------------------------
create or replace function public.notification_category_for(p_link text, p_title text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_link is null then 'general'
    when p_link ~ '^/(billing|wallet|payment-security|orders|market-orders|listings/orders|listings/market-orders|payments|requests|receipt|apartment|my-room|tenancies|payouts)' then 'money'
    when p_link ~ '^/(study/(class|classes|exams|assignment|assignments|planner|timetable|announcements)|school|roles|meetings|verify|announcements|classes)' then 'school'
    when p_link ~ '^/(study/groups|rooms|community)' then 'rooms'
    when p_link ~ '^/(post|feed|people|profile/)' then 'mentions'
    when p_title like 'Campus announcement:%' then 'school'
    else 'general'
  end
$$;

create or replace function public.notify_school_announcement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.audience in ('all', 'students') then
    insert into public.notifications (user_id, title, body, link, app_audience, category)
    select distinct cm.user_id,
           'Campus announcement: ' || new.title,
           left(coalesce(case when new.author_label is not null then new.author_label || ': ' else '' end, '') || coalesce(new.body, ''), 300),
           '/study/announcements',
           'student',
           'school'
      from public.campus_memberships cm
     where cm.institution_id = new.institution_id
       and cm.user_id is distinct from new.author_user_id
       and (
         new.scope = 'school'
         or (new.scope = 'department' and cm.department_id = new.scope_id)
         or (new.scope = 'faculty' and exists (
               select 1 from public.departments d where d.id = cm.department_id and d.faculty_id = new.scope_id))
       );
  end if;

  if new.audience in ('all', 'lecturers') then
    insert into public.notifications (user_id, title, body, link, app_audience, category)
    select distinct lp.user_id,
           'School announcement: ' || new.title,
           left(coalesce(case when new.author_label is not null then new.author_label || ': ' else '' end, '') || coalesce(new.body, ''), 300),
           '/announcements',
           'business',
           'school'
      from public.lecturer_profiles lp
     where lp.institution_id = new.institution_id
       and lp.status = 'approved'
       and lp.user_id is distinct from new.author_user_id
       and (
         new.scope = 'school'
         or (new.scope = 'department' and lp.department_id = new.scope_id)
         or (new.scope = 'faculty' and exists (
               select 1 from public.departments d where d.id = lp.department_id and d.faculty_id = new.scope_id))
       );
  end if;
  return new;
end;
$$;

create or replace function public.notify_meeting_scheduled()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('campusos.app_audience', 'student', true);
  perform public._push(
    new.student_user_id,
    'Meeting scheduled',
    coalesce(new.title, 'Meeting with your lecturer') || ' · ' ||
      to_char(new.scheduled_at at time zone 'Africa/Lagos', 'Dy DD Mon, HH24:MI'),
    '/meetings',
    'school'
  );
  perform set_config('campusos.app_audience', '', true);
  return new;
end;
$$;

create or replace function public.notify_live_class_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  code text;
begin
  if new.status = 'live' and old.status is distinct from 'live' then
    select course_code into code from public.class_offerings where id = new.class_id;
    insert into public.notifications (user_id, title, body, link, app_audience, category)
    select e.student_user_id,
           'Live now · ' || coalesce(code, new.title),
           new.title || ' has started. Tap to join.',
           '/study/class/' || new.class_id,
           'student',
           'school'
      from public.class_enrollments e
     where e.class_id = new.class_id
       and coalesce(e.status, 'active') = 'active'
       and e.student_user_id is distinct from new.created_by
       and public.wants_alert(e.student_user_id, 'lecture_alerts');
  end if;
  return new;
end;
$$;

drop trigger if exists class_live_sessions_status_notify on public.class_live_sessions;
create trigger class_live_sessions_status_notify
  after update of status on public.class_live_sessions
  for each row execute function public.notify_live_class_status();

create or replace function public.respond_role_invite(p_kind text, p_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  o public.student_offices%rowtype;
  s public.class_staff%rowtype;
  who text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select coalesce(nullif(trim(preferred_name), ''), nullif(trim(full_name), '')) into who from public.profiles where id = me;
  who := coalesce(who, 'A student');

  if p_kind = 'office' then
    select * into o from public.student_offices where id = p_id and user_id = me and status = 'invited';
    if not found then raise exception 'This invitation is no longer open'; end if;
    if p_accept then
      if o.office <> 'custom' then
        update public.student_offices set status = 'ended', ended_at = now()
         where institution_id = o.institution_id and office = o.office and scope = o.scope
           and scope_id is not distinct from o.scope_id and status = 'active' and id <> o.id;
      end if;
      update public.student_offices set status = 'active', responded_at = now(), term_starts_on = current_date where id = o.id;
    else
      update public.student_offices set status = 'declined', responded_at = now() where id = o.id;
    end if;
    if o.appointed_by is not null then
      insert into public.notifications (user_id, title, body, link, app_audience, category)
      values (o.appointed_by,
              who || case when p_accept then ' accepted ' else ' declined ' end || o.title,
              coalesce(o.scope_label, 'Whole school'),
              '/school/leaders',
              'business',
              'school');
    end if;

  elsif p_kind = 'class_rep' then
    select * into s from public.class_staff
     where id = p_id and user_id = me and status = 'invited' and role in ('class_rep', 'assistant_rep');
    if not found then raise exception 'This invitation is no longer open'; end if;
    if p_accept then
      update public.class_staff set status = 'ended'
       where class_id = s.class_id and role = s.role and status = 'active' and id <> s.id;
      update public.class_staff set status = 'active', responded_at = now() where id = s.id;
    else
      update public.class_staff set status = 'declined', responded_at = now() where id = s.id;
    end if;
    if s.appointed_by is not null then
      insert into public.notifications (user_id, title, body, link, app_audience, category)
      select s.appointed_by,
             who || case when p_accept then ' accepted' else ' declined' end || ' the class rep role',
             c.course_code || ' · ' || c.course_title,
             '/classes/' || s.class_id,
             'business',
             'school'
        from public.class_offerings c where c.id = s.class_id;
    end if;
  else
    raise exception 'Unknown role';
  end if;
end;
$$;

create or replace function public.school_new_students_digest()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  for r in
    with fresh as (
      select cm.institution_id, coalesce(d.name, nullif(trim(cm.department), ''), 'No department yet') dept, count(distinct cm.user_id) n
        from public.campus_memberships cm
        left join public.departments d on d.id = cm.department_id
       where cm.created_at > now() - interval '24 hours'
         and not exists (select 1 from public.lecturer_profiles lp where lp.user_id = cm.user_id)
       group by 1, 2
    ),
    per_school as (
      select institution_id, sum(n)::int total,
             string_agg(n || ' ' || dept, ', ' order by n desc) parts
        from fresh group by 1
    )
    select ps.*, sa.user_id
      from per_school ps
      join public.school_authority_profiles sa on sa.institution_id = ps.institution_id
  loop
    insert into public.notifications (user_id, title, body, link, app_audience, category)
    values (r.user_id,
            r.total || ' new student' || case when r.total = 1 then '' else 's' end || ' joined today',
            left(r.parts, 300),
            '/school/students',
            'business',
            'school');
  end loop;
end;
$$;

create or replace function public.can_join_live_room(p_room text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_class uuid;
  v_room uuid;
begin
  if me is null or coalesce(trim(p_room), '') = '' then return jsonb_build_object('ok', false); end if;
  select class_id into v_class
    from public.class_live_sessions
   where room_name = p_room and status in ('scheduled', 'live')
   limit 1;
  if found then
    return jsonb_build_object(
      'ok', public.can_manage_class(v_class) or public.is_enrolled_in_class(v_class) or public.is_class_rep(v_class),
      'host', public.can_manage_class(v_class)
    );
  end if;
  if exists (select 1 from public.staff_student_meetings m where m.room_name = p_room and m.status in ('scheduled', 'live')) then
    return jsonb_build_object(
      'ok', exists (select 1 from public.staff_student_meetings m where m.room_name = p_room and m.status in ('scheduled', 'live') and me in (m.lecturer_user_id, m.student_user_id)),
      'host', exists (select 1 from public.staff_student_meetings m where m.room_name = p_room and m.status in ('scheduled', 'live') and m.lecturer_user_id = me)
    );
  end if;
  select room_id into v_room from public.room_sessions where room_name = p_room and status in ('scheduled', 'live') limit 1;
  if found then
    return jsonb_build_object('ok', public.is_room_member(v_room, me) or public.can_manage_room(v_room), 'host', public.can_manage_room(v_room));
  end if;
  return jsonb_build_object('ok', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Single account type & school authority onboarding guards
-- ---------------------------------------------------------------------------
create or replace function public.admin_register_school_authority(
  inst_id uuid,
  authority_email text,
  authority_full_name text,
  domains text[] default '{}'::text[],
  authority_title text default 'School Administrator'::text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  auth_user_id uuid;
  dom text;
begin
  if not public.is_staff() then
    raise exception 'Only CampusOS staff can register school authorities';
  end if;
  if not exists (select 1 from public.institutions i where i.id = inst_id and i.is_active) then
    raise exception 'School not found or inactive';
  end if;

  select id into auth_user_id from auth.users where lower(email) = lower(trim(coalesce(authority_email, ''))) limit 1;
  if auth_user_id is null then
    raise exception 'No account found for %. Ask the authority to sign up on the portal first, then retry.', authority_email;
  end if;

  if exists (select 1 from public.business_profiles bp where bp.owner_user_id = auth_user_id)
     or exists (select 1 from public.business_applications ba where ba.user_id = auth_user_id and ba.status <> 'rejected') then
    raise exception 'This email belongs to a business owner account. Use a separate account for school authority access.';
  end if;
  if exists (select 1 from public.lecturer_profiles lp where lp.user_id = auth_user_id)
     or exists (select 1 from public.lecturer_applications la where la.user_id = auth_user_id and la.status <> 'rejected') then
    raise exception 'This email belongs to a lecturer account. Use a separate account for school authority access.';
  end if;

  insert into public.profiles (id, full_name)
  values (auth_user_id, nullif(trim(authority_full_name), ''))
  on conflict (id) do update set full_name = coalesce(excluded.full_name, public.profiles.full_name);

  insert into public.user_roles (user_id, role)
  values (auth_user_id, 'school_admin'::public.app_role)
  on conflict (user_id, role) do nothing;

  insert into public.school_authority_profiles (user_id, institution_id, title, is_primary)
  values (auth_user_id, inst_id, authority_title, true)
  on conflict (user_id, institution_id) do update set title = excluded.title;

  foreach dom in array coalesce(domains, '{}') loop
    if nullif(trim(dom), '') is not null then
      insert into public.institution_email_domains (institution_id, domain)
      values (inst_id, lower(trim(dom)))
      on conflict (institution_id, domain) do nothing;
      update public.institutions set email_domain = lower(trim(dom))
      where id = inst_id and email_domain is null;
    end if;
  end loop;

  return auth_user_id;
end;
$$;

create or replace function public.enforce_single_account_type_lecturer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_dashboard_session() then return new; end if;
  if exists (select 1 from public.business_profiles bp where bp.owner_user_id = new.user_id)
     or exists (select 1 from public.business_applications ba where ba.user_id = new.user_id and ba.status <> 'rejected') then
    raise exception 'Business accounts cannot also be lecturers. Use another email.';
  end if;
  if exists (select 1 from public.school_authority_profiles sa where sa.user_id = new.user_id)
     or exists (select 1 from public.school_access_requests sr where sr.user_id = new.user_id and sr.status in ('pending', 'approved')) then
    raise exception 'School authority accounts cannot also be lecturers. Use another email.';
  end if;
  return new;
end;
$$;

create or replace function public.submit_lecturer_application(
  inst_id uuid,
  dept_id uuid,
  campus_id_input uuid,
  full_name text,
  personal_email text,
  school_email text,
  staff_title text default null,
  note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  app_id uuid;
begin
  if me is null then
    raise exception 'Not authenticated';
  end if;
  if exists (select 1 from public.business_profiles bp where bp.owner_user_id = me)
     or exists (select 1 from public.business_applications ba where ba.user_id = me and ba.status <> 'rejected') then
    raise exception 'Business accounts cannot also apply as lecturers. Use another email.';
  end if;
  if exists (select 1 from public.school_authority_profiles sa where sa.user_id = me)
     or exists (select 1 from public.school_access_requests sr where sr.user_id = me and sr.status in ('pending', 'approved')) then
    raise exception 'School authority accounts cannot also apply as lecturers. Use another email.';
  end if;
  if not exists (select 1 from public.institutions i where i.id = inst_id and i.is_active) then
    raise exception 'School is not registered or inactive on CampusOS';
  end if;
  if not public.school_email_domain_allowed(inst_id, school_email) then
    raise exception 'School email domain is not allowed for this institution';
  end if;

  insert into public.lecturer_applications (
    user_id, institution_id, department_id, campus_id,
    full_name, personal_email, school_email, staff_title, note, status
  ) values (
    me, inst_id, dept_id, campus_id_input,
    trim(full_name), lower(trim(personal_email)), lower(trim(school_email)),
    nullif(trim(staff_title), ''), nullif(trim(note), ''), 'pending'
  ) returning id into app_id;

  insert into public.lecturer_profiles (
    user_id, institution_id, department_id, campus_id, school_email, status, staff_title
  ) values (
    me, inst_id, dept_id, campus_id_input, lower(trim(school_email)), 'pending', nullif(trim(staff_title), '')
  )
  on conflict (user_id) do update set
    institution_id = excluded.institution_id,
    department_id = excluded.department_id,
    campus_id = excluded.campus_id,
    school_email = excluded.school_email,
    status = 'pending',
    staff_title = excluded.staff_title,
    updated_at = now();

  return app_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. RLS policy alignments across faculties, announcements, classes, submissions & attempts
-- ---------------------------------------------------------------------------
create or replace function public.is_class_lead(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_staff()
    or exists (select 1 from public.class_offerings c where c.id = p_class_id and c.lecturer_user_id = auth.uid())
    or exists (
      select 1 from public.class_staff s
      where s.class_id = p_class_id and s.user_id = auth.uid()
        and s.role = 'co_lecturer' and s.status = 'active'
    );
$$;

create or replace function public.has_class_invite(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.class_enrollments e
    where e.class_id = p_class_id
      and e.student_user_id = auth.uid()
      and e.status = 'invited'
  );
$$;

drop policy if exists "faculties school admin write" on public.faculties;
create policy "faculties school admin write"
  on public.faculties
  for all
  to authenticated
  using (public.is_school_admin_for(institution_id))
  with check (public.is_school_admin_for(institution_id));

drop policy if exists "school_ann_read" on public.school_announcements;
create policy "school_ann_read"
  on public.school_announcements
  for select
  to authenticated
  using (
    public.is_staff()
    or public.is_school_admin_for(institution_id)
    or author_user_id = auth.uid()
    or (
      audience in ('all', 'lecturers')
      and exists (
        select 1 from public.lecturer_profiles lp
         where lp.user_id = auth.uid()
           and lp.institution_id = school_announcements.institution_id
           and lp.status = 'approved'
           and (
             school_announcements.scope = 'school'
             or (school_announcements.scope = 'department' and lp.department_id = school_announcements.scope_id)
             or (school_announcements.scope = 'faculty' and exists (
                   select 1 from public.departments d where d.id = lp.department_id and d.faculty_id = school_announcements.scope_id))
           )
      )
    )
    or (
      audience in ('all', 'students')
      and exists (
        select 1 from public.campus_memberships cm
         where cm.user_id = auth.uid()
           and cm.institution_id = school_announcements.institution_id
           and (
             school_announcements.scope = 'school'
             or (school_announcements.scope = 'department' and cm.department_id = school_announcements.scope_id)
             or (school_announcements.scope = 'faculty' and exists (
                   select 1 from public.departments d where d.id = cm.department_id and d.faculty_id = school_announcements.scope_id))
           )
      )
    )
  );

drop policy if exists "classes read" on public.class_offerings;
create policy "classes read"
  on public.class_offerings
  for select
  to authenticated
  using (
    lecturer_user_id = auth.uid()
    or public.is_staff()
    or public.is_school_admin_for(institution_id)
    or public.is_enrolled_in_class(id)
    or public.can_manage_class(id)
    or public.has_class_invite(id)
  );

drop policy if exists "classes lecturer write" on public.class_offerings;
drop policy if exists "classes lecturer insert" on public.class_offerings;
drop policy if exists "classes lecturer update" on public.class_offerings;
drop policy if exists "classes lecturer delete" on public.class_offerings;

create policy "classes lecturer insert"
  on public.class_offerings
  for insert
  to authenticated
  with check ((lecturer_user_id = auth.uid() and public.is_approved_lecturer()) or public.is_staff());

create policy "classes lecturer update"
  on public.class_offerings
  for update
  to authenticated
  using (public.is_class_lead(id))
  with check (public.is_class_lead(id));

create policy "classes lecturer delete"
  on public.class_offerings
  for delete
  to authenticated
  using (lecturer_user_id = auth.uid() or public.is_staff());

create or replace function public.guard_class_offering_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_staff() or old.lecturer_user_id = auth.uid() then
    return new;
  end if;
  if new.lecturer_user_id is distinct from old.lecturer_user_id or new.institution_id is distinct from old.institution_id then
    raise exception 'Only the lead lecturer can change class ownership or institution';
  end if;
  return new;
end;
$$;

drop trigger if exists class_offerings_owner_guard on public.class_offerings;
create trigger class_offerings_owner_guard
  before update on public.class_offerings
  for each row execute function public.guard_class_offering_owner();

drop policy if exists "class_staff_write" on public.class_staff;
create policy "class_staff_write"
  on public.class_staff
  for all
  to authenticated
  using (public.is_class_lead(class_id) and role in ('co_lecturer', 'ta'))
  with check (public.is_class_lead(class_id) and role in ('co_lecturer', 'ta'));

drop policy if exists "class_live_read" on public.class_live_sessions;
create policy "class_live_read"
  on public.class_live_sessions
  for select
  to authenticated
  using (public.can_manage_class(class_id) or public.is_enrolled_in_class(class_id) or public.is_class_rep(class_id));

drop policy if exists "class_submissions_rw" on public.class_assignment_submissions;
drop policy if exists "class_submissions_student_select" on public.class_assignment_submissions;
drop policy if exists "class_submissions_staff_write" on public.class_assignment_submissions;

create policy "class_submissions_student_select"
  on public.class_assignment_submissions
  for select
  to authenticated
  using (
    student_user_id = auth.uid()
    or exists (
      select 1 from public.class_assignments a
       where a.id = class_assignment_submissions.assignment_id and public.can_manage_class(a.class_id)
    )
  );

create policy "class_submissions_staff_write"
  on public.class_assignment_submissions
  for all
  to authenticated
  using (
    exists (
      select 1 from public.class_assignments a
       where a.id = class_assignment_submissions.assignment_id and public.can_manage_class(a.class_id)
    )
  )
  with check (
    exists (
      select 1 from public.class_assignments a
       where a.id = class_assignment_submissions.assignment_id and public.can_manage_class(a.class_id)
    )
  );

drop policy if exists "class_attendance_attempts_read" on public.class_attendance_attempts;
create policy "class_attendance_attempts_read"
  on public.class_attendance_attempts
  for select
  to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.class_attendance_sessions s
       where s.id = class_attendance_attempts.session_id and public.can_manage_class(s.class_id)
    )
  );

-- ---------------------------------------------------------------------------
-- 10. Lock down execute privileges on RPCs and trigger functions
-- ---------------------------------------------------------------------------
revoke execute on function public.is_class_lead(uuid) from public, anon;
grant execute on function public.is_class_lead(uuid) to authenticated, service_role;

revoke execute on function public.has_class_invite(uuid) from public, anon;
grant execute on function public.has_class_invite(uuid) to authenticated, service_role;

revoke execute on function public.school_new_students_digest() from public, anon, authenticated;
grant execute on function public.school_new_students_digest() to service_role;

revoke execute on function public.add_class_tasks_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.add_class_tasks_for(uuid, uuid) to service_role;

revoke execute on function public.remove_class_student(uuid, uuid) from public, anon;
grant execute on function public.remove_class_student(uuid, uuid) to authenticated, service_role;

revoke execute on function public.leave_class(uuid) from public, anon;
grant execute on function public.leave_class(uuid) to authenticated, service_role;

revoke execute on function public.add_class_staff(uuid, uuid, text) from public, anon;
grant execute on function public.add_class_staff(uuid, uuid, text) to authenticated, service_role;

revoke execute on function public.mark_student_verified(uuid, text, uuid, text) from public, anon;
grant execute on function public.mark_student_verified(uuid, text, uuid, text) to authenticated, service_role;

revoke execute on function public.review_student_id_verification(uuid, boolean, text) from public, anon;
grant execute on function public.review_student_id_verification(uuid, boolean, text) to authenticated, service_role;

revoke execute on function public.complete_admission(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.complete_admission(uuid, uuid, uuid, text, text) to authenticated, service_role;

revoke execute on function public.can_join_live_room(text) from public, anon;
grant execute on function public.can_join_live_room(text) to authenticated, service_role;

revoke execute on function public.respond_role_invite(text, uuid, boolean) from public, anon;
grant execute on function public.respond_role_invite(text, uuid, boolean) to authenticated, service_role;

revoke execute on function public.submit_class_assignment(uuid, text, text, text, text) from public, anon;
grant execute on function public.submit_class_assignment(uuid, text, text, text, text) to authenticated, service_role;

revoke execute on function public.push_assignment_to_student_tasks(uuid) from public, anon;
grant execute on function public.push_assignment_to_student_tasks(uuid) to authenticated, service_role;

revoke execute on function public.admin_register_school_authority(uuid, text, text, text[], text) from public, anon;
grant execute on function public.admin_register_school_authority(uuid, text, text, text[], text) to authenticated, service_role;

revoke execute on function public.submit_lecturer_application(uuid, uuid, uuid, text, text, text, text, text) from public, anon;
grant execute on function public.submit_lecturer_application(uuid, uuid, uuid, text, text, text, text, text) to authenticated, service_role;

revoke execute on function public.sync_timetable_slot_to_students() from public, anon, authenticated;
revoke execute on function public.class_room_on_enrollment() from public, anon, authenticated;
revoke execute on function public.notify_student_id_submitted() from public, anon, authenticated;
revoke execute on function public.notify_verification_status() from public, anon, authenticated;
revoke execute on function public.notify_school_announcement() from public, anon, authenticated;
revoke execute on function public.notify_meeting_scheduled() from public, anon, authenticated;
revoke execute on function public.notify_live_class_status() from public, anon, authenticated;
revoke execute on function public.enforce_single_account_type_lecturer() from public, anon, authenticated;
revoke execute on function public.guard_class_offering_owner() from public, anon, authenticated;
