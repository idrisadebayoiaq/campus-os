-- Phase 6 (AI study from notes) and the backend of Phase 7 (CampusOS Business app).
-- The Business app screens are built later; everything it needs on the server is here.

-- ---------------------------------------------------------------------------
-- Phase 6: study notes
-- ---------------------------------------------------------------------------
create table if not exists public.study_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  source_kind text not null default 'text' check (source_kind in ('text', 'pdf', 'image', 'room_file')),
  source_bucket text,
  source_path text,
  source_ref uuid,
  mime text,
  text_content text not null default '',
  extracted boolean not null default false,
  char_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists study_notes_user_idx on public.study_notes (user_id, created_at desc);

create table if not exists public.study_note_outputs (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.study_notes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('summary', 'flashcards', 'questions', 'revise', 'quiz_draft', 'answer')),
  content jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists study_note_outputs_note_idx on public.study_note_outputs (note_id, created_at desc);

create table if not exists public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default ((now() at time zone 'Africa/Lagos')::date),
  feature text not null,
  uses integer not null default 0,
  primary key (user_id, day, feature)
);

alter table public.study_notes enable row level security;
alter table public.study_note_outputs enable row level security;
alter table public.ai_usage enable row level security;

revoke all on public.study_notes, public.study_note_outputs, public.ai_usage from anon, authenticated;
grant select on public.study_notes, public.study_note_outputs, public.ai_usage to authenticated;
grant all on public.study_notes, public.study_note_outputs, public.ai_usage to service_role;

drop policy if exists study_notes_own on public.study_notes;
create policy study_notes_own on public.study_notes for select to authenticated using (user_id = auth.uid());
drop policy if exists study_note_outputs_own on public.study_note_outputs;
create policy study_note_outputs_own on public.study_note_outputs for select to authenticated using (user_id = auth.uid());
drop policy if exists ai_usage_own on public.ai_usage;
create policy ai_usage_own on public.ai_usage for select to authenticated using (user_id = auth.uid());

-- Private bucket for the student's own uploads (folder = their user id).
insert into storage.buckets (id, name, public, file_size_limit)
values ('study-notes', 'study-notes', false, 20971520)
on conflict (id) do nothing;

drop policy if exists study_notes_storage_rw on storage.objects;
create policy study_notes_storage_rw on storage.objects for all to authenticated
  using (bucket_id = 'study-notes'
         and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  then (storage.foldername(name))[1]::uuid = auth.uid() else false end)
  with check (bucket_id = 'study-notes'
         and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  then (storage.foldername(name))[1]::uuid = auth.uid() else false end);

-- Add a note: pasted text, an uploaded PDF or photo, or a file from a room the student is in.
create or replace function public.add_study_note(
  p_title text,
  p_kind text default 'text',
  p_path text default null,
  p_text text default '',
  p_ref uuid default null,
  p_mime text default null
)
returns public.study_notes
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  n public.study_notes;
  v_text text := left(coalesce(p_text, ''), 120000);
  v_bucket text;
  v_path text := nullif(trim(coalesce(p_path, '')), '');
  rf public.room_files;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if p_kind not in ('text', 'pdf', 'image', 'room_file') then raise exception 'Unknown note type'; end if;
  if (select count(*) from public.study_notes where user_id = me) >= 200 then
    raise exception 'You have reached 200 notes. Delete some to add more.';
  end if;
  if p_kind = 'text' then
    if char_length(trim(v_text)) < 20 then raise exception 'Paste a bit more text (at least 20 characters)'; end if;
  elsif p_kind in ('pdf', 'image') then
    if v_path is null or v_path not like me::text || '/%' then raise exception 'Upload the file first'; end if;
    v_bucket := 'study-notes';
  else
    select * into rf from public.room_files where id = p_ref;
    if not found then raise exception 'File not found'; end if;
    if not (public.is_room_member(rf.room_id, me) or public.can_manage_room(rf.room_id)) then raise exception 'Join the room to use its files'; end if;
    v_bucket := 'room-files';
    v_path := rf.path;
    p_mime := coalesce(p_mime, rf.mime);
  end if;
  insert into public.study_notes (user_id, title, source_kind, source_bucket, source_path, source_ref, mime, text_content, extracted, char_count)
  values (me, left(trim(coalesce(nullif(p_title, ''), 'My notes')), 120), p_kind, v_bucket, v_path, p_ref, p_mime, v_text,
          p_kind = 'text', char_length(v_text))
  returning * into n;
  return n;
end;
$$;

create or replace function public.rename_study_note(p_note uuid, p_title text)
returns void
language sql security definer
set search_path = public
as $$
  update public.study_notes set title = left(trim(p_title), 120), updated_at = now()
   where id = p_note and user_id = auth.uid() and char_length(trim(coalesce(p_title, ''))) > 0;
$$;

create or replace function public.delete_study_note(p_note uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  n public.study_notes;
begin
  select * into n from public.study_notes where id = p_note and user_id = auth.uid();
  if not found then return; end if;
  if n.source_bucket = 'study-notes' and n.source_path is not null then
    delete from storage.objects where bucket_id = 'study-notes' and name = n.source_path;
  end if;
  delete from public.study_notes where id = p_note;
end;
$$;

create or replace function public.list_study_notes()
returns table (id uuid, title text, source_kind text, extracted boolean, char_count integer, created_at timestamptz, outputs jsonb)
language sql stable security definer
set search_path = public
as $$
  select n.id, n.title, n.source_kind, n.extracted, n.char_count, n.created_at,
         coalesce((select jsonb_object_agg(o.kind, o.cnt) from (
            select x.kind, count(*) cnt from public.study_note_outputs x where x.note_id = n.id group by x.kind) o), '{}'::jsonb)
    from public.study_notes n
   where n.user_id = auth.uid()
   order by n.created_at desc;
$$;

create or replace function public.get_study_note(p_note uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  n public.study_notes;
begin
  select * into n from public.study_notes where id = p_note and user_id = auth.uid();
  if not found then raise exception 'Note not found'; end if;
  return jsonb_build_object(
    'id', n.id, 'title', n.title, 'source_kind', n.source_kind, 'extracted', n.extracted, 'char_count', n.char_count,
    'created_at', n.created_at,
    'text_preview', left(n.text_content, 600),
    'outputs', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'content', o.content, 'created_at', o.created_at)
                                          order by o.created_at desc)
                           from public.study_note_outputs o where o.note_id = n.id), '[]'::jsonb));
end;
$$;

create or replace function public.delete_study_output(p_output uuid)
returns void
language sql security definer
set search_path = public
as $$
  delete from public.study_note_outputs where id = p_output and user_id = auth.uid();
$$;

-- Daily AI allowance. The edge function calls ai_consume with the service role.
create or replace function public.ai_consume(p_user uuid, p_feature text, p_cost integer default 1)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  lim integer := public.setting_num('ai_daily_limit', 40)::integer;
  used integer;
begin
  insert into public.ai_usage (user_id, feature, uses) values (p_user, 'all', 0) on conflict do nothing;
  select uses into used from public.ai_usage where user_id = p_user and day = (now() at time zone 'Africa/Lagos')::date and feature = 'all' for update;
  if coalesce(used, 0) + p_cost > lim then return false; end if;
  update public.ai_usage set uses = uses + p_cost where user_id = p_user and day = (now() at time zone 'Africa/Lagos')::date and feature = 'all';
  insert into public.ai_usage (user_id, feature, uses) values (p_user, coalesce(p_feature, 'misc'), p_cost)
  on conflict (user_id, day, feature) do update set uses = public.ai_usage.uses + p_cost;
  return true;
end;
$$;

create or replace function public.my_ai_usage()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'used', coalesce((select uses from public.ai_usage where user_id = auth.uid() and day = (now() at time zone 'Africa/Lagos')::date and feature = 'all'), 0),
    'limit', public.setting_num('ai_daily_limit', 40)::integer);
$$;

-- The AI needs to know what a student can read. These helpers are for the edge function (service role).
create or replace function public.ai_can_read_conversation(p_user uuid, p_conversation uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.conversation_participants p where p.conversation_id = p_conversation and p.user_id = p_user);
$$;

-- ---------------------------------------------------------------------------
-- Phase 7 backend: Business app support
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column if not exists app_audience text not null default 'student',
  add column if not exists priority text not null default 'normal';
alter table public.notifications drop constraint if exists notifications_app_audience_check;
alter table public.notifications add constraint notifications_app_audience_check check (app_audience in ('student', 'business', 'all'));
alter table public.notifications drop constraint if exists notifications_priority_check;
alter table public.notifications add constraint notifications_priority_check check (priority in ('normal', 'alert'));

-- Rows written while notify_business_team runs are for the Business app.
create or replace function public.notifications_set_audience()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  aud text := nullif(current_setting('campusos.app_audience', true), '');
begin
  if aud in ('student', 'business', 'all') then new.app_audience := aud; end if;
  if new.app_audience = 'business' and (new.title like 'New order%' or new.title like 'New delivery order%' or new.title like 'New viewing%') then
    new.priority := 'alert';
  end if;
  return new;
end;
$$;
revoke execute on function public.notifications_set_audience() from public, anon, authenticated;

drop trigger if exists notifications_set_audience on public.notifications;
create trigger notifications_set_audience before insert on public.notifications
  for each row execute function public.notifications_set_audience();

create or replace function public.notify_business_team(p_business uuid, p_title text, p_body text, p_link text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
begin
  perform set_config('campusos.app_audience', 'business', true);
  for uid in
    select b.owner_user_id from public.business_profiles b where b.id = p_business
    union
    select m.user_id from public.business_members m where m.business_id = p_business
  loop
    perform public.notify_user(uid, p_title, p_body, p_link);
  end loop;
  perform set_config('campusos.app_audience', '', true);
end;
$$;
revoke execute on function public.notify_business_team(uuid, text, text, text) from public, anon, authenticated;

create index if not exists notifications_audience_idx on public.notifications (user_id, app_audience, created_at desc);

-- A token belongs to one app. Student app: com.campusos.app. Business app: com.campusos.business.
drop function if exists public.register_push_token(text, text, text);
create or replace function public.register_push_token(
  p_token text, p_platform text default 'android', p_device text default null, p_app_id text default 'com.campusos.app'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(trim(p_token), '') = '' then
    return;
  end if;
  delete from public.device_push_tokens where token = p_token and user_id <> auth.uid();
  insert into public.device_push_tokens (user_id, token, platform, device_name, app_id, last_seen_at)
  values (auth.uid(), p_token, coalesce(p_platform, 'android'), p_device, coalesce(nullif(trim(p_app_id), ''), 'com.campusos.app'), now())
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        app_id = excluded.app_id,
        device_name = coalesce(excluded.device_name, device_push_tokens.device_name),
        last_seen_at = now();
end;
$$;
grant execute on function public.register_push_token(text, text, text, text) to authenticated;
revoke execute on function public.register_push_token(text, text, text, text) from public, anon;

drop function if exists public.push_tokens_for(uuid[]);
create or replace function public.push_tokens_for(p_users uuid[], p_apps text[] default null)
returns text[]
language sql stable security definer
set search_path = public
as $$
  select coalesce(array_agg(t.token), '{}'::text[])
    from public.device_push_tokens t
   where t.user_id = any (p_users)
     and (p_apps is null or t.app_id = any (p_apps))
     and not exists (select 1 from public.study_locks l where l.user_id = t.user_id and l.ends_at > now());
$$;
revoke all on function public.push_tokens_for(uuid[], text[]) from public, anon, authenticated;
grant execute on function public.push_tokens_for(uuid[], text[]) to service_role;

-- Offline action queue. The Business app records what the person did without signal and sends it later.
-- client_id makes each action safe to send twice.
create table if not exists public.business_sync_actions (
  client_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid references public.business_profiles(id) on delete cascade,
  action text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null check (status in ('applied', 'failed')),
  error text,
  acted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists business_sync_actions_user_idx on public.business_sync_actions (user_id, created_at desc);
alter table public.business_sync_actions enable row level security;
revoke all on public.business_sync_actions from anon, authenticated;
grant select on public.business_sync_actions to authenticated;
grant all on public.business_sync_actions to service_role;
drop policy if exists business_sync_actions_own on public.business_sync_actions;
create policy business_sync_actions_own on public.business_sync_actions for select to authenticated using (user_id = auth.uid());

-- One action. Raises on anything that is not allowed.
create or replace function public._business_apply_action(p_action text, p_business uuid, p_payload jsonb, p_acted_at timestamptz)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_order uuid;
  v_status text;
  v_class uuid;
  sid uuid;
  mk jsonb;
begin
  if p_action = 'kitchen_open' then
    perform public.set_accepting_orders(p_business, coalesce((p_payload ->> 'on')::boolean, true));

  elsif p_action = 'item_stock' then
    if not public.can_operate_business(p_business) then raise exception 'Not allowed'; end if;
    update public.menu_items set in_stock = coalesce((p_payload ->> 'in_stock')::boolean, true), updated_at = now()
     where id = (p_payload ->> 'item_id')::uuid and business_id = p_business;

  elsif p_action = 'order_status' then
    if not public.can_operate_business(p_business) then raise exception 'Not allowed'; end if;
    v_order := (p_payload ->> 'order_id')::uuid;
    v_status := p_payload ->> 'status';
    if v_status not in ('accepted', 'declined', 'preparing', 'ready', 'out_for_delivery', 'completed') then
      raise exception 'That status is not allowed here';
    end if;
    if not exists (select 1 from public.food_orders where id = v_order and business_id = p_business) then raise exception 'Order not found'; end if;
    execute format('update public.food_orders set status = %L, updated_at = now() where id = %L and business_id = %L',
                   v_status, v_order, p_business);
    if v_status = 'accepted' and nullif(p_payload ->> 'prep_minutes', '') is not null then
      update public.food_orders set prep_minutes = least(greatest((p_payload ->> 'prep_minutes')::int, 1), 240) where id = v_order;
    end if;
    if v_status = 'declined' and nullif(p_payload ->> 'reason', '') is not null then
      update public.food_orders set decline_reason = left(p_payload ->> 'reason', 200) where id = v_order;
    end if;

  elsif p_action = 'confirm_delivery' then
    perform public.confirm_food_delivery((p_payload ->> 'order_id')::uuid, p_payload ->> 'code');

  elsif p_action = 'attendance' then
    -- A whole attendance sheet taken offline: { class_id, label, marks: [{student_id, status}] }
    v_class := (p_payload ->> 'class_id')::uuid;
    if not (public.can_manage_class(v_class) or public.is_class_rep(v_class)) then raise exception 'Only the lecturer or a class rep can take attendance'; end if;
    insert into public.class_attendance_sessions (class_id, held_at, label, created_by, method, taken_by)
    values (v_class, coalesce(p_acted_at, now()), coalesce(nullif(trim(p_payload ->> 'label'), ''), to_char(coalesce(p_acted_at, now()) at time zone 'Africa/Lagos', 'Dy DD Mon, HH12:MI AM')),
            auth.uid(), 'manual', auth.uid())
    returning id into sid;
    for mk in select value from jsonb_array_elements(coalesce(p_payload -> 'marks', '[]'::jsonb)) loop
      if (mk ->> 'status') in ('present', 'absent', 'late', 'excused')
         and exists (select 1 from public.class_enrollments e where e.class_id = v_class and e.student_user_id = (mk ->> 'student_id')::uuid and e.status = 'active') then
        insert into public.class_attendance_records (session_id, student_user_id, status)
        values (sid, (mk ->> 'student_id')::uuid, mk ->> 'status')
        on conflict (session_id, student_user_id) do update set status = excluded.status;
      end if;
    end loop;

  elsif p_action = 'room_session_start' then
    perform public.start_room_session((p_payload ->> 'session_id')::uuid);

  elsif p_action = 'room_session_end' then
    perform public.end_room_session((p_payload ->> 'session_id')::uuid);

  else
    raise exception 'Unknown action %', p_action;
  end if;
end;
$$;
revoke execute on function public._business_apply_action(text, uuid, jsonb, timestamptz) from public, anon, authenticated;

-- p_actions: [{ client_id, action, business_id, payload, acted_at }]
-- Returns: [{ client_id, status, error }]. One failing action never blocks the others.
create or replace function public.business_sync(p_actions jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  a jsonb;
  v_client uuid;
  v_biz uuid;
  v_at timestamptz;
  prior public.business_sync_actions;
  results jsonb := '[]'::jsonb;
  msg text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if jsonb_typeof(coalesce(p_actions, '[]'::jsonb)) <> 'array' then raise exception 'Bad request'; end if;
  if jsonb_array_length(p_actions) > 200 then raise exception 'Send at most 200 actions at a time'; end if;

  for a in select value from jsonb_array_elements(p_actions) loop
    v_client := nullif(a ->> 'client_id', '')::uuid;
    v_biz := nullif(a ->> 'business_id', '')::uuid;
    v_at := nullif(a ->> 'acted_at', '')::timestamptz;
    if v_client is null then continue; end if;
    select * into prior from public.business_sync_actions where client_id = v_client;
    if found then
      results := results || jsonb_build_object('client_id', v_client, 'status', prior.status, 'error', prior.error);
      continue;
    end if;
    begin
      perform public._business_apply_action(a ->> 'action', v_biz, coalesce(a -> 'payload', '{}'::jsonb), v_at);
      insert into public.business_sync_actions (client_id, user_id, business_id, action, payload, status, acted_at)
      values (v_client, me, v_biz, coalesce(a ->> 'action', ''), coalesce(a -> 'payload', '{}'::jsonb), 'applied', v_at);
      results := results || jsonb_build_object('client_id', v_client, 'status', 'applied');
    exception when others then
      msg := left(sqlerrm, 200);
      insert into public.business_sync_actions (client_id, user_id, business_id, action, payload, status, error, acted_at)
      values (v_client, me, v_biz, coalesce(a ->> 'action', ''), coalesce(a -> 'payload', '{}'::jsonb), 'failed', msg, v_at)
      on conflict do nothing;
      results := results || jsonb_build_object('client_id', v_client, 'status', 'failed', 'error', msg);
    end;
  end loop;
  return results;
end;
$$;

-- What the Business app home screen needs in one round trip.
create or replace function public.business_today(p_business uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  b public.business_profiles;
begin
  if not public.can_operate_business(p_business) then raise exception 'Not allowed'; end if;
  select * into b from public.business_profiles where id = p_business;
  return jsonb_build_object(
    'business_id', b.id,
    'name', b.display_name,
    'type', b.business_type::text,
    'accepting_orders', b.accepting_orders,
    'orders_new', (select count(*) from public.food_orders o where o.business_id = p_business and o.status::text = 'pending'),
    'orders_active', (select count(*) from public.food_orders o where o.business_id = p_business and o.status::text in ('accepted', 'preparing', 'ready', 'out_for_delivery')),
    'orders_today', (select count(*) from public.food_orders o where o.business_id = p_business and o.created_at > date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'),
    'balance', public._business_balance(p_business),
    'pending', public.business_pending(p_business),
    'live_sessions', (select count(*) from public.room_sessions s join public.rooms r on r.id = s.room_id where r.business_id = p_business and s.status = 'live'),
    'next_sessions', coalesce((select jsonb_agg(x) from (
        select jsonb_build_object('id', s.id, 'room', r.title, 'title', s.title, 'starts_at', s.scheduled_at, 'mode', s.mode) x
          from public.room_sessions s join public.rooms r on r.id = s.room_id
         where r.business_id = p_business and s.status = 'scheduled' and s.scheduled_at > now()
         order by s.scheduled_at limit 5) q), '[]'::jsonb),
    'unread_alerts', (select count(*) from public.notifications n where n.user_id = auth.uid() and n.app_audience in ('business', 'all') and not n.is_read)
  );
end;
$$;

grant execute on function
  public.add_study_note(text, text, text, text, uuid, text), public.rename_study_note(uuid, text),
  public.delete_study_note(uuid), public.list_study_notes(), public.get_study_note(uuid), public.delete_study_output(uuid),
  public.my_ai_usage(), public.business_sync(jsonb), public.business_today(uuid)
  to authenticated;
revoke execute on function
  public.add_study_note(text, text, text, text, uuid, text), public.rename_study_note(uuid, text),
  public.delete_study_note(uuid), public.list_study_notes(), public.get_study_note(uuid), public.delete_study_output(uuid),
  public.my_ai_usage(), public.business_sync(jsonb), public.business_today(uuid)
  from public, anon;
revoke execute on function public.ai_consume(uuid, text, integer), public.ai_can_read_conversation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ai_consume(uuid, text, integer), public.ai_can_read_conversation(uuid, uuid) to service_role;

-- Fix: earlier monthly statement message lost the naira sign.
do $fix$
declare
  src text;
  fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc like '%Your statement is ready%' and p.prosrc like '%: ?'' ||%' loop
    src := replace(pg_get_functiondef(fn), ': ?'' ||', ': ₦'' ||');
    execute src;
  end loop;
end
$fix$;
