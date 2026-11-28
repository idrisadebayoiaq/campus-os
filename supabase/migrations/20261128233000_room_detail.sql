-- One call for the room page in the student app.
create or replace function public.room_detail(p_room uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  r public.rooms;
  b public.business_profiles;
  m public.room_members;
  sub public.room_subscriptions;
  pay public.room_payments;
  v_manage boolean;
  v_member boolean;
  v_problem text;
  v_refund boolean := false;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into r from public.rooms where id = p_room;
  if not found then raise exception 'Room not found'; end if;
  v_manage := public.can_manage_room(p_room);
  v_member := public.is_room_member(p_room, me);
  if r.status <> 'published' and not v_manage and not v_member and not public.is_staff() then raise exception 'Room not found'; end if;
  select * into b from public.business_profiles where id = r.business_id;
  select * into m from public.room_members where room_id = p_room and user_id = me;
  select * into sub from public.room_subscriptions where room_id = p_room and user_id = me and status in ('active', 'past_due') order by created_at desc limit 1;
  v_problem := case when v_manage or v_member then null else public.room_audience_problem(r, me) end;
  if v_member then
    select * into pay from public.room_payments where room_id = p_room and payer_id = me and status = 'pending' order by created_at desc limit 1;
    v_refund := found
      and pay.created_at >= now() - make_interval(hours => public.setting_num('room_refund_hours', 24)::int)
      and not exists (select 1 from public.room_session_attendance a where a.room_id = p_room and a.user_id = me);
  end if;
  return jsonb_build_object(
    'id', r.id, 'slug', r.slug, 'title', r.title, 'summary', r.summary, 'description', r.description, 'cover_url', r.cover_url,
    'category', r.category, 'subject', r.subject, 'topics', r.topics, 'format', r.format, 'audience_type', r.audience_type,
    'level', r.level, 'billing', r.billing, 'price', r.price, 'capacity', r.capacity, 'member_count', r.member_count,
    'rating_avg', r.rating_avg, 'rating_count', r.rating_count, 'rules', r.rules, 'chat_policy', r.chat_policy,
    'files_policy', r.files_policy, 'status', r.status, 'paused_reason', r.paused_reason, 'members_can_group', r.members_can_group,
    'invite_code', case when v_member or v_manage then r.invite_code end,
    'conversation_id', case when v_member or v_manage then r.conversation_id end,
    'full', (r.capacity is not null and r.member_count >= r.capacity),
    'tutor', jsonb_build_object('id', b.id, 'name', b.display_name, 'logo', b.logo_url, 'level', b.tutor_level, 'verification', b.verification_level),
    'me', jsonb_build_object(
      'status', coalesce(m.status, 'none'), 'role', m.role, 'joined_at', m.joined_at,
      'auto_renew', sub.auto_renew, 'period_end', sub.current_period_end, 'can_refund', v_refund,
      'attended', exists (select 1 from public.room_session_attendance a where a.room_id = p_room and a.user_id = me),
      'reviewed', exists (select 1 from public.room_reviews rv where rv.room_id = p_room and rv.user_id = me)),
    'can_manage', v_manage,
    'problem', v_problem,
    'schedule', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'weekday', s.weekday, 'on_date', s.on_date,
                'start_time', s.start_time, 'duration_min', s.duration_min, 'mode', s.mode) order by s.weekday nulls last, s.on_date, s.start_time)
              from public.room_schedule s where s.room_id = p_room and s.active), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.room_detail(uuid) to authenticated;
revoke execute on function public.room_detail(uuid) from public, anon;
