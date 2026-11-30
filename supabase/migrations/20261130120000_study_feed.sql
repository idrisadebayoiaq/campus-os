-- Study feed: AI tips, topics and questions for each student's department (or exam subjects),
-- written hourly by the study-feed edge function. "Learn more" fills detail_md on first open.

create table if not exists public.study_feed_items (
  id uuid primary key default gen_random_uuid(),
  scope_key text not null,
  scope_label text not null,
  kind text not null check (kind in ('tip', 'topic', 'question')),
  title text not null check (char_length(title) between 3 and 160),
  summary text not null check (char_length(summary) between 1 and 600),
  answer text,
  detail_md text,
  model text,
  detail_model text,
  detail_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists study_feed_items_scope_idx on public.study_feed_items (scope_key, created_at desc);

create table if not exists public.study_feed_saves (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id uuid not null references public.study_feed_items (id) on delete cascade,
  note_id uuid references public.study_notes (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
create index if not exists study_feed_saves_note_idx on public.study_feed_saves (note_id);

alter table public.notification_preferences
  add column if not exists study_tips boolean not null default true;

-- "Department of Mass Communication", "mass  communication" -> "mass communication"
create or replace function public.study_feed_norm(p text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(regexp_replace(
    regexp_replace(lower(coalesce(p, '')), '^\s*(department|dept\.?)\s+of\s+', ''),
    '\s+', ' ', 'g'));
$$;

-- Feed scopes a student belongs to: their department, or their exam subjects (exam goals if none).
create or replace function public.study_feed_scope_keys(p_user uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  with sp as (
    select kind, exam_subjects, exam_targets, department_name, programme_name
      from public.student_profiles where user_id = p_user
  ),
  dept as (
    select coalesce(d.name, nullif(btrim(m.department), '')) as name
      from public.campus_memberships m
      left join public.departments d on d.id = m.department_id
     where m.user_id = p_user
     order by m.is_primary desc nulls last, m.created_at desc
     limit 1
  )
  select case
    when (select kind from sp) = 'exam_prep' then coalesce(
      (select array_agg(distinct 'exam:' || public.study_feed_norm(s))
         from sp, unnest(sp.exam_subjects) s where public.study_feed_norm(s) <> ''),
      (select array_agg(distinct 'examgoal:' || public.study_feed_norm(t))
         from sp, unnest(sp.exam_targets) t where public.study_feed_norm(t) <> ''),
      '{}'::text[])
    else coalesce(
      (select array['dept:' || public.study_feed_norm(x.n)]
         from (select coalesce((select name from dept),
                               (select nullif(btrim(department_name), '') from sp),
                               (select nullif(btrim(programme_name), '') from sp)) as n) x
        where public.study_feed_norm(x.n) <> ''),
      '{}'::text[])
  end;
$$;

create or replace function public.study_feed_scope_label(p_key text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_key like 'examgoal:%' then upper(replace(substr(p_key, 10), '_', '-'))
    else initcap(substr(p_key, strpos(p_key, ':') + 1))
  end;
$$;

-- In their scope now, saved before, or sent to them in a notification.
create or replace function public.study_feed_can_read(p_item uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    exists (select 1 from public.study_feed_items i
             where i.id = p_item and i.scope_key = any (public.study_feed_scope_keys(auth.uid())))
    or exists (select 1 from public.study_feed_saves s where s.item_id = p_item and s.user_id = auth.uid())
    or exists (select 1 from public.notifications n
                where n.user_id = auth.uid() and n.link = '/study/feed/' || p_item::text)
  );
$$;

alter table public.study_feed_items enable row level security;
alter table public.study_feed_saves enable row level security;

drop policy if exists study_feed_items_read on public.study_feed_items;
create policy study_feed_items_read on public.study_feed_items
  for select to authenticated using (public.study_feed_can_read(id));

drop policy if exists study_feed_saves_read on public.study_feed_saves;
create policy study_feed_saves_read on public.study_feed_saves
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.study_feed_items from anon, authenticated;
revoke all on public.study_feed_saves from anon, authenticated;
grant select on public.study_feed_items to authenticated;
grant select on public.study_feed_saves to authenticated;

-- Latest items for the signed-in student.
create or replace function public.my_study_feed(p_limit integer default 6)
returns table (
  id uuid, kind text, title text, summary text, scope_label text,
  created_at timestamptz, has_detail boolean, saved boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, i.kind, i.title, i.summary, i.scope_label, i.created_at, i.detail_md is not null,
         exists (select 1 from public.study_feed_saves s
                  where s.item_id = i.id and s.user_id = auth.uid() and s.note_id is not null)
    from public.study_feed_items i
   where i.scope_key = any (public.study_feed_scope_keys(auth.uid()))
   order by i.created_at desc
   limit least(greatest(coalesce(p_limit, 6), 1), 60);
$$;

create or replace function public.study_feed_item(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  i public.study_feed_items;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not public.study_feed_can_read(p_id) then raise exception 'Not found'; end if;
  select * into i from public.study_feed_items where id = p_id;
  if not found then raise exception 'Not found'; end if;
  return jsonb_build_object(
    'id', i.id, 'kind', i.kind, 'title', i.title, 'summary', i.summary, 'answer', i.answer,
    'detail_md', i.detail_md, 'scope_label', i.scope_label, 'created_at', i.created_at,
    'note_id', (select s.note_id from public.study_feed_saves s
                  join public.study_notes sn on sn.id = s.note_id
                 where s.user_id = auth.uid() and s.item_id = i.id));
end;
$$;

-- Saves the item (full detail when written) as a text note. Saving again returns the same note.
create or replace function public.save_study_feed_item(p_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  i public.study_feed_items;
  v_note uuid;
  n public.study_notes;
  v_text text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not public.study_feed_can_read(p_id) then raise exception 'Not found'; end if;
  select * into i from public.study_feed_items where id = p_id;
  if not found then raise exception 'Not found'; end if;

  select s.note_id into v_note
    from public.study_feed_saves s
    join public.study_notes sn on sn.id = s.note_id
   where s.user_id = me and s.item_id = p_id;
  if v_note is not null then return v_note; end if;

  v_text := '# ' || i.title || E'\n\n' || coalesce(
    i.detail_md,
    concat_ws(E'\n\n', i.summary, case when i.answer is not null then '**Answer:** ' || i.answer end));
  n := public.add_study_note(left(i.title, 120), 'text', null, v_text, null, null);

  insert into public.study_feed_saves (user_id, item_id, note_id)
  values (me, p_id, n.id)
  on conflict (user_id, item_id) do update set note_id = excluded.note_id, created_at = now();
  return n.id;
end;
$$;

-- For the study-feed function: every scope that has students, with its students.
create or replace function public.study_feed_scopes()
returns table (scope_key text, label text, exam boolean, users uuid[])
language sql
stable
security definer
set search_path = public
as $$
  with u as (
    select user_id from public.campus_memberships
    union
    select user_id from public.student_profiles
  ),
  k as (
    select u.user_id, unnest(public.study_feed_scope_keys(u.user_id)) as key from u
  )
  select k.key, public.study_feed_scope_label(k.key), k.key like 'exam%', array_agg(distinct k.user_id)
    from k
   group by k.key;
$$;

-- For the study-feed function: in-app notification (and push, via notifications_push) for each
-- student who has not turned study tips off.
create or replace function public.study_feed_notify(p_item uuid, p_users uuid[])
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  i public.study_feed_items;
  v_count integer;
begin
  select * into i from public.study_feed_items where id = p_item;
  if not found then return 0; end if;
  insert into public.notifications (user_id, title, body, link, category, group_key, app_audience)
  select u,
         left(case i.kind when 'tip' then 'Tip: ' when 'question' then 'Q: ' else '' end || i.title, 140),
         left(i.summary, 200),
         '/study/feed/' || i.id,
         'study',
         'study-feed',
         'student'
    from unnest(p_users) u
   where exists (select 1 from public.profiles p where p.id = u)
     and public.wants_alert(u, 'study_tips');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Study-feed notifications follow the new "Study tips" switch.
create or replace function public.alert_switch_for(p_link text, p_title text)
returns text
language sql
immutable
set search_path to 'public'
as $function$
  select case
    when p_title like 'Assignment graded%' then null
    when p_title in (
      'New room that fits you',
      'Price dropped on a room you saved',
      'A room you saved is available'
    ) then 'housing_alerts'
    when p_link like '/study/feed%' then 'study_tips'
    when p_link like '/study/groups%' then 'study_group_messages'
    when p_link like '/study/exams%' then 'examination_alerts'
    when p_link like '/study/assignments%' or p_link like '/study/planner%' then 'academic_reminders'
    when p_link like '/study/timetable%' or p_link like '/study/classes%' or p_link like '/study/class/%' then 'lecture_alerts'
    when p_link = '/notifications' and p_title like 'Campus announcement:%' then 'campus_announcements'
    else null
  end;
$function$;

-- A note saved from the feed links back to the full item.
create or replace function public.get_study_note(p_note uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  n public.study_notes;
begin
  select * into n from public.study_notes where id = p_note and user_id = auth.uid();
  if not found then raise exception 'Note not found'; end if;
  return jsonb_build_object(
    'id', n.id, 'title', n.title, 'source_kind', n.source_kind, 'extracted', n.extracted, 'char_count', n.char_count,
    'created_at', n.created_at,
    'text_preview', left(n.text_content, 600),
    'feed_item_id', (select s.item_id from public.study_feed_saves s where s.note_id = n.id and s.user_id = n.user_id limit 1),
    'outputs', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'content', o.content, 'created_at', o.created_at)
                                          order by o.created_at desc)
                           from public.study_note_outputs o where o.note_id = n.id), '[]'::jsonb));
end;
$function$;

revoke all on function public.study_feed_scope_keys(uuid) from public, anon, authenticated;
revoke all on function public.study_feed_scopes() from public, anon, authenticated;
revoke all on function public.study_feed_notify(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.study_feed_scope_keys(uuid) to service_role;
grant execute on function public.study_feed_scopes() to service_role;
grant execute on function public.study_feed_notify(uuid, uuid[]) to service_role;

revoke all on function public.study_feed_can_read(uuid) from public, anon;
revoke all on function public.my_study_feed(integer) from public, anon;
revoke all on function public.study_feed_item(uuid) from public, anon;
revoke all on function public.save_study_feed_item(uuid) from public, anon;
grant execute on function public.study_feed_can_read(uuid) to authenticated;
grant execute on function public.my_study_feed(integer) to authenticated;
grant execute on function public.study_feed_item(uuid) to authenticated;
grant execute on function public.save_study_feed_item(uuid) to authenticated;
