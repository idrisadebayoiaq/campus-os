-- Calls in class and room chats, a cap on how many phones ring, and a way to see a live call.

create or replace function public.start_call(p_conversation uuid, p_media text default 'voice')
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  conv public.conversations;
  my_role text;
  existing public.call_sessions;
  other uuid;
  sid uuid;
  room text;
begin
  if me is null then raise exception 'Sign in to make calls'; end if;
  if p_media not in ('voice', 'video') then raise exception 'Unknown call type'; end if;

  select * into conv from public.conversations where id = p_conversation;
  if not found then raise exception 'Chat not found'; end if;
  if conv.kind not in ('direct', 'group', 'class', 'room') then
    raise exception 'Calls are for personal, group, class and room chats';
  end if;

  select role into my_role from public.conversation_participants where conversation_id = p_conversation and user_id = me;
  if not found then raise exception 'You are not in this chat'; end if;

  -- A call is already going on in this chat: join it instead of starting another.
  select * into existing from public.call_sessions
   where conversation_id = p_conversation and status in ('ringing', 'active')
   order by created_at desc limit 1 for update;
  if found then
    insert into public.call_participants (call_id, user_id, role, status, joined_at, responded_at)
    values (existing.id, me, case when existing.caller_id = me then 'caller' else 'invitee' end, 'joined', now(), now())
    on conflict (call_id, user_id) do update
      set status = 'joined', joined_at = coalesce(public.call_participants.joined_at, now()), left_at = null, responded_at = now();
    if existing.status = 'ringing' and existing.caller_id <> me then
      update public.call_sessions set status = 'active', answered_at = now() where id = existing.id;
    end if;
    perform public._call_clear_alerts(existing.id, me);
    return jsonb_build_object('id', existing.id, 'room_name', existing.room_name, 'media_type', existing.media_type,
      'conversation_id', p_conversation, 'joined_existing', true);
  end if;

  if conv.send_policy = 'admins' and coalesce(my_role, '') not in ('admin', 'owner_business') then
    raise exception 'Only admins can start calls in this chat';
  end if;

  if conv.kind = 'direct' then
    select user_id into other from public.conversation_participants where conversation_id = p_conversation and user_id <> me limit 1;
    if other is null then raise exception 'Nobody to call'; end if;
    if public.is_blocked_between(me, other) then raise exception 'You cannot call this person'; end if;
    if exists (
      select 1 from public.call_participants cp join public.call_sessions s on s.id = cp.call_id
       where cp.user_id = other and cp.status = 'joined' and s.status = 'active'
    ) then
      raise exception 'They are on another call';
    end if;
  elsif not exists (select 1 from public.conversation_participants where conversation_id = p_conversation and user_id <> me) then
    raise exception 'Nobody else is in this chat';
  end if;

  -- You can only be in one call at a time.
  update public.call_sessions s set status = 'ended', ended_at = now(), ended_by = me
   where s.caller_id = me and s.status = 'ringing';

  room := 'call_' || replace(gen_random_uuid()::text, '-', '');
  insert into public.call_sessions (conversation_id, room_name, caller_id, media_type, status, title)
  values (p_conversation, room, me, p_media, 'ringing', nullif(trim(conv.subject), ''))
  returning id into sid;

  insert into public.call_participants (call_id, user_id, role, status, joined_at, responded_at)
  values (sid, me, 'caller', 'joined', now(), now());

  -- The invite trigger sends each of these people a push that rings.
  insert into public.call_participants (call_id, user_id, role, status)
  select sid, cp.user_id, 'invitee', 'ringing'
    from public.conversation_participants cp
   where cp.conversation_id = p_conversation and cp.user_id <> me
     and not public.is_blocked_between(me, cp.user_id)
   order by (cp.role in ('admin', 'owner_business')) desc, cp.user_id
   limit 49;

  return jsonb_build_object('id', sid, 'room_name', room, 'media_type', p_media, 'conversation_id', p_conversation, 'joined_existing', false);
end;
$$;

create or replace function public.get_call(p_call uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  s public.call_sessions;
  mine public.call_participants;
  conv_kind text;
begin
  select * into s from public.call_sessions where id = p_call;
  if not found then return null; end if;
  select * into mine from public.call_participants where call_id = p_call and user_id = me;
  if not found then return null; end if;
  select kind into conv_kind from public.conversations where id = s.conversation_id;
  return jsonb_build_object(
    'id', s.id,
    'status', s.status,
    'media_type', s.media_type,
    'conversation_id', s.conversation_id,
    'title', s.title,
    'caller_id', s.caller_id,
    'created_at', s.created_at,
    'answered_at', s.answered_at,
    'ended_at', s.ended_at,
    'is_group', coalesce(conv_kind, 'direct') <> 'direct',
    'kind', conv_kind,
    'my_status', mine.status,
    'my_role', mine.role,
    'participants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', cp.user_id,
        'status', cp.status,
        'role', cp.role,
        'name', coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), nullif(trim(p.full_name), ''), 'Student'),
        'avatar_url', p.avatar_url
      ) order by (cp.role = 'caller') desc, cp.invited_at)
      from public.call_participants cp left join public.profiles p on p.id = cp.user_id
      where cp.call_id = p_call
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.my_calls(p_limit int default 40)
returns table (
  id uuid, conversation_id uuid, media_type text, direction text, outcome text, is_group boolean,
  title text, peer_name text, peer_avatar text, people int, created_at timestamptz, duration_seconds int, ongoing boolean
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select s.id, s.conversation_id, s.media_type,
         case when s.caller_id = auth.uid() then 'outgoing' else 'incoming' end,
         case
           when s.status in ('ringing', 'active') and mine.status in ('ringing', 'joined') then 'ongoing'
           when s.caller_id = auth.uid() then
             case when s.answered_at is null then (case when s.status = 'declined' then 'declined' else 'no_answer' end) else 'answered' end
           when mine.status = 'declined' then 'declined'
           when mine.status = 'missed' or mine.joined_at is null then 'missed'
           else 'answered' end,
         coalesce(c.kind <> 'direct', false),
         s.title,
         case when coalesce(c.kind <> 'direct', false) then coalesce(s.title, c.subject, 'Group call')
              else coalesce(nullif(trim(op.preferred_name), ''), nullif(trim(op.first_name), ''), nullif(trim(op.full_name), ''), 'Student') end,
         case when coalesce(c.kind <> 'direct', false) then null else op.avatar_url end,
         (select count(*)::int from public.call_participants x where x.call_id = s.id),
         s.created_at,
         case when s.answered_at is not null and s.ended_at is not null then greatest(0, extract(epoch from (s.ended_at - s.answered_at))::int) else null end,
         (s.status in ('ringing', 'active') and mine.status in ('ringing', 'joined'))
    from public.call_participants mine
    join public.call_sessions s on s.id = mine.call_id
    left join public.conversations c on c.id = s.conversation_id
    left join lateral (
      select p.* from public.call_participants o join public.profiles p on p.id = o.user_id
       where o.call_id = s.id and o.user_id <> auth.uid()
       order by (o.role = 'caller') desc limit 1
    ) op on true
   where mine.user_id = auth.uid()
   order by s.created_at desc
   limit greatest(1, least(coalesce(p_limit, 40), 100));
$$;

-- Is there a call going on in this chat right now? Any member can ask, so people
-- who were not rung (big class or room chats) can still see it and join.
create or replace function public.conversation_live_call(p_conversation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  s public.call_sessions;
begin
  if auth.uid() is null then return null; end if;
  if not exists (select 1 from public.conversation_participants where conversation_id = p_conversation and user_id = auth.uid()) then
    return null;
  end if;
  select * into s from public.call_sessions
   where conversation_id = p_conversation and status in ('ringing', 'active')
     and created_at > now() - interval '12 hours'
   order by created_at desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object(
    'id', s.id, 'media_type', s.media_type, 'status', s.status,
    'in_call', (select count(*) from public.call_participants where call_id = s.id and status = 'joined')
  );
end;
$$;
grant execute on function public.conversation_live_call(uuid) to authenticated;