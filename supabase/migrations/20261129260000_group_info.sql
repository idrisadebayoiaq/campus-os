-- WhatsApp-style contact and group info: one call that returns everything the info
-- screen needs, plus the admin tools a group needs (rename, photo, description, who
-- can send, add people, make or remove admins, remove people, leave).

alter table public.conversations
  add column if not exists description text,
  add column if not exists avatar_url text;

-- ------------------------------------------------------------------ helpers ---

create or replace function public._chat_display_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), nullif(trim(p.full_name), ''), 'Student')
    from public.profiles p where p.id = p_user;
$$;
revoke all on function public._chat_display_name(uuid) from public, anon, authenticated;

create or replace function public._group_system_message(p_conv uuid, p_body text)
returns void
language sql
security definer
set search_path to 'public'
as $$
  insert into public.messages (conversation_id, sender_id, message_type, body)
  values (p_conv, null, 'system', p_body);
$$;
revoke all on function public._group_system_message(uuid, text) from public, anon, authenticated;

-- Raises unless the caller is an admin of this (plain group) chat. Returns the chat.
create or replace function public._group_admin(p_conv uuid)
returns public.conversations
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  c public.conversations;
  r text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into c from public.conversations where id = p_conv;
  if not found then raise exception 'Group not found'; end if;
  if c.kind <> 'group' then raise exception 'This is not a group chat'; end if;
  select role into r from public.conversation_participants where conversation_id = p_conv and user_id = me;
  if not found then raise exception 'You are not in this group'; end if;
  if coalesce(r, '') <> 'admin' then raise exception 'Only group admins can do this'; end if;
  return c;
end;
$$;
revoke all on function public._group_admin(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- group info ---

create or replace function public.group_info(p_conversation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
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
grant execute on function public.group_info(uuid) to authenticated;

-- Groups you and this person are both in ("3 groups in common").
create or replace function public.groups_in_common(p_user uuid)
returns table (id uuid, name text, avatar_url text, members int)
language sql
stable
security definer
set search_path to 'public'
as $$
  select c.id, coalesce(nullif(trim(c.subject), ''), 'Group'), c.avatar_url,
         (select count(*)::int from public.conversation_participants x where x.conversation_id = c.id)
    from public.conversations c
   where c.kind = 'group'
     and exists (select 1 from public.conversation_participants a where a.conversation_id = c.id and a.user_id = auth.uid())
     and exists (select 1 from public.conversation_participants b where b.conversation_id = c.id and b.user_id = p_user)
   order by c.updated_at desc
   limit 30;
$$;
grant execute on function public.groups_in_common(uuid) to authenticated;

-- ------------------------------------------------------------- admin tools ---

create or replace function public.group_update(
  p_conversation uuid,
  p_name text default null,
  p_description text default null,
  p_avatar_url text default null,
  p_send_policy text default null
) returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  c public.conversations := public._group_admin(p_conversation);
  who text := public._chat_display_name(me);
  nm text := nullif(trim(coalesce(p_name, '')), '');
begin
  if p_name is not null and nm is null then raise exception 'A group needs a name'; end if;
  if nm is not null and length(nm) > 80 then raise exception 'Keep the group name under 80 characters'; end if;
  if p_description is not null and length(p_description) > 500 then raise exception 'Keep the description under 500 characters'; end if;
  if p_send_policy is not null and p_send_policy not in ('all', 'admins') then raise exception 'Unknown setting'; end if;

  update public.conversations set
    subject = coalesce(nm, subject),
    description = case when p_description is null then description else nullif(trim(p_description), '') end,
    avatar_url = case when p_avatar_url is null then avatar_url else nullif(trim(p_avatar_url), '') end,
    send_policy = coalesce(p_send_policy, send_policy)
  where id = p_conversation;

  if nm is not null and nm is distinct from c.subject then
    perform public._group_system_message(p_conversation, who || ' changed the group name to “' || nm || '”');
  end if;
  if p_avatar_url is not null and nullif(trim(p_avatar_url), '') is distinct from c.avatar_url then
    perform public._group_system_message(p_conversation, who || case when nullif(trim(p_avatar_url), '') is null then ' removed the group photo' else ' changed the group photo' end);
  end if;
  if p_description is not null and nullif(trim(p_description), '') is distinct from c.description then
    perform public._group_system_message(p_conversation, who || ' changed the group description');
  end if;
  if p_send_policy is not null and p_send_policy is distinct from c.send_policy then
    perform public._group_system_message(p_conversation, who || case when p_send_policy = 'admins' then ' set the group so only admins can send messages' else ' let everyone send messages' end);
  end if;
end;
$$;
grant execute on function public.group_update(uuid, text, text, text, text) to authenticated;

create or replace function public.group_add_members(p_conversation uuid, p_users uuid[])
returns int
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  c public.conversations := public._group_admin(p_conversation);
  who text := public._chat_display_name(me);
  fresh uuid[];
  total int;
  names text;
  u uuid;
begin
  select coalesce(array_agg(x), '{}') into fresh from (
    select distinct u2 as x from unnest(coalesce(p_users, '{}')) u2
     where u2 <> me
       and exists (select 1 from public.profiles p where p.id = u2)
       and not exists (select 1 from public.conversation_participants cp where cp.conversation_id = p_conversation and cp.user_id = u2)
       and not public.is_blocked_between(me, u2)
  ) s;
  if coalesce(array_length(fresh, 1), 0) = 0 then return 0; end if;

  select count(*) into total from public.conversation_participants where conversation_id = p_conversation;
  if total + array_length(fresh, 1) > 256 then raise exception 'A group can have up to 256 people'; end if;

  insert into public.conversation_participants (conversation_id, user_id, role)
  select p_conversation, x, 'member' from unnest(fresh) x;

  select string_agg(public._chat_display_name(x), ', ') into names from (select x from unnest(fresh) x limit 3) t;
  perform public._group_system_message(
    p_conversation,
    who || ' added ' || names || case when array_length(fresh, 1) > 3 then ' and ' || (array_length(fresh, 1) - 3) || ' more' else '' end
  );
  foreach u in array fresh loop
    perform public._push(u, 'Added to ' || coalesce(nullif(trim(c.subject), ''), 'a group'), who || ' added you to the group.',
      '/inbox/' || p_conversation, 'chat', me, 'group_add_' || p_conversation);
  end loop;
  return array_length(fresh, 1);
end;
$$;
grant execute on function public.group_add_members(uuid, uuid[]) to authenticated;

create or replace function public.group_set_admin(p_conversation uuid, p_user uuid, p_admin boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  c public.conversations := public._group_admin(p_conversation);
  who text := public._chat_display_name(me);
  target text;
begin
  select role into target from public.conversation_participants where conversation_id = p_conversation and user_id = p_user;
  if not found then raise exception 'That person is not in the group'; end if;
  if p_admin then
    if target = 'admin' then return; end if;
    update public.conversation_participants set role = 'admin' where conversation_id = p_conversation and user_id = p_user;
    perform public._group_system_message(p_conversation, who || ' made ' || public._chat_display_name(p_user) || ' an admin');
    perform public._push(p_user, 'You are now a group admin', 'In ' || coalesce(nullif(trim(c.subject), ''), 'the group'), '/inbox/' || p_conversation, 'chat', me, 'group_admin_' || p_conversation);
  else
    if target <> 'admin' then return; end if;
    if p_user = c.created_by and p_user <> me then raise exception 'The person who made the group stays an admin'; end if;
    if p_user <> me and me <> c.created_by then raise exception 'Only the person who made the group can remove another admin'; end if;
    if p_user = me and not exists (select 1 from public.conversation_participants where conversation_id = p_conversation and role = 'admin' and user_id <> me) then
      raise exception 'Make someone else an admin before you step down';
    end if;
    update public.conversation_participants set role = 'member' where conversation_id = p_conversation and user_id = p_user;
    perform public._group_system_message(p_conversation, who || ' removed ' || case when p_user = me then 'themselves' else public._chat_display_name(p_user) end || ' as admin');
  end if;
end;
$$;
grant execute on function public.group_set_admin(uuid, uuid, boolean) to authenticated;

create or replace function public.group_remove_member(p_conversation uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  c public.conversations := public._group_admin(p_conversation);
  who text := public._chat_display_name(me);
  target text;
begin
  if p_user = me then raise exception 'Use Exit group to leave'; end if;
  select role into target from public.conversation_participants where conversation_id = p_conversation and user_id = p_user;
  if not found then return; end if;
  if target = 'admin' and me <> c.created_by then raise exception 'Only the person who made the group can remove an admin'; end if;
  if p_user = c.created_by then raise exception 'The person who made the group cannot be removed'; end if;
  delete from public.conversation_participants where conversation_id = p_conversation and user_id = p_user;
  perform public._group_system_message(p_conversation, who || ' removed ' || public._chat_display_name(p_user));
end;
$$;
grant execute on function public.group_remove_member(uuid, uuid) to authenticated;

create or replace function public.leave_group(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  c public.conversations;
  r text;
  next_admin uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into c from public.conversations where id = p_conversation;
  if not found or c.kind <> 'group' then raise exception 'This is not a group chat'; end if;
  select role into r from public.conversation_participants where conversation_id = p_conversation and user_id = me;
  if not found then return; end if;

  delete from public.conversation_participants where conversation_id = p_conversation and user_id = me;
  perform public._group_system_message(p_conversation, public._chat_display_name(me) || ' left');

  -- A group is never left without an admin: the longest-standing member steps up.
  if not exists (select 1 from public.conversation_participants where conversation_id = p_conversation and role = 'admin') then
    select user_id into next_admin from public.conversation_participants
     where conversation_id = p_conversation order by joined_at, user_id limit 1;
    if next_admin is not null then
      update public.conversation_participants set role = 'admin' where conversation_id = p_conversation and user_id = next_admin;
      perform public._group_system_message(p_conversation, public._chat_display_name(next_admin) || ' is now an admin');
    end if;
  end if;
end;
$$;
grant execute on function public.leave_group(uuid) to authenticated;
