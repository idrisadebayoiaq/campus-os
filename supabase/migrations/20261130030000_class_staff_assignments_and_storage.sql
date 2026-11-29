-- Co-lecturer / TA permissions, class-files storage, assignment submission/grading RPCs,
-- class student hub RPC, and deep-linked class notifications.

alter table public.class_assignment_submissions
  add column if not exists feedback text,
  add column if not exists graded_by uuid references public.profiles(id) on delete set null,
  add column if not exists file_path text,
  add column if not exists file_name text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.class_materials
  add column if not exists file_path text,
  add column if not exists file_name text;

alter table public.class_past_questions
  add column if not exists file_path text,
  add column if not exists file_name text;

insert into storage.buckets (id, name, public, file_size_limit)
values ('class-files', 'class-files', false, 52428800)
on conflict (id) do update
  set public = false,
      file_size_limit = 52428800;

drop policy if exists class_files_select on storage.objects;
create policy class_files_select on storage.objects
for select
to authenticated
using (
  bucket_id = 'class-files'
  and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and (
    public.can_manage_class(((storage.foldername(name))[1])::uuid)
    or (
      public.is_enrolled_in_class(((storage.foldername(name))[1])::uuid)
      and (
        (storage.foldername(name))[2] in ('materials', 'past-questions')
        or (
          (storage.foldername(name))[2] = 'submissions'
          and (storage.foldername(name))[4] = auth.uid()::text
        )
      )
    )
  )
);

drop policy if exists class_files_insert on storage.objects;
create policy class_files_insert on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'class-files'
  and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and (
    (
      public.can_manage_class(((storage.foldername(name))[1])::uuid)
      and (storage.foldername(name))[2] in ('materials', 'past-questions', 'submissions')
    )
    or (
      public.is_enrolled_in_class(((storage.foldername(name))[1])::uuid)
      and (storage.foldername(name))[2] = 'submissions'
      and (storage.foldername(name))[4] = auth.uid()::text
    )
  )
);

drop policy if exists class_files_update on storage.objects;
create policy class_files_update on storage.objects
for update
to authenticated
using (
  bucket_id = 'class-files'
  and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and (
    public.can_manage_class(((storage.foldername(name))[1])::uuid)
    or (
      public.is_enrolled_in_class(((storage.foldername(name))[1])::uuid)
      and (storage.foldername(name))[2] = 'submissions'
      and (storage.foldername(name))[4] = auth.uid()::text
    )
  )
)
with check (
  bucket_id = 'class-files'
  and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and (
    public.can_manage_class(((storage.foldername(name))[1])::uuid)
    or (
      public.is_enrolled_in_class(((storage.foldername(name))[1])::uuid)
      and (storage.foldername(name))[2] = 'submissions'
      and (storage.foldername(name))[4] = auth.uid()::text
    )
  )
);

drop policy if exists class_files_delete on storage.objects;
create policy class_files_delete on storage.objects
for delete
to authenticated
using (
  bucket_id = 'class-files'
  and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and (
    public.can_manage_class(((storage.foldername(name))[1])::uuid)
    or (
      public.is_enrolled_in_class(((storage.foldername(name))[1])::uuid)
      and (storage.foldername(name))[2] = 'submissions'
      and (storage.foldername(name))[4] = auth.uid()::text
    )
  )
);

-- Co-lecturers and active TAs must be able to manage enrollments, announcements, timetable slots, and office hours.
drop policy if exists "enrollments lecturer write" on public.class_enrollments;
create policy "enrollments lecturer write" on public.class_enrollments
for all
using (public.can_manage_class(class_id) or public.is_staff())
with check (public.can_manage_class(class_id) or public.is_staff());

drop policy if exists "enrollments read" on public.class_enrollments;
create policy "enrollments read" on public.class_enrollments
for select
using (
  (student_user_id = auth.uid())
  or public.can_manage_class(class_id)
  or public.is_class_rep(class_id)
  or public.is_staff()
);

drop policy if exists "announcements lecturer write" on public.class_announcements;
create policy "announcements lecturer write" on public.class_announcements
for insert
with check (public.can_manage_class(class_id) or public.is_staff());

drop policy if exists "announcements lecturer delete" on public.class_announcements;
create policy "announcements lecturer delete" on public.class_announcements
for delete
using (public.can_manage_class(class_id) or public.is_staff());

drop policy if exists "announcements read" on public.class_announcements;
create policy "announcements read" on public.class_announcements
for select
using (
  public.can_manage_class(class_id)
  or public.is_class_rep(class_id)
  or public.is_enrolled_in_class(class_id)
  or public.is_staff()
);

drop policy if exists "slots lecturer write" on public.class_timetable_slots;
create policy "slots lecturer write" on public.class_timetable_slots
for all
using (public.can_manage_class(class_id) or public.is_staff())
with check (public.can_manage_class(class_id) or public.is_staff());

drop policy if exists "slots read" on public.class_timetable_slots;
create policy "slots read" on public.class_timetable_slots
for select
using (
  public.can_manage_class(class_id)
  or public.is_class_rep(class_id)
  or public.is_enrolled_in_class(class_id)
  or public.is_staff()
);

drop policy if exists office_hours_rw on public.class_office_hours;
create policy office_hours_rw on public.class_office_hours
for all
using (
  (lecturer_user_id = auth.uid())
  or public.is_staff()
  or (class_id is not null and public.can_manage_class(class_id))
)
with check (
  (lecturer_user_id = auth.uid())
  or public.is_staff()
  or (class_id is not null and public.can_manage_class(class_id))
);

create or replace function public.class_submission_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_class uuid;
  v_manager boolean;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  select class_id into v_class from public.class_assignments where id = coalesce(new.assignment_id, old.assignment_id);
  v_manager := public.can_manage_class(v_class);
  if v_manager then
    if tg_op in ('INSERT', 'UPDATE') then
      new.updated_at := now();
    end if;
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.graded_at is not null then raise exception 'This work is already graded'; end if;
    return old;
  end if;
  if new.student_user_id is distinct from auth.uid() then raise exception 'You can only hand in your own work'; end if;
  if tg_op = 'INSERT' then
    if not public.is_enrolled_in_class(v_class) then raise exception 'You are not in this class'; end if;
    new.score := null;
    new.graded_at := null;
    new.feedback := null;
    new.graded_by := null;
    new.submitted_at := coalesce(new.submitted_at, now());
    new.updated_at := now();
  else
    if old.graded_at is not null then raise exception 'This work is already graded'; end if;
    new.assignment_id := old.assignment_id;
    new.score := old.score;
    new.graded_at := old.graded_at;
    new.feedback := old.feedback;
    new.graded_by := old.graded_by;
    new.submitted_at := now();
    new.updated_at := now();
  end if;
  return new;
end;
$function$;

create or replace function public.mark_student_verified(
  p_user_id uuid,
  p_method text,
  p_verified_by uuid,
  p_evidence_path text default null::text
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_method text;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;

  if p_user_id is distinct from auth.uid() then
    if not (
      public.has_role('admin'::public.app_role)
      or public.has_role('moderator'::public.app_role)
      or public.is_staff()
      or exists (select 1 from public.school_authority_profiles sap where sap.user_id = auth.uid())
      or exists (select 1 from public.lecturer_profiles lp where lp.user_id = auth.uid() and lp.status = 'approved')
      or exists (
        select 1 from public.class_enrollments ce
        where ce.student_user_id = p_user_id
          and public.can_manage_class(ce.class_id)
      )
    ) then
      raise exception 'Not allowed to verify this user';
    end if;
  elsif coalesce(p_method, '') <> 'school_email' then
    raise exception 'Self-verify only allowed with school_email';
  end if;

  v_method := case
    when coalesce(p_method, '') in ('school_email', 'document', 'manual', 'integration') then p_method
    when p_method in ('id_document', 'drivers_license', 'nin', 'voters_card', 'student_id') then 'document'
    when p_method = 'institution_invite' then 'manual'
    else 'manual'
  end;

  update public.student_enrollments
  set verification_status = 'verified', verified_by = coalesce(p_verified_by, auth.uid()), verified_at = now()
  where user_id = p_user_id and is_primary = true;

  update public.student_profiles
  set verification_level = 'verified', updated_at = now()
  where user_id = p_user_id;

  insert into public.student_verifications (user_id, method, status, evidence_path, verified_by, reviewed_at)
  values (p_user_id, v_method, 'approved', p_evidence_path, coalesce(p_verified_by, auth.uid()), now());
end;
$function$;

create or replace function public.sync_class_timetable_to_students(p_class_id uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  cls public.class_offerings%rowtype;
  slot public.class_timetable_slots%rowtype;
  enr record;
  lecturer_name text;
  synced int := 0;
begin
  select * into cls from public.class_offerings where id = p_class_id;
  if not found then raise exception 'Class not found'; end if;
  if not public.can_manage_class(p_class_id) then
    raise exception 'Only class teaching staff can sync timetable';
  end if;

  select coalesce(p.preferred_name, p.full_name, p.first_name, 'Lecturer') into lecturer_name
  from public.profiles p where p.id = cls.lecturer_user_id;

  delete from public.timetable_entries te
  using public.class_timetable_slots s
  where te.class_slot_id = s.id and s.class_id = p_class_id;

  for slot in select * from public.class_timetable_slots where class_id = p_class_id loop
    for enr in
      select student_user_id from public.class_enrollments
      where class_id = p_class_id and status = 'active'
    loop
      insert into public.timetable_entries (
        user_id, course_code, course_title, day_of_week, start_time, end_time, venue, lecturer, class_slot_id
      ) values (
        enr.student_user_id, cls.course_code, cls.course_title,
        slot.day_of_week, slot.start_time, slot.end_time, slot.venue, lecturer_name, slot.id
      );
      synced := synced + 1;
    end loop;
  end loop;
  return synced;
end;
$function$;

create or replace function public.join_class_by_code(p_code text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  cls public.class_offerings%rowtype;
  existing public.class_enrollments%rowtype;
  v_status text;
  v_had boolean;
  my_name text;
  staff_rec record;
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
    for staff_rec in
      select distinct s.user_id from public.class_staff s
      where s.class_id = cls.id
        and s.role in ('co_lecturer', 'ta')
        and s.status = 'active'
        and s.user_id <> cls.lecturer_user_id
        and s.user_id <> me
    loop
      perform public.notify_user(staff_rec.user_id, 'Join request · ' || cls.course_code, my_name || ' wants to join ' || cls.course_code || '. Approve or decline on the class page.', '/classes/' || cls.id);
    end loop;
    perform set_config('campusos.app_audience', '', true);
  end if;
  return cls.id;
end;
$function$;

create or replace function public.notify_assignment_submitted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  a record;
  staff_rec record;
begin
  select ca.title, ca.class_id, co.lecturer_user_id, co.course_code into a
    from public.class_assignments ca
    join public.class_offerings co on co.id = ca.class_id
   where ca.id = new.assignment_id;
  if a.class_id is not null then
    perform set_config('campusos.app_audience', 'business', true);
    if a.lecturer_user_id is not null and a.lecturer_user_id <> new.student_user_id then
      perform public.notify_user(a.lecturer_user_id,
        'New submission · ' || coalesce(a.course_code || ' · ', '') || coalesce(a.title, 'Assignment'),
        'A student handed in work.', '/classes/' || a.class_id);
    end if;
    for staff_rec in
      select distinct s.user_id from public.class_staff s
      where s.class_id = a.class_id
        and s.role in ('co_lecturer', 'ta')
        and s.status = 'active'
        and s.user_id is distinct from a.lecturer_user_id
        and s.user_id <> new.student_user_id
    loop
      perform public.notify_user(staff_rec.user_id,
        'New submission · ' || coalesce(a.course_code || ' · ', '') || coalesce(a.title, 'Assignment'),
        'A student handed in work.', '/classes/' || a.class_id);
    end loop;
    perform set_config('campusos.app_audience', '', true);
  end if;
  return new;
end;
$function$;

create or replace function public.notify_assignment_graded()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  a record;
begin
  if new.graded_at is null or (old.graded_at is not distinct from new.graded_at and old.score is not distinct from new.score and old.feedback is not distinct from new.feedback) then
    return new;
  end if;
  select ca.title, ca.max_score into a from public.class_assignments ca where ca.id = new.assignment_id;
  perform public.notify_user(new.student_user_id,
    'Assignment graded · ' || coalesce(a.title, 'Assignment'),
    'Score: ' || coalesce(new.score::text, '–') || coalesce(' / ' || a.max_score::text, ''),
    '/study/assignment/' || new.assignment_id);
  return new;
end;
$function$;

create or replace function public.push_assignment_to_student_tasks(p_assignment_id uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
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
    if not exists (
      select 1 from public.academic_tasks t
      where t.user_id = enr.student_user_id
        and t.title = a.title
        and t.course_code is not distinct from cls.course_code
        and t.due_at is not distinct from a.due_at
    ) then
      insert into public.academic_tasks (user_id, title, course_code, description, due_at, priority, is_done)
      values (
        enr.student_user_id,
        a.title,
        cls.course_code,
        coalesce(a.description, ''),
        a.due_at,
        'high',
        false
      );
    end if;
    begin
      insert into public.notifications (user_id, title, body, link)
      values (
        enr.student_user_id,
        'New assignment: ' || a.title,
        left(coalesce(nullif(trim(a.description), ''), cls.course_code), 400),
        '/study/assignment/' || a.id
      );
    exception when others then
      null;
    end;
    n := n + 1;
  end loop;
  return n;
end;
$function$;

create or replace function public.notify_live_class_scheduled()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  code text;
begin
  select course_code into code from public.class_offerings where id = new.class_id;
  insert into public.notifications (user_id, title, body, link)
  select e.student_user_id,
         'Live class: ' || coalesce(code, new.title),
         new.title || ' · ' || to_char(new.scheduled_at at time zone 'Africa/Lagos', 'Dy DD Mon, FMHH12:MI AM'),
         '/study/class/' || new.class_id
  from public.class_enrollments e
  where e.class_id = new.class_id
    and coalesce(e.status, 'active') = 'active'
    and e.student_user_id <> new.created_by
    and public.wants_alert(e.student_user_id, 'lecture_alerts');
  return new;
end;
$function$;

create or replace function public.trg_class_material_posted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  code text;
  r record;
begin
  select course_code into code from public.class_offerings where id = new.class_id;
  for r in
    select e.student_user_id from public.class_enrollments e
     where e.class_id = new.class_id and coalesce(e.status, 'active') = 'active'
       and e.student_user_id is distinct from new.uploaded_by
       and public.wants_alert(e.student_user_id, 'lecture_alerts')
  loop
    perform public._push(r.student_user_id, 'New material: ' || new.title, coalesce(code, ''), '/study/class/' || new.class_id, 'school');
  end loop;
  return new;
end;
$function$;

create or replace function public.trg_grade_posted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  code text;
begin
  if tg_op = 'UPDATE' and new.score is not distinct from old.score then
    return new;
  end if;
  select course_code into code from public.class_offerings where id = new.class_id;
  perform public._push(
    new.student_user_id,
    'Grade posted: ' || coalesce(code, 'your class'),
    coalesce(nullif(trim(new.label), ''), 'Result') || ' · ' || trim_scale(new.score)::text
      || coalesce(' / ' || trim_scale(new.max_score)::text, ''),
    '/study/class/' || new.class_id, 'school'
  );
  return new;
end;
$function$;

create or replace function public.submit_class_assignment(
  p_assignment_id uuid,
  p_body text default null::text,
  p_file_path text default null::text,
  p_file_name text default null::text,
  p_file_url text default null::text
)
returns public.class_assignment_submissions
language plpgsql
security definer
set search_path to 'public'
as $function$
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

  return res;
end;
$function$;

create or replace function public.grade_class_submission(
  p_submission_id uuid,
  p_score numeric,
  p_feedback text default null::text
)
returns public.class_assignment_submissions
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  sub public.class_assignment_submissions%rowtype;
  a public.class_assignments%rowtype;
  res public.class_assignment_submissions%rowtype;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into sub from public.class_assignment_submissions where id = p_submission_id for update;
  if not found then raise exception 'Submission not found'; end if;
  select * into a from public.class_assignments where id = sub.assignment_id;
  if not found then raise exception 'Assignment not found'; end if;
  if not public.can_manage_class(a.class_id) then
    raise exception 'Only class teaching staff can grade submissions';
  end if;
  if p_score is null or p_score < 0 or (a.max_score is not null and p_score > a.max_score) then
    raise exception 'Score must be between 0 and %', coalesce(a.max_score::text, '100');
  end if;

  update public.class_assignment_submissions
     set score = p_score,
         feedback = nullif(trim(coalesce(p_feedback, '')), ''),
         graded_at = now(),
         graded_by = me,
         updated_at = now()
   where id = p_submission_id
  returning * into res;

  return res;
end;
$function$;

create or replace function public.class_assignment_detail(p_assignment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  a public.class_assignments%rowtype;
  cls public.class_offerings%rowtype;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into a from public.class_assignments where id = p_assignment_id;
  if not found then raise exception 'Assignment not found'; end if;
  select * into cls from public.class_offerings where id = a.class_id;
  if not found then raise exception 'Class not found'; end if;
  if not (
    public.is_enrolled_in_class(cls.id)
    or public.can_manage_class(cls.id)
    or public.is_class_rep(cls.id)
    or public.is_staff()
  ) then
    raise exception 'You are not in this class';
  end if;

  return jsonb_build_object(
    'id', a.id,
    'class_id', cls.id,
    'course_code', cls.course_code,
    'course_title', cls.course_title,
    'lecturer', (
      select coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Lecturer')
      from public.profiles p where p.id = cls.lecturer_user_id
    ),
    'title', a.title,
    'description', a.description,
    'due_at', a.due_at,
    'max_score', a.max_score,
    'created_at', a.created_at,
    'can_submit', public.is_enrolled_in_class(cls.id),
    'submission', (
      select jsonb_build_object(
        'id', s.id,
        'body', s.body,
        'file_path', s.file_path,
        'file_name', s.file_name,
        'file_url', s.file_url,
        'submitted_at', s.submitted_at,
        'score', s.score,
        'feedback', s.feedback,
        'graded_at', s.graded_at,
        'graded_by', (
          select coalesce(nullif(trim(gp.preferred_name), ''), nullif(trim(gp.full_name), ''))
          from public.profiles gp where gp.id = s.graded_by
        )
      )
      from public.class_assignment_submissions s
      where s.assignment_id = a.id and s.student_user_id = me
      limit 1
    )
  );
end;
$function$;

create or replace function public.class_student_hub(p_class uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  cls public.class_offerings%rowtype;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into cls from public.class_offerings where id = p_class;
  if not found then raise exception 'Class not found'; end if;
  if not (
    public.is_enrolled_in_class(p_class)
    or public.can_manage_class(p_class)
    or public.is_class_rep(p_class)
    or public.is_staff()
  ) then
    raise exception 'You are not in this class';
  end if;

  return jsonb_build_object(
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'title', a.title,
        'description', a.description,
        'due_at', a.due_at,
        'max_score', a.max_score,
        'created_at', a.created_at,
        'submission', (
          select jsonb_build_object(
            'id', s.id,
            'submitted_at', s.submitted_at,
            'score', s.score,
            'graded_at', s.graded_at,
            'feedback', s.feedback,
            'has_file', (s.file_path is not null or s.file_url is not null)
          )
          from public.class_assignment_submissions s
          where s.assignment_id = a.id and s.student_user_id = me
          limit 1
        )
      ) order by coalesce(a.due_at, '9999-12-31'::timestamptz) asc, a.created_at desc)
      from public.class_assignments a
      where a.class_id = p_class
    ), '[]'::jsonb),
    'materials', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'title', m.title,
        'description', m.description,
        'file_path', m.file_path,
        'file_name', m.file_name,
        'file_url', m.file_url,
        'link_url', m.link_url,
        'created_at', m.created_at
      ) order by m.created_at desc)
      from public.class_materials m
      where m.class_id = p_class
    ), '[]'::jsonb),
    'past_questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pq.id,
        'title', pq.title,
        'year', pq.year,
        'file_path', pq.file_path,
        'file_name', pq.file_name,
        'file_url', pq.file_url,
        'notes', pq.notes,
        'created_at', pq.created_at
      ) order by pq.year desc nulls last, pq.created_at desc)
      from public.class_past_questions pq
      where pq.class_id = p_class
    ), '[]'::jsonb),
    'grades', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id,
        'label', g.label,
        'score', g.score,
        'max_score', g.max_score,
        'created_at', g.created_at
      ) order by g.created_at desc)
      from public.class_grades g
      where g.class_id = p_class and g.student_user_id = me
    ), '[]'::jsonb),
    'timetable', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id,
        'day_of_week', t.day_of_week,
        'start_time', t.start_time,
        'end_time', t.end_time,
        'venue', t.venue
      ) order by t.day_of_week, t.start_time)
      from public.class_timetable_slots t
      where t.class_id = p_class
    ), '[]'::jsonb),
    'office_hours', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', oh.id,
        'day_of_week', oh.day_of_week,
        'start_time', oh.start_time,
        'end_time', oh.end_time,
        'venue', oh.venue,
        'notes', oh.notes,
        'lecturer', coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Lecturer')
      ) order by oh.day_of_week nulls last, oh.start_time)
      from public.class_office_hours oh
      left join public.profiles p on p.id = oh.lecturer_user_id
      where oh.class_id = p_class or (oh.class_id is null and oh.lecturer_user_id = cls.lecturer_user_id)
    ), '[]'::jsonb),
    'live_sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ls.id,
        'title', ls.title,
        'mode', ls.mode,
        'scheduled_at', ls.scheduled_at,
        'ends_at', ls.ends_at,
        'status', ls.status,
        'room_name', ls.room_name,
        'notes', ls.notes
      ) order by (ls.status = 'live') desc, ls.scheduled_at asc)
      from public.class_live_sessions ls
      where ls.class_id = p_class
        and ls.status in ('scheduled', 'live')
        and coalesce(ls.ends_at, ls.scheduled_at + interval '4 hours') > now() - interval '1 hour'
    ), '[]'::jsonb),
    'attendance', jsonb_build_object(
      'present', (
        select count(*)::int from public.class_attendance_records r
        join public.class_attendance_sessions s on s.id = r.session_id
        where s.class_id = p_class and r.student_user_id = me and r.status = 'present'
      ),
      'late', (
        select count(*)::int from public.class_attendance_records r
        join public.class_attendance_sessions s on s.id = r.session_id
        where s.class_id = p_class and r.student_user_id = me and r.status = 'late'
      ),
      'absent', (
        select count(*)::int from public.class_attendance_records r
        join public.class_attendance_sessions s on s.id = r.session_id
        where s.class_id = p_class and r.student_user_id = me and r.status = 'absent'
      ),
      'excused', (
        select count(*)::int from public.class_attendance_records r
        join public.class_attendance_sessions s on s.id = r.session_id
        where s.class_id = p_class and r.student_user_id = me and r.status = 'excused'
      ),
      'records', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', r.id,
          'label', coalesce(nullif(trim(s.label), ''), 'Class session'),
          'held_at', coalesce(s.held_at, s.created_at),
          'status', r.status
        ) order by coalesce(s.held_at, s.created_at) desc)
        from (
          select r2.id, r2.status, r2.session_id
          from public.class_attendance_records r2
          join public.class_attendance_sessions s2 on s2.id = r2.session_id
          where s2.class_id = p_class and r2.student_user_id = me
          order by coalesce(s2.held_at, s2.created_at) desc
          limit 30
        ) r
        join public.class_attendance_sessions s on s.id = r.session_id
      ), '[]'::jsonb)
    ),
    'staff', coalesce((
      select jsonb_agg(x) from (
        select cls.lecturer_user_id as user_id,
               'lecturer'::text as role,
               coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Lecturer') as name,
               p.avatar_url
        from public.profiles p where p.id = cls.lecturer_user_id
        union all
        select s.user_id,
               s.role,
               coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Lecturer') as name,
               p.avatar_url
        from public.class_staff s
        join public.profiles p on p.id = s.user_id
        where s.class_id = p_class
          and s.role in ('co_lecturer', 'ta')
          and s.status = 'active'
          and s.user_id <> cls.lecturer_user_id
      ) x
    ), '[]'::jsonb)
  );
end;
$function$;

revoke all on function public.submit_class_assignment(uuid, text, text, text, text) from public, anon;
grant execute on function public.submit_class_assignment(uuid, text, text, text, text) to authenticated;

revoke all on function public.grade_class_submission(uuid, numeric, text) from public, anon;
grant execute on function public.grade_class_submission(uuid, numeric, text) to authenticated;

revoke all on function public.class_assignment_detail(uuid) from public, anon;
grant execute on function public.class_assignment_detail(uuid) to authenticated;

revoke all on function public.class_student_hub(uuid) from public, anon;
grant execute on function public.class_student_hub(uuid) to authenticated;
