-- Replace Jitsi links in room sessions with LiveKit room links, ensure meeting LiveKit access ignores cancelled meetings,
-- and scope school authority student verification reviews to their own institution.

update public.room_sessions
   set join_url = '/live/' || room_name || '?mode=' || case when mode = 'voice' then 'voice' else 'video' end
 where join_url ilike '%meet.jit.si%';

update public.class_live_sessions
   set join_url = '/live/' || room_name || '?mode=' || case when mode = 'voice' then 'voice' else 'video' end
 where join_url ilike '%meet.jit.si%';

create or replace function public.start_room_session(p_session uuid)
returns room_sessions
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  s public.room_sessions;
  r public.rooms;
  v_live_path text;
begin
  select * into s from public.room_sessions where id = p_session for update;
  if not found then raise exception 'Class not found'; end if;
  if not public.can_manage_room(s.room_id) then raise exception 'Not allowed'; end if;
  select * into r from public.rooms where id = s.room_id;
  if r.status <> 'published' then raise exception 'Open the room first'; end if;
  if s.status = 'ended' or s.status = 'cancelled' then raise exception 'This class is over'; end if;

  v_live_path := '/live/' || s.room_name || '?mode=' || case when s.mode = 'voice' then 'voice' else 'video' end;

  update public.room_sessions
     set status = 'live',
         started_at = coalesce(started_at, now()),
         started_by = coalesce(started_by, auth.uid()),
         join_url = case
           when join_url is null or trim(join_url) = '' or join_url ilike '%meet.jit.si%' then v_live_path
           else join_url
         end,
         ends_at = greatest(ends_at, now() + interval '30 minutes')
   where id = p_session
   returning * into s;

  perform public._room_notify_members(s.room_id, r.title || ' is live', s.title || ' has started. Tap to join.', '/rooms/' || s.room_id, true);
  return s;
end;
$function$;

create or replace function public.join_room_session(p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  s public.room_sessions;
  v_live_path text;
begin
  select * into s from public.room_sessions where id = p_session;
  if not found then raise exception 'Class not found'; end if;
  if not (public.is_room_member(s.room_id) or public.can_manage_room(s.room_id)) then raise exception 'Join the room first'; end if;
  if s.status <> 'live' then raise exception 'This class has not started yet'; end if;
  insert into public.room_session_attendance (session_id, user_id, room_id) values (p_session, auth.uid(), s.room_id)
    on conflict do nothing;
  update public.room_members set last_attended_at = now() where room_id = s.room_id and user_id = auth.uid();

  v_live_path := case
    when s.join_url is not null and trim(s.join_url) <> '' and s.join_url not ilike '%meet.jit.si%' then s.join_url
    else '/live/' || s.room_name || '?mode=' || case when s.mode = 'voice' then 'voice' else 'video' end
  end;

  return jsonb_build_object(
    'join_url', v_live_path,
    'mode', s.mode,
    'room_name', s.room_name,
    'title', s.title
  );
end;
$function$;

create or replace function public.can_join_live_room(p_room text)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  v_class uuid;
  v_room uuid;
begin
  if me is null or coalesce(trim(p_room), '') = '' then return jsonb_build_object('ok', false); end if;
  select class_id into v_class from public.class_live_sessions where room_name = p_room and status <> 'cancelled' limit 1;
  if found then
    return jsonb_build_object(
      'ok', public.can_manage_class(v_class) or public.is_enrolled_in_class(v_class) or public.is_class_rep(v_class),
      'host', public.can_manage_class(v_class)
    );
  end if;
  if exists (select 1 from public.staff_student_meetings m where m.room_name = p_room and m.status <> 'cancelled') then
    return jsonb_build_object(
      'ok', exists (select 1 from public.staff_student_meetings m where m.room_name = p_room and m.status <> 'cancelled' and me in (m.lecturer_user_id, m.student_user_id)),
      'host', exists (select 1 from public.staff_student_meetings m where m.room_name = p_room and m.status <> 'cancelled' and m.lecturer_user_id = me)
    );
  end if;
  select room_id into v_room from public.room_sessions where room_name = p_room and status in ('scheduled', 'live') limit 1;
  if found then
    return jsonb_build_object('ok', public.is_room_member(v_room, me) or public.can_manage_room(v_room), 'host', public.can_manage_room(v_room));
  end if;
  return jsonb_build_object('ok', false);
end;
$function$;

create or replace function public.can_review_student_verification(p_student_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select public.is_staff()
    or exists (
      select 1
      from public.school_authority_profiles sap
      where sap.user_id = auth.uid()
        and (
          exists (
            select 1 from public.campus_memberships cm
            where cm.user_id = p_student_user_id
              and cm.institution_id = sap.institution_id
          )
          or exists (
            select 1 from public.student_enrollments se
            where se.user_id = p_student_user_id
              and se.institution_id = sap.institution_id
          )
        )
    );
$function$;

revoke all on function public.can_review_student_verification(uuid) from public, anon;
grant execute on function public.can_review_student_verification(uuid) to authenticated;

drop policy if exists staff_select_student_verifications on public.student_verifications;
create policy staff_select_student_verifications on public.student_verifications
for select
using (
  (auth.uid() = user_id)
  or public.can_review_student_verification(user_id)
  or exists (
    select 1
    from public.class_enrollments ce
    where ce.student_user_id = student_verifications.user_id
      and public.can_manage_class(ce.class_id)
  )
);

drop policy if exists student_id_evidence_staff_select on storage.objects;
create policy student_id_evidence_staff_select on storage.objects
for select
using (
  bucket_id = 'student-id-evidence'
  and (
    public.is_staff()
    or (
      (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and public.can_review_student_verification(((storage.foldername(name))[1])::uuid)
    )
  )
);

create or replace function public.review_student_id_verification(
  p_verification_id uuid,
  p_approve boolean,
  p_note text default null::text
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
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
$function$;
