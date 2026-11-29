-- Class / room "info" for the chat info screen: the parts a group doesn't have
-- (course, lecturer and reps, timetable, next live session, tutor, plan, rating).

create or replace function public.space_info(p_conversation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c public.conversations;
  cls public.class_offerings;
  r public.rooms;
  mgr boolean;
  my_role text;
begin
  if me is null then return null; end if;
  select * into c from public.conversations where id = p_conversation;
  if not found then return null; end if;
  if not exists (select 1 from public.conversation_participants
                  where conversation_id = p_conversation and user_id = me) then
    return null;
  end if;

  if c.kind = 'class' and c.class_id is not null then
    select * into cls from public.class_offerings where id = c.class_id;
    if not found then return null; end if;
    mgr := public.can_manage_class(cls.id);
    my_role := case
      when cls.lecturer_user_id = me then 'lecturer'
      else coalesce((select s.role from public.class_staff s
                      where s.class_id = cls.id and s.user_id = me and s.status = 'active'
                      order by case s.role when 'co_lecturer' then 0 when 'ta' then 1 when 'class_rep' then 2 else 3 end
                      limit 1), 'student')
    end;

    return jsonb_build_object(
      'type', 'class',
      'id', cls.id,
      'course_code', cls.course_code,
      'course_title', cls.course_title,
      'level', cls.level,
      'semester', cls.semester,
      'academic_session', cls.academic_session,
      'department', (select d.name from public.departments d where d.id = cls.department_id),
      'school', (select coalesce(nullif(i.short_name, ''), i.name) from public.institutions i where i.id = cls.institution_id),
      'is_active', cls.is_active,
      'join_code', case when mgr or my_role in ('class_rep', 'assistant_rep') then cls.join_code end,
      'my_role', my_role,
      'enrolled', (select count(*) from public.class_enrollments e where e.class_id = cls.id and e.status = 'active'),
      'team', coalesce((
        select jsonb_agg(t order by t.rank, t.name)
          from (
            select cls.lecturer_user_id as user_id, 'lecturer' as role, 0 as rank,
                   coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Lecturer') as name,
                   p.avatar_url
              from public.profiles p where p.id = cls.lecturer_user_id
            union all
            select s.user_id, s.role,
                   case s.role when 'co_lecturer' then 1 when 'ta' then 2 when 'class_rep' then 3 else 4 end,
                   coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Member'),
                   p.avatar_url
              from public.class_staff s join public.profiles p on p.id = s.user_id
             where s.class_id = cls.id and s.status = 'active'
          ) t
      ), '[]'::jsonb),
      'timetable', coalesce((
        select jsonb_agg(jsonb_build_object('day', t.day_of_week, 'start', t.start_time, 'end', t.end_time, 'venue', t.venue)
                         order by t.day_of_week, t.start_time)
          from public.class_timetable_slots t where t.class_id = cls.id
      ), '[]'::jsonb),
      'next_session', (
        select jsonb_build_object('id', s.id, 'title', s.title, 'mode', s.mode, 'at', s.scheduled_at, 'status', s.status)
          from public.class_live_sessions s
         where s.class_id = cls.id and (s.status = 'live' or (s.status = 'scheduled' and coalesce(s.ends_at, s.scheduled_at + interval '2 hours') > now()))
         order by (s.status = 'live') desc, s.scheduled_at
         limit 1
      ),
      'counts', jsonb_build_object(
        'announcements', (select count(*) from public.class_announcements a where a.class_id = cls.id),
        'materials', (select count(*) from public.class_materials m where m.class_id = cls.id),
        'assignments_open', (select count(*) from public.class_assignments a where a.class_id = cls.id and (a.due_at is null or a.due_at > now())),
        'past_questions', (select count(*) from public.class_past_questions q where q.class_id = cls.id)
      )
    );
  end if;

  if c.kind = 'room' then
    select * into r from public.rooms where conversation_id = p_conversation;
    if not found then return null; end if;
    my_role := (select m.role from public.room_members m
                 where m.room_id = r.id and m.user_id = me and m.status = 'active');

    return jsonb_build_object(
      'type', 'room',
      'id', r.id,
      'title', r.title,
      'summary', r.summary,
      'cover_url', r.cover_url,
      'category', r.category,
      'subject', r.subject,
      'level', r.level,
      'format', r.format,
      'billing', r.billing,
      'price', r.price,
      'capacity', r.capacity,
      'status', r.status,
      'member_count', r.member_count,
      'rating_avg', r.rating_avg,
      'rating_count', r.rating_count,
      'chat_policy', r.chat_policy,
      'invite_code', case when my_role in ('owner', 'admin') then r.invite_code end,
      'my_role', coalesce(my_role, 'member'),
      'tutor', (
        select jsonb_build_object('id', b.id, 'name', b.display_name, 'logo_url', b.logo_url, 'slug', b.slug,
                                  'verified', coalesce(b.verification_label, '') in ('identity_checked', 'provider_checked'),
                                  'tutor_level', b.tutor_level)
          from public.business_profiles b where b.id = r.business_id
      ),
      'admins', coalesce((
        select jsonb_agg(m.user_id) from public.room_members m
         where m.room_id = r.id and m.status = 'active' and m.role in ('owner', 'admin')
      ), '[]'::jsonb),
      'renews_at', (
        select s.current_period_end from public.room_subscriptions s
         where s.room_id = r.id and s.user_id = me and s.status in ('active', 'past_due')
         order by s.current_period_end desc limit 1
      ),
      'next_session', (
        select jsonb_build_object('id', s.id, 'title', s.title, 'mode', s.mode, 'at', s.scheduled_at, 'status', s.status)
          from public.room_sessions s
         where s.room_id = r.id and (s.status = 'live' or (s.status = 'scheduled' and coalesce(s.ends_at, s.scheduled_at + interval '2 hours') > now()))
         order by (s.status = 'live') desc, s.scheduled_at
         limit 1
      )
    );
  end if;

  return null;
end;
$$;

revoke all on function public.space_info(uuid) from public, anon;
grant execute on function public.space_info(uuid) to authenticated, service_role;
