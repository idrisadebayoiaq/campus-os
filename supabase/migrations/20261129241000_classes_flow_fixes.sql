-- Classes: fixes found while auditing join-by-code, attendance, announcements and assignments.
--  * RLS: students could delete their own attendance records and grades, and grade their own assignment
--    submissions (score / graded_at). Anyone could edit office hours that had no class.
--  * Join with code on an approval-only class left students stuck: nobody was told and there was no way to approve.
--    Lecturers now get an alert and can approve or decline (class_join_requests / respond_class_join).
--  * Lecturers / co-lecturers can no longer enrol themselves as students; removed students cannot rejoin by code.
--  * Alert links: "attendance is open" opens the class page; "new submission" opens the class in the portal
--    (there is no /lecturer page); "graded" opens Classes.
--  * class_overview returns the class chat id so students can open the chat (and call) from the class page.
--  * can_join_live_room: the live page only hands out a call token to people who belong to that class,
--    meeting or room session.

-- ---------------------------------------------------------------- RLS
drop policy if exists att_rec_all on public.class_attendance_records;
drop policy if exists att_rec_read on public.class_attendance_records;
drop policy if exists att_rec_write on public.class_attendance_records;
create policy att_rec_read on public.class_attendance_records for select to authenticated
  using (student_user_id = auth.uid() or exists (
    select 1 from public.class_attendance_sessions s where s.id = class_attendance_records.session_id and public.can_manage_class(s.class_id)));
create policy att_rec_write on public.class_attendance_records for all to authenticated
  using (exists (select 1 from public.class_attendance_sessions s where s.id = class_attendance_records.session_id and public.can_manage_class(s.class_id)))
  with check (exists (select 1 from public.class_attendance_sessions s where s.id = class_attendance_records.session_id and public.can_manage_class(s.class_id)));

drop policy if exists grades_rw on public.class_grades;
drop policy if exists grades_read on public.class_grades;
drop policy if exists grades_write on public.class_grades;
create policy grades_read on public.class_grades for select to authenticated
  using (student_user_id = auth.uid() or public.can_manage_class(class_id));
create policy grades_write on public.class_grades for all to authenticated
  using (public.can_manage_class(class_id))
  with check (public.can_manage_class(class_id));

drop policy if exists office_hours_rw on public.class_office_hours;
create policy office_hours_rw on public.class_office_hours for all to authenticated
  using (lecturer_user_id = auth.uid() or public.is_staff() or (class_id is not null and public.can_manage_class(class_id)))
  with check (lecturer_user_id = auth.uid() or public.is_staff());

-- Students hand in work; only class staff grade it.
create or replace function public.class_submission_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_class uuid;
  v_manager boolean;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  select class_id into v_class from public.class_assignments where id = coalesce(new.assignment_id, old.assignment_id);
  v_manager := public.can_manage_class(v_class);
  if v_manager then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    if old.graded_at is not null then raise exception 'This work is already graded'; end if;
    return old;
  end if;
  if new.student_user_id is distinct from auth.uid() then raise exception 'You can only hand in your own work'; end if;
  if tg_op = 'INSERT' then
    if not public.is_enrolled_in_class(v_class) then raise exception 'You are not in this class'; end if;
    new.score := null;
    new.graded_at := null;
    new.submitted_at := coalesce(new.submitted_at, now());
  else
    if old.graded_at is not null then raise exception 'This work is already graded'; end if;
    new.assignment_id := old.assignment_id;
    new.score := old.score;
    new.graded_at := old.graded_at;
  end if;
  return new;
end;
$$;
revoke all on function public.class_submission_guard() from public, anon, authenticated;
drop trigger if exists class_submission_guard on public.class_assignment_submissions;
create trigger class_submission_guard before insert or update or delete on public.class_assignment_submissions
  for each row execute function public.class_submission_guard();

-- ---------------------------------------------------------------- Join by code + approvals
create or replace function public.join_class_by_code(p_code text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  cls public.class_offerings%rowtype;
  existing public.class_enrollments%rowtype;
  v_status text;
  v_had boolean;
  my_name text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if trim(coalesce(p_code, '')) = '' then raise exception 'Enter the class code'; end if;
  select * into cls from public.class_offerings
   where upper(join_code) = upper(trim(p_code)) and is_active = true
   limit 1;
  if not found then raise exception 'No open class has that code. Check it with your lecturer.'; end if;
  if cls.lecturer_user_id = me or exists (
    select 1 from public.class_staff s where s.class_id = cls.id and s.user_id = me and s.role in ('co_lecturer', 'ta') and s.status = 'active'
  ) then
    raise exception 'You teach this class';
  end if;
  select * into existing from public.class_enrollments where class_id = cls.id and student_user_id = me;
  v_had := found;
  if v_had and existing.status = 'active' then return cls.id; end if;
  if v_had and existing.status = 'removed' then
    raise exception 'Your lecturer removed you from this class. Ask them to add you back.';
  end if;
  v_status := case when cls.join_approval then 'invited' else 'active' end;
  insert into public.class_enrollments (class_id, student_user_id, status, added_by, source)
  values (cls.id, me, v_status, me, 'code')
  on conflict (class_id, student_user_id) do update
    set status = v_status,
        source = case when public.class_enrollments.source = 'auto' then 'code' else public.class_enrollments.source end;
  if v_status = 'active' then
    perform public.add_class_timetable_for(cls.id, me);
  elsif not v_had or existing.status is distinct from 'invited' then
    select coalesce(nullif(trim(preferred_name), ''), nullif(trim(full_name), ''), 'A student') into my_name from public.profiles where id = me;
    perform set_config('campusos.app_audience', 'business', true);
    perform public.notify_user(cls.lecturer_user_id, 'Join request · ' || cls.course_code, my_name || ' wants to join ' || cls.course_code || '. Approve or decline on the class page.', '/classes/' || cls.id);
    perform set_config('campusos.app_audience', '', true);
  end if;
  return cls.id;
end;
$$;

create or replace function public.class_join_requests(p_class uuid)
returns table(user_id uuid, name text, email text, matric_number text, requested_at timestamptz)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
#variable_conflict use_column
begin
  if not (public.can_manage_class(p_class) or public.is_staff()) then raise exception 'Not allowed'; end if;
  return query
  select e.student_user_id,
         coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Student')::text,
         u.email::text,
         sp.matric_number,
         e.created_at
    from public.class_enrollments e
    join public.profiles p on p.id = e.student_user_id
    left join auth.users u on u.id = e.student_user_id
    left join public.student_profiles sp on sp.user_id = e.student_user_id
   where e.class_id = p_class and e.status = 'invited'
   order by e.created_at;
end;
$$;
revoke all on function public.class_join_requests(uuid) from public, anon;
grant execute on function public.class_join_requests(uuid) to authenticated;

create or replace function public.respond_class_join(p_class uuid, p_user uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  cls public.class_offerings%rowtype;
begin
  if not (public.can_manage_class(p_class) or public.is_staff()) then raise exception 'Not allowed'; end if;
  select * into cls from public.class_offerings where id = p_class;
  if p_accept then
    update public.class_enrollments set status = 'active' where class_id = p_class and student_user_id = p_user and status = 'invited';
    if not found then raise exception 'That request is no longer waiting'; end if;
    perform public.add_class_timetable_for(p_class, p_user);
    perform public.notify_user(p_user, 'You joined ' || cls.course_code, 'Your lecturer approved you. Open the class for announcements and attendance.', '/study/class/' || p_class);
  else
    delete from public.class_enrollments where class_id = p_class and student_user_id = p_user and status = 'invited';
    if not found then raise exception 'That request is no longer waiting'; end if;
    perform public.notify_user(p_user, 'Join request declined', 'Your request to join ' || cls.course_code || ' was declined.', '/study/classes');
  end if;
end;
$$;
revoke all on function public.respond_class_join(uuid, uuid, boolean) from public, anon;
grant execute on function public.respond_class_join(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------- Overview with the class chat
create or replace function public.class_overview(p_class uuid)
returns json
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  cls public.class_offerings%rowtype;
  my_role text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into cls from public.class_offerings where id = p_class;
  if not found then raise exception 'Class not found'; end if;
  if not (public.is_enrolled_in_class(p_class) or public.can_manage_class(p_class)
          or public.is_class_rep(p_class) or public.is_staff()
          or exists (select 1 from public.class_staff s where s.class_id = p_class and s.user_id = me and s.status = 'invited')) then
    raise exception 'You are not in this class';
  end if;
  my_role := case when public.can_manage_class(p_class) then 'lecturer'
                  when public.is_class_rep(p_class) then 'rep'
                  else 'student' end;

  return json_build_object(
    'id', cls.id,
    'course_code', cls.course_code,
    'course_title', cls.course_title,
    'level', cls.level,
    'semester', cls.semester,
    'academic_session', cls.academic_session,
    'department', (select d.name from public.departments d where d.id = cls.department_id),
    'lecturer', (select coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Lecturer')
                   from public.profiles p where p.id = cls.lecturer_user_id),
    'enrolled', (select count(*) from public.class_enrollments e where e.class_id = p_class and e.status = 'active'),
    'my_role', my_role,
    'conversation_id', (select c.id from public.conversations c
                          join public.conversation_participants cp on cp.conversation_id = c.id and cp.user_id = me
                         where c.class_id = p_class limit 1),
    'reps', coalesce((
      select json_agg(json_build_object(
               'user_id', s.user_id,
               'role', s.role,
               'name', coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Student'),
               'avatar_url', p.avatar_url)
             order by s.role desc, s.created_at)
        from public.class_staff s join public.profiles p on p.id = s.user_id
       where s.class_id = p_class and s.role in ('class_rep', 'assistant_rep') and s.status = 'active'
    ), '[]'::json),
    'my_invite', (
      select json_build_object('id', s.id, 'role', s.role)
        from public.class_staff s
       where s.class_id = p_class and s.user_id = me and s.status = 'invited'
         and s.role in ('class_rep', 'assistant_rep')
       limit 1
    ),
    'announcements', coalesce((
      select json_agg(x order by x.created_at desc)
        from (
          select a.id, a.title, a.body, a.created_at, a.author_role,
                 coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Lecturer') as author
            from public.class_announcements a
            left join public.profiles p on p.id = a.author_user_id
           where a.class_id = p_class
           order by a.created_at desc
           limit 30
        ) x
    ), '[]'::json)
  );
end;
$$;

-- ---------------------------------------------------------------- Alert links
create or replace function public.trg_attendance_open()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  code text;
  r record;
begin
  if new.closes_at is not null and new.closes_at < now() then
    return new;
  end if;
  select course_code into code from public.class_offerings where id = new.class_id;
  for r in
    select e.student_user_id from public.class_enrollments e
     where e.class_id = new.class_id and coalesce(e.status, 'active') = 'active'
       and e.student_user_id is distinct from new.created_by
       and public.wants_alert(e.student_user_id, 'lecture_alerts')
  loop
    perform public._push(
      r.student_user_id, 'Attendance is open',
      coalesce(code, 'Your class') || coalesce(' · ' || nullif(trim(new.label), ''), '') || ' · mark yourself present',
      '/study/class/' || new.class_id, 'school'
    );
  end loop;
  return new;
end;
$$;

create or replace function public.notify_assignment_submitted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  a record;
begin
  select ca.title, ca.class_id, co.lecturer_user_id, co.course_code into a
    from public.class_assignments ca
    join public.class_offerings co on co.id = ca.class_id
   where ca.id = new.assignment_id;
  if a.lecturer_user_id is not null and a.lecturer_user_id <> new.student_user_id then
    perform set_config('campusos.app_audience', 'business', true);
    perform public.notify_user(a.lecturer_user_id,
      'New submission · ' || coalesce(a.course_code || ' · ', '') || coalesce(a.title, 'Assignment'),
      'A student handed in work.', '/classes/' || a.class_id);
    perform set_config('campusos.app_audience', '', true);
  end if;
  return new;
end;
$$;

create or replace function public.notify_assignment_graded()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  a record;
begin
  if new.graded_at is null or (old.graded_at is not distinct from new.graded_at and old.score is not distinct from new.score) then
    return new;
  end if;
  select ca.title, ca.max_score into a from public.class_assignments ca where ca.id = new.assignment_id;
  perform public.notify_user(new.student_user_id,
    'Assignment graded · ' || coalesce(a.title, 'Assignment'),
    'Score: ' || coalesce(new.score::text, '–') || coalesce(' / ' || a.max_score::text, ''),
    '/study/classes');
  return new;
end;
$$;

revoke all on function public.trg_attendance_open() from public, anon, authenticated;
revoke all on function public.notify_assignment_submitted() from public, anon, authenticated;
revoke all on function public.notify_assignment_graded() from public, anon, authenticated;

-- ---------------------------------------------------------------- Live calls (LiveKit token gate)
create or replace function public.can_join_live_room(p_room text)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  v_class uuid;
  v_room uuid;
begin
  if me is null or coalesce(trim(p_room), '') = '' then return jsonb_build_object('ok', false); end if;
  select class_id into v_class from public.class_live_sessions where room_name = p_room and status <> 'cancelled' limit 1;
  if found then
    return jsonb_build_object('ok', public.can_manage_class(v_class) or public.is_enrolled_in_class(v_class) or public.is_class_rep(v_class),
                              'host', public.can_manage_class(v_class));
  end if;
  if exists (select 1 from public.staff_student_meetings m where m.room_name = p_room) then
    return jsonb_build_object('ok', exists (select 1 from public.staff_student_meetings m where m.room_name = p_room and me in (m.lecturer_user_id, m.student_user_id)),
                              'host', exists (select 1 from public.staff_student_meetings m where m.room_name = p_room and m.lecturer_user_id = me));
  end if;
  select room_id into v_room from public.room_sessions where room_name = p_room and status in ('scheduled', 'live') limit 1;
  if found then
    return jsonb_build_object('ok', public.is_room_member(v_room, me) or public.can_manage_room(v_room), 'host', public.can_manage_room(v_room));
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function public.can_join_live_room(text) from public, anon;
grant execute on function public.can_join_live_room(text) to authenticated;
