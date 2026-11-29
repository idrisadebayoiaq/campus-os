-- Voice and video calls for personal chats and group chats (class, room, study group).
-- Everything goes through the RPCs below: the tables are read-only for the app, so nobody can
-- fake a call, answer for someone else or end somebody else's call from the client.
-- Audio and video travel through LiveKit; the livekit-token edge function checks call_participants.

-- One row per person per call.
create unique index if not exists call_participants_call_user_key on public.call_participants (call_id, user_id);
create index if not exists call_participants_user_status_idx on public.call_participants (user_id, status);
create index if not exists call_sessions_conversation_idx on public.call_sessions (conversation_id, status);

-- Read-only from the app.
drop policy if exists call_participants_insert on public.call_participants;
drop policy if exists call_participants_update on public.call_participants;
drop policy if exists call_sessions_insert_caller on public.call_sessions;
drop policy if exists call_sessions_update_participant on public.call_sessions;
revoke insert, update, delete, truncate on public.call_participants from authenticated, anon;
revoke insert, update, delete, truncate on public.call_sessions from authenticated, anon;

-- Live ringing: the app listens for its own call_participants rows.
do $$
declare
  t text;
begin
  foreach t in array array['call_sessions', 'call_participants'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ helpers ---

-- Closes the ringing notification once the call is answered, declined or over.
create or replace function public._call_clear_alerts(p_call uuid, p_user uuid default null)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.notifications set is_read = true
   where group_key = 'call_' || p_call and category = 'call' and not is_read
     and (p_user is null or user_id = p_user);
$$;
revoke all on function public._call_clear_alerts(uuid, uuid) from public, anon, authenticated;

-- Ends a call for everyone and tidies up the participants.
create or replace function public._call_finish(p_call uuid, p_by uuid, p_status text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.call_sessions
     set status = p_status, ended_at = now(), ended_by = p_by
   where id = p_call and status in ('ringing', 'active');
  if not found then return; end if;
  update public.call_participants set status = 'left', left_at = now() where call_id = p_call and status = 'joined';
  update public.call_participants set status = 'missed', responded_at = now() where call_id = p_call and status = 'ringing';
  perform public._call_clear_alerts(p_call);
end;
$$;
revoke all on function public._call_finish(uuid, uuid, text) from public, anon, authenticated;

-- ------------------------------------------------------------------- start ---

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
  if conv.kind not in ('direct', 'group') then
    raise exception 'Calls are for personal and group chats';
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
     and not public.is_blocked_between(me, cp.user_id);

  return jsonb_build_object('id', sid, 'room_name', room, 'media_type', p_media, 'conversation_id', p_conversation, 'joined_existing', false);
end;
$$;

-- ------------------------------------------------------------ answer / join ---

create or replace function public.answer_call(p_call uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  s public.call_sessions;
begin
  select * into s from public.call_sessions where id = p_call for update;
  if not found then raise exception 'Call not found'; end if;
  if s.status not in ('ringing', 'active') then raise exception 'This call has ended'; end if;
  if not exists (select 1 from public.call_participants where call_id = p_call and user_id = me) then
    raise exception 'You were not invited to this call';
  end if;
  update public.call_participants
     set status = 'joined', responded_at = now(), joined_at = coalesce(joined_at, now()), left_at = null
   where call_id = p_call and user_id = me;
  if s.status = 'ringing' then
    update public.call_sessions set status = 'active', answered_at = now() where id = p_call;
  end if;
  perform public._call_clear_alerts(p_call, me);
  return jsonb_build_object('id', s.id, 'room_name', s.room_name, 'media_type', s.media_type, 'conversation_id', s.conversation_id);
end;
$$;

create or replace function public.decline_call(p_call uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  s public.call_sessions;
begin
  select * into s from public.call_sessions where id = p_call for update;
  if not found or s.status <> 'ringing' then return; end if;
  update public.call_participants set status = 'declined', responded_at = now()
   where call_id = p_call and user_id = me and status = 'ringing';
  if not found then return; end if;
  perform public._call_clear_alerts(p_call, me);
  -- Everybody has said no: the caller's phone stops ringing.
  if not exists (select 1 from public.call_participants where call_id = p_call and status = 'ringing')
     and not exists (select 1 from public.call_participants where call_id = p_call and status = 'joined' and user_id <> s.caller_id) then
    perform public._call_finish(p_call, me, 'declined');
  end if;
end;
$$;

-- ---------------------------------------------------------------- end / leave ---

create or replace function public.end_call(p_call uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  s public.call_sessions;
  total int;
  joined int;
begin
  select * into s from public.call_sessions where id = p_call for update;
  if not found or s.status not in ('ringing', 'active') then return; end if;
  if not exists (select 1 from public.call_participants where call_id = p_call and user_id = me) then
    raise exception 'You are not in this call';
  end if;

  if s.status = 'ringing' then
    -- Only the caller can hang up a ringing call (nobody picked up).
    if s.caller_id = me then
      perform public._call_finish(p_call, me, 'missed');
    else
      perform public.decline_call(p_call);
    end if;
    return;
  end if;

  update public.call_participants set status = 'left', left_at = now()
   where call_id = p_call and user_id = me and status = 'joined';
  select count(*) into total from public.call_participants where call_id = p_call;
  select count(*) into joined from public.call_participants where call_id = p_call and status = 'joined';
  -- A one-to-one call ends for both; a group call ends when the last person leaves.
  if total <= 2 or joined <= 1 then
    perform public._call_finish(p_call, me, 'ended');
  else
    perform public._call_clear_alerts(p_call, me);
  end if;
end;
$$;

-- ------------------------------------------------------------------ read ---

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
    'is_group', coalesce(conv_kind, 'direct') = 'group',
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

-- Calls waiting for me right now (used when the app opens or comes back to the front).
create or replace function public.my_ringing_calls()
returns table (id uuid, media_type text, caller_id uuid, created_at timestamptz)
language sql
stable
security definer
set search_path to 'public'
as $$
  select s.id, s.media_type, s.caller_id, s.created_at
    from public.call_sessions s
    join public.call_participants cp on cp.call_id = s.id and cp.user_id = auth.uid()
   where s.status = 'ringing' and cp.status = 'ringing' and s.created_at > now() - interval '60 seconds'
   order by s.created_at desc;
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
         coalesce(c.kind = 'group', false),
         s.title,
         case when coalesce(c.kind = 'group', false) then coalesce(s.title, c.subject, 'Group call')
              else coalesce(nullif(trim(op.preferred_name), ''), nullif(trim(op.first_name), ''), nullif(trim(op.full_name), ''), 'Student') end,
         case when coalesce(c.kind = 'group', false) then null else op.avatar_url end,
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

create or replace function public.clear_my_call_history()
returns void
language sql
security definer
set search_path to 'public'
as $$
  delete from public.call_participants cp
   using public.call_sessions s
   where cp.user_id = auth.uid() and s.id = cp.call_id and s.status not in ('ringing', 'active');
$$;

-- ---------------------------------------------------------------- housekeeping ---

create or replace function public.call_sweep()
returns int
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r record;
  n int := 0;
begin
  -- Nobody picked up within a minute.
  for r in select id, caller_id from public.call_sessions where status = 'ringing' and created_at < now() - interval '50 seconds' loop
    perform public._call_finish(r.id, r.caller_id, 'missed');
    n := n + 1;
  end loop;
  -- Group calls already running: people who never answered are marked missed.
  update public.call_participants cp set status = 'missed', responded_at = now()
    from public.call_sessions s
   where s.id = cp.call_id and s.status = 'active' and cp.status = 'ringing' and s.created_at < now() - interval '50 seconds';
  -- Calls left open by a crashed phone.
  for r in select id, caller_id from public.call_sessions where status = 'active' and created_at < now() - interval '6 hours' loop
    perform public._call_finish(r.id, r.caller_id, 'ended');
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.call_sweep() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'campusos-call-sweep';
    perform cron.schedule('campusos-call-sweep', '* * * * *', 'select public.call_sweep()');
  end if;
end $$;

-- ----------------------------------------------------------------- push ---
-- A ringing call links straight to its call screen. A person who never answers gets a missed-call
-- alert no matter how the call ended; the old per-session trigger is replaced by a per-person one.

create or replace function public.trg_call_invite()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.call_sessions;
begin
  if new.role <> 'invitee' or new.status <> 'ringing' then
    return new;
  end if;
  select * into s from public.call_sessions where id = new.call_id;
  if not found or s.status <> 'ringing' then
    return new;
  end if;
  perform public._push(
    new.user_id,
    coalesce(nullif(trim(s.title), '') || ' · ', '') || public._person_name(s.caller_id)
      || case when s.media_type = 'video' then ' is video calling' else ' is calling' end,
    case when s.media_type = 'video' then 'Incoming video call' else 'Incoming voice call' end,
    '/call/' || s.id, 'call', s.caller_id, 'call_' || s.id
  );
  return new;
end;
$$;

drop trigger if exists call_sessions_missed_notify on public.call_sessions;

create or replace function public.trg_call_missed_person()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.call_sessions;
begin
  if new.status = 'missed' and old.status is distinct from 'missed' and new.role = 'invitee' then
    select * into s from public.call_sessions where id = new.call_id;
    if found then
      perform public._push(
        new.user_id,
        case when s.media_type = 'video' then 'Missed video call' else 'Missed voice call' end,
        coalesce(nullif(trim(s.title), '') || ' · ', '') || public._person_name(s.caller_id),
        '/calls', 'chat', s.caller_id, 'missed_' || s.id
      );
      perform public._call_clear_alerts(new.call_id, new.user_id);
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists call_participants_missed_notify on public.call_participants;
create trigger call_participants_missed_notify after update of status on public.call_participants
  for each row execute function public.trg_call_missed_person();

-- ---------------------------------------------------------------- grants ---

revoke all on function public.start_call(uuid, text) from public, anon;
revoke all on function public.answer_call(uuid) from public, anon;
revoke all on function public.decline_call(uuid) from public, anon;
revoke all on function public.end_call(uuid) from public, anon;
revoke all on function public.get_call(uuid) from public, anon;
revoke all on function public.my_ringing_calls() from public, anon;
revoke all on function public.my_calls(int) from public, anon;
revoke all on function public.clear_my_call_history() from public, anon;
grant execute on function public.start_call(uuid, text) to authenticated;
grant execute on function public.answer_call(uuid) to authenticated;
grant execute on function public.decline_call(uuid) to authenticated;
grant execute on function public.end_call(uuid) to authenticated;
grant execute on function public.get_call(uuid) to authenticated;
grant execute on function public.my_ringing_calls() to authenticated;
grant execute on function public.my_calls(int) to authenticated;
grant execute on function public.clear_my_call_history() to authenticated;
