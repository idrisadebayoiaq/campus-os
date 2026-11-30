-- Group chat privacy: public/private, join mode (open/request) and level limits.
--
--  * conversations.visibility      private (default) | public (discoverable via discover_groups only)
--  * conversations.join_mode       request (default) | open
--  * conversations.allowed_levels  {} = any level, else e.g. {'200'}; applies to join / request only.
--                                  Admins can still add anyone through group_add_members.
--  * group_join_requests           pending / approved / declined / cancelled
--
-- Public discovery goes ONLY through discover_groups(); conversations SELECT RLS is untouched
-- (participants / creator only). Writers are VOLATILE on purpose (PostgREST read-only txn gotcha).

/* ------------------------------------------------------------------ columns -- */

alter table public.conversations
  add column if not exists visibility text not null default 'private',
  add column if not exists join_mode text not null default 'request',
  add column if not exists allowed_levels text[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'conversations_visibility_check') then
    alter table public.conversations
      add constraint conversations_visibility_check check (visibility in ('private', 'public'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'conversations_join_mode_check') then
    alter table public.conversations
      add constraint conversations_join_mode_check check (join_mode in ('open', 'request'));
  end if;
end $$;

create index if not exists conversations_public_groups_idx
  on public.conversations (created_at desc)
  where kind = 'group' and visibility = 'public';

/* ------------------------------------------------------------ requests table -- */

create table if not exists public.group_join_requests (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  message text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  decided_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create unique index if not exists group_join_requests_one_pending
  on public.group_join_requests (conversation_id, user_id) where status = 'pending';
create index if not exists group_join_requests_conv_idx
  on public.group_join_requests (conversation_id, status, created_at);
create index if not exists group_join_requests_user_idx
  on public.group_join_requests (user_id, status);

alter table public.group_join_requests enable row level security;

/* ------------------------------------------------------------------ helpers -- */

create or replace function public._is_group_admin_of(p_conv uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conv and cp.user_id = auth.uid() and cp.role = 'admin'
  );
$$;

revoke all on function public._is_group_admin_of(uuid) from public, anon;
grant execute on function public._is_group_admin_of(uuid) to authenticated;

drop policy if exists group_join_requests_select on public.group_join_requests;
create policy group_join_requests_select on public.group_join_requests
  for select to authenticated
  using (user_id = auth.uid() or public._is_group_admin_of(conversation_id));

-- A student's level as digits ('200'), or null when unknown / exam-prep.
create or replace function public._member_level(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (select 1 from public.student_profiles sp where sp.user_id = p_user and sp.kind = 'exam_prep') then null
    else coalesce(
      (select public.level_digits(sp.academic_level) from public.student_profiles sp where sp.user_id = p_user),
      (select public.level_digits(cm.year_of_study) from public.campus_memberships cm
        where cm.user_id = p_user order by cm.is_primary desc, cm.created_at desc limit 1)
    )
  end;
$$;

revoke all on function public._member_level(uuid) from public, anon, authenticated;

-- Is this user blocked with the creator or any admin of the group?
create or replace function public._blocked_with_group_admin(p_conv uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conv and cp.role = 'admin' and public.is_blocked_between(p_user, cp.user_id)
  );
$$;

revoke all on function public._blocked_with_group_admin(uuid, uuid) from public, anon, authenticated;

create or replace function public._levels_label(p_levels text[])
returns text
language sql
immutable
set search_path = public
as $$
  select string_agg(l, ', ' order by l) || case when bool_and(l ~ '^[0-9]+$') then ' level' else '' end
  from unnest(p_levels) l;
$$;

revoke all on function public._levels_label(text[]) from public, anon, authenticated;

/* ----------------------------------------------------- protect the new columns -- */
-- conversations_update_participant lets any member UPDATE the row; keep the privacy
-- settings (and participant roles) writable only through the SECURITY DEFINER RPCs.

create or replace function public._guard_group_privacy()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') and (
       new.visibility is distinct from old.visibility
    or new.join_mode is distinct from old.join_mode
    or new.allowed_levels is distinct from old.allowed_levels
  ) then
    raise exception 'Use the group settings to change privacy';
  end if;
  return new;
end;
$$;

drop trigger if exists conversations_guard_privacy on public.conversations;
create trigger conversations_guard_privacy
  before update on public.conversations
  for each row execute function public._guard_group_privacy();

create or replace function public._guard_participant_role()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') and new.role is distinct from old.role then
    raise exception 'Only group admins can change roles';
  end if;
  return new;
end;
$$;

drop trigger if exists conversation_participants_guard_role on public.conversation_participants;
create trigger conversation_participants_guard_role
  before update on public.conversation_participants
  for each row execute function public._guard_participant_role();

-- Direct INSERTs into conversation_participants: the old policy let anyone add themselves to
-- ANY conversation (and any member add anyone). For groups, only the creator / an admin may
-- insert rows directly; everyone else goes through join_group / group_add_members.
create or replace function public._can_add_participant(p_conv uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select case
      when c.kind = 'group' then
        c.created_by = auth.uid()
        or exists (select 1 from public.conversation_participants cp
                    where cp.conversation_id = c.id and cp.user_id = auth.uid() and cp.role = 'admin')
      else
        p_user = auth.uid()
        or c.created_by = auth.uid()
        or exists (select 1 from public.conversation_participants cp
                    where cp.conversation_id = c.id and cp.user_id = auth.uid())
    end
    from public.conversations c where c.id = p_conv
  ), false);
$$;

revoke all on function public._can_add_participant(uuid, uuid) from public, anon;
grant execute on function public._can_add_participant(uuid, uuid) to authenticated;

drop policy if exists conversation_participants_insert_auth on public.conversation_participants;
create policy conversation_participants_insert_auth on public.conversation_participants
  for insert to authenticated
  with check (public._can_add_participant(conversation_id, user_id));

/* ----------------------------------------------------------- set_group_privacy -- */

create or replace function public.set_group_privacy(
  p_conversation uuid,
  p_visibility text default null,
  p_join_mode text default null,
  p_levels text[] default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c public.conversations := public._group_admin(p_conversation);
  who text := public._chat_display_name(me);
  lv text[];
  bad text[];
  new_vis text := coalesce(p_visibility, c.visibility);
  new_mode text := coalesce(p_join_mode, c.join_mode);
  new_levels text[] := c.allowed_levels;
begin
  if p_visibility is not null and p_visibility not in ('private', 'public') then
    raise exception 'Unknown visibility';
  end if;
  if p_join_mode is not null and p_join_mode not in ('open', 'request') then
    raise exception 'Unknown join setting';
  end if;

  if p_levels is not null then
    select coalesce(array_agg(distinct x order by x), '{}') into lv
      from (select public.level_digits(l) as x from unnest(p_levels) l) s
     where x is not null;
    select coalesce(array_agg(x), '{}') into bad
      from unnest(lv) x
     where x not in ('100', '200', '300', '400', '500', '600', '700', 'ND1', 'ND2', 'HND1', 'HND2', 'Postgraduate');
    if coalesce(array_length(bad, 1), 0) > 0 then raise exception 'Unknown level: %', bad[1]; end if;
    new_levels := lv;
  end if;

  update public.conversations
     set visibility = new_vis, join_mode = new_mode, allowed_levels = new_levels
   where id = p_conversation;

  -- A group that is no longer public can't have people waiting to get in.
  if new_vis = 'private' then
    update public.group_join_requests
       set status = 'cancelled', decided_at = now()
     where conversation_id = p_conversation and status = 'pending';
  end if;

  if new_vis is distinct from c.visibility then
    perform public._group_system_message(p_conversation, who || case when new_vis = 'public' then ' made the group public' else ' made the group private' end);
  end if;
  if new_mode is distinct from c.join_mode and new_vis = 'public' then
    perform public._group_system_message(p_conversation, who || case when new_mode = 'open' then ' let anyone join the group' else ' set the group to join by request' end);
  end if;
  if new_levels is distinct from c.allowed_levels then
    perform public._group_system_message(
      p_conversation,
      who || case when coalesce(array_length(new_levels, 1), 0) = 0 then ' opened the group to any level'
                  else ' limited joining to ' || public._levels_label(new_levels) || ' students' end
    );
  end if;
end;
$$;

revoke all on function public.set_group_privacy(uuid, text, text, text[]) from public, anon;
grant execute on function public.set_group_privacy(uuid, text, text, text[]) to authenticated;

/* ------------------------------------------------------------- discover_groups -- */

create or replace function public.discover_groups(p_query text default null, p_limit int default 30)
returns table (
  id uuid,
  name text,
  avatar_url text,
  description text,
  member_count int,
  visibility text,
  join_mode text,
  allowed_levels text[],
  my_status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  lvl text;
  q text := nullif(trim(coalesce(p_query, '')), '');
  lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
begin
  if me is null then raise exception 'Sign in first'; end if;
  lvl := public._member_level(me);

  return query
  select s.id, s.name, s.avatar_url, s.description, s.member_count, s.visibility, s.join_mode, s.allowed_levels,
         case
           when s.is_member then 'member'
           when s.is_pending then 'pending'
           when coalesce(array_length(s.allowed_levels, 1), 0) > 0 and (lvl is null or not (lvl = any (s.allowed_levels))) then 'level_blocked'
           when s.join_mode = 'open' then 'can_join'
           else 'can_request'
         end
  from (
    select c.id,
           coalesce(nullif(trim(c.subject), ''), 'Group') as name,
           c.avatar_url, c.description,
           (select count(*)::int from public.conversation_participants cp where cp.conversation_id = c.id) as member_count,
           c.visibility, c.join_mode, c.allowed_levels, c.created_at,
           exists (select 1 from public.conversation_participants cp where cp.conversation_id = c.id and cp.user_id = me) as is_member,
           exists (select 1 from public.group_join_requests r where r.conversation_id = c.id and r.user_id = me and r.status = 'pending') as is_pending
      from public.conversations c
     where c.kind = 'group'
       and c.visibility = 'public'
       and (q is null or c.subject ilike '%' || q || '%' or c.description ilike '%' || q || '%')
       and not public._blocked_with_group_admin(c.id, me)
  ) s
  order by s.is_member, s.member_count desc, s.created_at desc
  limit lim;
end;
$$;

revoke all on function public.discover_groups(text, int) from public, anon;
grant execute on function public.discover_groups(text, int) to authenticated;

/* ------------------------------------------------------------------ join_group -- */
-- Returns 'member' (already in), 'joined' (open group) or 'requested'.

create or replace function public.join_group(p_conversation uuid, p_message text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c public.conversations;
  lvl text;
  who text;
  total int;
  msg text := nullif(trim(coalesce(p_message, '')), '');
  a record;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if msg is not null and length(msg) > 300 then raise exception 'Keep your message under 300 characters'; end if;

  select * into c from public.conversations where id = p_conversation for update;
  if not found or c.kind <> 'group' then raise exception 'This group isn''t available'; end if;

  if exists (select 1 from public.conversation_participants where conversation_id = p_conversation and user_id = me) then
    return 'member';
  end if;

  if c.visibility <> 'public' then raise exception 'This group is private'; end if;
  if public._blocked_with_group_admin(p_conversation, me) then raise exception 'This group isn''t available'; end if;

  if coalesce(array_length(c.allowed_levels, 1), 0) > 0 then
    lvl := public._member_level(me);
    if lvl is null then
      raise exception 'This group is for % students. Add your level to your profile to join.', public._levels_label(c.allowed_levels);
    elsif not (lvl = any (c.allowed_levels)) then
      raise exception 'This group is for % students', public._levels_label(c.allowed_levels);
    end if;
  end if;

  who := public._chat_display_name(me);

  if c.join_mode = 'open' then
    select count(*) into total from public.conversation_participants where conversation_id = p_conversation;
    if total >= 256 then raise exception 'This group is full'; end if;
    insert into public.conversation_participants (conversation_id, user_id, role, last_read_at)
    values (p_conversation, me, 'member', now())
    on conflict do nothing;
    update public.group_join_requests
       set status = 'cancelled', decided_at = now()
     where conversation_id = p_conversation and user_id = me and status = 'pending';
    perform public._group_system_message(p_conversation, who || ' joined');
    return 'joined';
  end if;

  if exists (select 1 from public.group_join_requests where conversation_id = p_conversation and user_id = me and status = 'pending') then
    return 'requested';
  end if;

  insert into public.group_join_requests (conversation_id, user_id, message)
  values (p_conversation, me, msg);

  for a in
    select cp.user_id from public.conversation_participants cp
     where cp.conversation_id = p_conversation and cp.role = 'admin'
  loop
    perform public.notify_user(
      a.user_id,
      'Join request',
      who || ' wants to join ' || coalesce(nullif(trim(c.subject), ''), 'your group'),
      '/inbox/join-requests?id=' || p_conversation
    );
  end loop;
  return 'requested';
end;
$$;

revoke all on function public.join_group(uuid, text) from public, anon;
grant execute on function public.join_group(uuid, text) to authenticated;

/* ---------------------------------------------------- group_join_requests_for -- */

create or replace function public.group_join_requests_for(p_conversation uuid)
returns table (
  id uuid,
  user_id uuid,
  name text,
  avatar_url text,
  message text,
  level text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._group_admin(p_conversation);
  return query
  select r.id, r.user_id,
         coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), nullif(trim(p.full_name), ''), 'Student'),
         p.avatar_url, r.message, public._member_level(r.user_id), r.created_at
    from public.group_join_requests r
    left join public.profiles p on p.id = r.user_id
   where r.conversation_id = p_conversation and r.status = 'pending'
   order by r.created_at;
end;
$$;

revoke all on function public.group_join_requests_for(uuid) from public, anon;
grant execute on function public.group_join_requests_for(uuid) to authenticated;

/* ----------------------------------------------------------- respond_group_join -- */

create or replace function public.respond_group_join(p_request uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  r public.group_join_requests;
  c public.conversations;
  total int;
  title text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into r from public.group_join_requests where id = p_request for update;
  if not found then raise exception 'Request not found'; end if;
  c := public._group_admin(r.conversation_id);
  if r.status <> 'pending' then raise exception 'This request was already handled'; end if;
  title := coalesce(nullif(trim(c.subject), ''), 'the group');

  if coalesce(p_approve, false) then
    if public.is_blocked_between(me, r.user_id) then raise exception 'You can''t approve this person'; end if;
    if not exists (select 1 from public.conversation_participants where conversation_id = r.conversation_id and user_id = r.user_id) then
      select count(*) into total from public.conversation_participants where conversation_id = r.conversation_id;
      if total >= 256 then raise exception 'This group is full'; end if;
      insert into public.conversation_participants (conversation_id, user_id, role, last_read_at)
      values (r.conversation_id, r.user_id, 'member', now());
      perform public._group_system_message(r.conversation_id, public._chat_display_name(r.user_id) || ' joined');
    end if;
    update public.group_join_requests
       set status = 'approved', decided_by = me, decided_at = now()
     where id = p_request;
    perform public.notify_user(r.user_id, 'Request approved', 'You can now chat in ' || title || '.', '/inbox/' || r.conversation_id);
  else
    update public.group_join_requests
       set status = 'declined', decided_by = me, decided_at = now()
     where id = p_request;
    perform public.notify_user(r.user_id, 'Request declined', 'Your request to join ' || title || ' wasn''t approved.', null);
  end if;
end;
$$;

revoke all on function public.respond_group_join(uuid, boolean) from public, anon;
grant execute on function public.respond_group_join(uuid, boolean) to authenticated;

/* ------------------------------------------------------------ cancel_group_join -- */

create or replace function public.cancel_group_join(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  update public.group_join_requests
     set status = 'cancelled', decided_at = now()
   where conversation_id = p_conversation and user_id = auth.uid() and status = 'pending';
end;
$$;

revoke all on function public.cancel_group_join(uuid) from public, anon;
grant execute on function public.cancel_group_join(uuid) to authenticated;

/* ------------------------------------------------------------------ group_info -- */
-- Same payload as before + visibility, join_mode, allowed_levels, pending_requests (admins).

create or replace function public.group_info(p_conversation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c public.conversations;
  mine public.conversation_participants;
begin
  if me is null then return null; end if;
  select * into c from public.conversations where id = p_conversation;
  if not found then return null; end if;
  select * into mine from public.conversation_participants where conversation_id = p_conversation and user_id = me;
  if not found then return null; end if;

  return jsonb_build_object(
    'id', c.id,
    'kind', c.kind,
    'name', c.subject,
    'description', c.description,
    'avatar_url', c.avatar_url,
    'created_at', c.created_at,
    'created_by', c.created_by,
    'created_by_name', case when c.created_by is null then null else public._chat_display_name(c.created_by) end,
    'send_policy', c.send_policy,
    'visibility', c.visibility,
    'join_mode', c.join_mode,
    'allowed_levels', to_jsonb(c.allowed_levels),
    'pending_requests', case
      when c.kind = 'group' and mine.role = 'admin'
        then (select count(*) from public.group_join_requests r where r.conversation_id = p_conversation and r.status = 'pending')
      else 0 end,
    'my_role', mine.role,
    'muted', mine.muted,
    'member_count', (select count(*) from public.conversation_participants where conversation_id = p_conversation),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', cp.user_id,
        'role', cp.role,
        'joined_at', cp.joined_at,
        'name', coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), nullif(trim(p.full_name), ''), 'Student'),
        'avatar_url', p.avatar_url
      ) order by (cp.role in ('admin', 'owner_business')) desc, cp.joined_at, cp.user_id)
      from public.conversation_participants cp
      left join public.profiles p on p.id = cp.user_id
      where cp.conversation_id = p_conversation
    ), '[]'::jsonb),
    'media', (
      select jsonb_build_object(
        'images', count(*) filter (where a.kind = 'image'),
        'videos', count(*) filter (where a.kind = 'video'),
        'audio', count(*) filter (where a.kind = 'audio'),
        'files', count(*) filter (where a.kind = 'file'),
        'total', count(*)
      ) from public.message_attachments a where a.conversation_id = p_conversation
    ),
    'recent_media', coalesce((
      select jsonb_agg(jsonb_build_object('path', m.path, 'kind', m.kind) order by m.created_at desc)
      from (
        select a.path, a.kind, a.created_at from public.message_attachments a
         where a.conversation_id = p_conversation and a.kind in ('image', 'video')
         order by a.created_at desc limit 8
      ) m
    ), '[]'::jsonb),
    'starred', (
      select count(*) from public.message_stars s
        join public.messages m on m.id = s.message_id
       where s.user_id = me and m.conversation_id = p_conversation
    )
  );
end;
$$;

revoke all on function public.group_info(uuid) from public, anon;
grant execute on function public.group_info(uuid) to authenticated;
