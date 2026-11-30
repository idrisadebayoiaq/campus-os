-- Room-mate finder: students post what they want in a room-mate, others who are also looking are
-- notified, see a match % against their own post, show interest, and (once the poster accepts or
-- both are interested) get a direct chat. Everything goes through RPCs; tables are read-only for clients.

create table if not exists public.roommate_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  campus_id uuid references public.campuses (id) on delete set null,
  space text not null default 'main' check (space in ('main', 'prep')),
  area text check (area is null or char_length(area) <= 60),
  budget_min integer check (budget_min is null or budget_min >= 0),
  budget_max integer check (budget_max is null or budget_max >= 0),
  move_in date,
  gender text not null check (gender in ('male', 'female', 'other')),
  gender_pref text not null default 'any' check (gender_pref in ('any', 'male', 'female')),
  level_pref text not null default 'any' check (level_pref in ('any', 'same')),
  dept_pref text not null default 'any' check (dept_pref in ('any', 'same')),
  level text,
  department text,
  traits jsonb not null default '{}'::jsonb,
  criteria jsonb not null default '{}'::jsonb,
  note text check (note is null or char_length(note) <= 240),
  status text not null default 'open' check (status in ('open', 'found', 'closed')),
  expires_at timestamptz not null default (now() + interval '45 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (budget_min is null or budget_max is null or budget_min <= budget_max)
);
create unique index if not exists roommate_posts_one_open on public.roommate_posts (user_id) where status = 'open';
create index if not exists roommate_posts_scope_idx on public.roommate_posts (space, campus_id, created_at desc) where status = 'open';

create table if not exists public.roommate_interests (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.roommate_posts (id) on delete cascade,
  from_user uuid not null references auth.users (id) on delete cascade,
  message text check (message is null or char_length(message) <= 200),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  conversation_id uuid references public.conversations (id) on delete set null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (post_id, from_user)
);
create index if not exists roommate_interests_from_idx on public.roommate_interests (from_user, created_at desc);
create index if not exists roommate_interests_conv_idx on public.roommate_interests (conversation_id);

alter table public.roommate_posts enable row level security;
alter table public.roommate_interests enable row level security;

drop policy if exists roommate_posts_owner_read on public.roommate_posts;
create policy roommate_posts_owner_read on public.roommate_posts
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists roommate_interests_read on public.roommate_interests;
create policy roommate_interests_read on public.roommate_interests
  for select to authenticated using (
    from_user = (select auth.uid())
    or exists (select 1 from public.roommate_posts p where p.id = post_id and p.user_id = (select auth.uid())));

revoke all on public.roommate_posts from anon, authenticated;
revoke all on public.roommate_interests from anon, authenticated;
grant select on public.roommate_posts to authenticated;
grant select on public.roommate_interests to authenticated;

/* ------------------------------ internal helpers ------------------------------ */

create or replace function public.roommate_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''),
                     nullif(split_part(trim(coalesce(full_name, '')), ' ', 1), ''))
       from public.profiles where id = p_user),
    'Someone');
$$;

create or replace function public.roommate_campus(p_user uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select m.campus_id from public.campus_memberships m
      where m.user_id = p_user and m.campus_id is not null
      order by m.is_primary desc nulls last, m.created_at desc limit 1),
    (select e.campus_id from public.student_enrollments e
      where e.user_id = p_user and e.campus_id is not null
      order by e.is_primary desc nulls last, e.created_at desc limit 1),
    (select s.target_campus_id from public.student_profiles s where s.user_id = p_user));
$$;

create or replace function public.roommate_budget_text(p_min integer, p_max integer)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_min is null and p_max is null then null
    when p_min is null then 'up to ' || chr(8358) || (p_max / 1000) || 'k'
    when p_max is null then 'from ' || chr(8358) || (p_min / 1000) || 'k'
    else chr(8358) || (p_min / 1000) || 'k-' || (p_max / 1000) || 'k'
  end;
$$;

-- Keeps only known keys and allowed values. Own traits vs. what is wanted ("any" = don't mind).
create or replace function public.roommate_clean_json(p jsonb, p_want boolean)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  spec jsonb := case when p_want then
    '{"smoking":["any","no"],"pets":["any","no"],"clean":["any","neat","relaxed"],"sleep":["any","early","night"],"visitors":["any","rarely","sometimes"],"study":["any","quiet","social"],"faith":["any","same"]}'::jsonb
  else
    '{"smoking":["no","yes"],"pets":["no","yes"],"clean":["neat","relaxed"],"sleep":["early","night"],"visitors":["rarely","sometimes","often"],"study":["quiet","social"],"faith":["christian","muslim","other"]}'::jsonb
  end;
  k text;
  out jsonb := '{}'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return out; end if;
  for k in select jsonb_object_keys(spec) loop
    if jsonb_exists(p, k) and jsonb_exists(spec -> k, p ->> k) then
      out := out || jsonb_build_object(k, p ->> k);
    end if;
  end loop;
  return out;
end;
$$;

-- How well "theirs" fits what "want" asks for, 0-100 (null when nothing is asked). Unknown = half credit.
create or replace function public.roommate_fit(p_want jsonb, p_mine jsonb, p_theirs jsonb)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  k text;
  w numeric;
  v text;
  t text;
  earned numeric := 0;
  total numeric := 0;
begin
  foreach k in array array['smoking', 'pets', 'clean', 'sleep', 'visitors', 'study', 'faith'] loop
    v := p_want ->> k;
    if v is null or v = 'any' then continue; end if;
    w := case k when 'smoking' then 3 when 'clean' then 3 when 'pets' then 2 when 'sleep' then 2 else 1 end;
    total := total + w;
    t := p_theirs ->> k;
    if t is null then
      earned := earned + w / 2;
    elsif k = 'faith' then
      if t = coalesce(p_mine ->> 'faith', '') then earned := earned + w; end if;
    elsif t = v then
      earned := earned + w;
    end if;
  end loop;
  if total = 0 then return null; end if;
  return 100 * earned / total;
end;
$$;

-- Hard rule: nobody sees posts whose gender preference excludes them (both ways).
create or replace function public.roommate_gender_ok(a public.roommate_posts, b public.roommate_posts)
returns boolean
language sql
immutable
set search_path = public
as $$
  select (a.gender_pref = 'any' or a.gender_pref = b.gender)
     and (b.gender_pref = 'any' or b.gender_pref = a.gender);
$$;

-- Two-way match 0-100: 60% lifestyle (what each asks vs what the other is), 40% logistics.
create or replace function public.roommate_match(a public.roommate_posts, b public.roommate_posts)
returns integer
language plpgsql
immutable
set search_path = public
as $$
declare
  fab numeric := public.roommate_fit(a.criteria, a.traits, b.traits);
  fba numeric := public.roommate_fit(b.criteria, b.traits, a.traits);
  life numeric;
  s_budget numeric;
  s_area numeric;
  s_move numeric;
  num numeric := 0;
  den numeric := 0;
  days integer;
  gap numeric;
begin
  life := case
    when fab is null and fba is null then 70
    when fab is null then fba
    when fba is null then fab
    else (fab + fba) / 2
  end;

  if a.budget_max is null or b.budget_max is null or a.budget_min is null or b.budget_min is null then
    s_budget := 70;
  elsif a.budget_min <= b.budget_max and b.budget_min <= a.budget_max then
    s_budget := 100;
  else
    gap := greatest(a.budget_min - b.budget_max, b.budget_min - a.budget_max);
    s_budget := greatest(0, 100 - least(100, gap * 200 / greatest(a.budget_max, b.budget_max, 1)));
  end if;
  num := num + 3 * s_budget; den := den + 3;

  if coalesce(trim(a.area), '') = '' or coalesce(trim(b.area), '') = '' then s_area := 70;
  elsif lower(trim(a.area)) = lower(trim(b.area)) then s_area := 100;
  else s_area := 30; end if;
  num := num + 2 * s_area; den := den + 2;

  if a.move_in is null or b.move_in is null then s_move := 70;
  else
    days := abs(a.move_in - b.move_in);
    s_move := case when days <= 14 then 100 when days <= 45 then 70 when days <= 90 then 40 else 10 end;
  end if;
  num := num + s_move; den := den + 1;

  if (a.level_pref = 'same' or b.level_pref = 'same') and a.level is not null and b.level is not null then
    num := num + case when a.level = b.level then 100 else 0 end; den := den + 1;
  end if;
  if (a.dept_pref = 'same' or b.dept_pref = 'same') and a.department is not null and b.department is not null then
    num := num + case when lower(a.department) = lower(b.department) then 100 else 0 end; den := den + 1;
  end if;

  return round(0.6 * life + 0.4 * (num / den))::integer;
end;
$$;

-- A direct chat between two people who both agreed (blocks and the exam-prep/main split still apply).
create or replace function public.roommate_open_chat(p_a uuid, p_b uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  cid uuid;
begin
  if p_a is null or p_b is null or p_a = p_b then raise exception 'Not available'; end if;
  if public.is_blocked_between(p_a, p_b) then raise exception 'You cannot message this person'; end if;
  if public.user_space(p_a) <> public.user_space(p_b) then raise exception 'Not available'; end if;
  select c.id into cid
    from public.conversations c
    join public.conversation_participants x on x.conversation_id = c.id and x.user_id = p_a
    join public.conversation_participants y on y.conversation_id = c.id and y.user_id = p_b
   where c.kind = 'direct' limit 1;
  if cid is not null then return cid; end if;
  insert into public.conversations (kind, created_by) values ('direct', p_a) returning id into cid;
  insert into public.conversation_participants (conversation_id, user_id, role, last_read_at)
  values (cid, p_a, 'member', now()), (cid, p_b, 'member', null);
  return cid;
end;
$$;

/* ------------------------------ RPCs ------------------------------ */

-- Create or update my open post. First publish notifies other open posters in my campus.
create or replace function public.save_roommate_post(
  p_area text,
  p_budget_min integer,
  p_budget_max integer,
  p_move_in date,
  p_gender text,
  p_gender_pref text,
  p_level_pref text,
  p_dept_pref text,
  p_traits jsonb,
  p_criteria jsonb,
  p_note text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_space text;
  v_campus uuid;
  v_level text;
  v_dept text;
  v_area text := nullif(left(trim(coalesce(p_area, '')), 60), '');
  v_note text := nullif(left(trim(coalesce(p_note, '')), 240), '');
  v_min integer := p_budget_min;
  v_max integer := p_budget_max;
  v_traits jsonb := public.roommate_clean_json(p_traits, false);
  v_crit jsonb := public.roommate_clean_json(p_criteria, true);
  v_id uuid;
  v_new boolean := false;
  v_post public.roommate_posts;
  who text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if p_gender is null or p_gender not in ('male', 'female', 'other') then raise exception 'Pick your gender'; end if;
  if coalesce(p_gender_pref, 'any') not in ('any', 'male', 'female') then raise exception 'Invalid gender choice'; end if;
  if coalesce(p_level_pref, 'any') not in ('any', 'same') then raise exception 'Invalid level choice'; end if;
  if coalesce(p_dept_pref, 'any') not in ('any', 'same') then raise exception 'Invalid course choice'; end if;
  if v_min is not null and v_max is not null and v_min > v_max then
    v_min := p_budget_max; v_max := p_budget_min;
  end if;
  if coalesce(v_min, 0) < 0 or coalesce(v_max, 0) < 0 or coalesce(v_max, 0) > 100000000 then
    raise exception 'Check your budget';
  end if;
  if p_move_in is not null and (p_move_in < current_date - 30 or p_move_in > current_date + 730) then
    raise exception 'Check your move-in date';
  end if;

  v_space := public.user_space(me);
  v_campus := public.roommate_campus(me);
  select s.academic_level into v_level from public.student_profiles s where s.user_id = me;
  v_level := nullif(trim(coalesce(v_level, '')), '');
  select coalesce(d.name, nullif(trim(m.department), ''))
    into v_dept
    from public.campus_memberships m
    left join public.departments d on d.id = m.department_id
   where m.user_id = me
   order by m.is_primary desc nulls last, m.created_at desc limit 1;
  if v_dept is null then
    select nullif(trim(s.department_name), '') into v_dept from public.student_profiles s where s.user_id = me;
  end if;
  if v_space = 'prep' then v_level := null; v_dept := null; end if;

  select id into v_id from public.roommate_posts where user_id = me and status = 'open';
  if v_id is null then
    v_new := true;
    insert into public.roommate_posts (user_id, campus_id, space, area, budget_min, budget_max, move_in, gender,
      gender_pref, level_pref, dept_pref, level, department, traits, criteria, note)
    values (me, v_campus, v_space, v_area, v_min, v_max, p_move_in, p_gender, coalesce(p_gender_pref, 'any'),
      coalesce(p_level_pref, 'any'), coalesce(p_dept_pref, 'any'), v_level, v_dept, v_traits, v_crit, v_note)
    returning id into v_id;
  else
    update public.roommate_posts set
      campus_id = v_campus, space = v_space, area = v_area, budget_min = v_min, budget_max = v_max,
      move_in = p_move_in, gender = p_gender, gender_pref = coalesce(p_gender_pref, 'any'),
      level_pref = coalesce(p_level_pref, 'any'), dept_pref = coalesce(p_dept_pref, 'any'),
      level = v_level, department = v_dept, traits = v_traits, criteria = v_crit, note = v_note,
      expires_at = now() + interval '45 days', updated_at = now()
     where id = v_id;
  end if;

  if v_new then
    select * into v_post from public.roommate_posts where id = v_id;
    who := public.roommate_name(me);
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, app_audience)
    select o.user_id,
           'New room-mate: ' || public.roommate_match(o, v_post) || '% match',
           left(concat_ws(' · ', who, v_post.area, public.roommate_budget_text(v_post.budget_min, v_post.budget_max)), 140),
           '/roommates/' || v_post.id,
           'general', me, 'roommate-' || v_post.id, 'student'
      from public.roommate_posts o
     where o.status = 'open' and o.expires_at > now()
       and o.user_id <> me
       and o.space = v_space
       and (v_campus is null or o.campus_id is null or o.campus_id = v_campus)
       and public.roommate_gender_ok(o, v_post)
       and not public.is_blocked_between(me, o.user_id)
       and public.wants_alert(o.user_id, 'housing_alerts')
     order by o.created_at desc
     limit 200;
  end if;
  return v_id;
end;
$$;

-- Browse open posts in my campus (and exam-prep/main space) with a match % against my own open post.
create or replace function public.roommate_feed(
  p_area text default null,
  p_gender text default null,
  p_budget_max integer default null,
  p_sort text default 'match',
  p_limit integer default 30
)
returns table (
  id uuid, user_id uuid, name text, avatar_url text, level text, department text, area text,
  budget_min integer, budget_max integer, move_in date, gender text, gender_pref text,
  level_pref text, dept_pref text, traits jsonb, criteria jsonb, note text, created_at timestamptz,
  match_pct integer, my_interest text
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  v_space text;
  v_campus uuid;
  mine public.roommate_posts;
  have_mine boolean;
begin
  if me is null then raise exception 'Sign in first'; end if;
  v_space := public.user_space(me);
  v_campus := public.roommate_campus(me);
  select * into mine from public.roommate_posts mp where mp.user_id = me and mp.status = 'open';
  have_mine := found;

  return query
  select x.id, x.user_id, x.name, x.avatar_url, x.level, x.department, x.area, x.budget_min, x.budget_max,
         x.move_in, x.gender, x.gender_pref, x.level_pref, x.dept_pref, x.traits, x.criteria, x.note,
         x.created_at, x.match_pct, x.my_interest
    from (
      select p.id, p.user_id, public.roommate_name(p.user_id) as name, pr.avatar_url, p.level, p.department,
             p.area, p.budget_min, p.budget_max, p.move_in, p.gender, p.gender_pref, p.level_pref, p.dept_pref,
             p.traits, p.criteria, p.note, p.created_at,
             case when have_mine then public.roommate_match(mine, p) end as match_pct,
             (select i.status from public.roommate_interests i where i.post_id = p.id and i.from_user = me) as my_interest
        from public.roommate_posts p
        left join public.profiles pr on pr.id = p.user_id
       where p.status = 'open' and p.expires_at > now()
         and p.user_id <> me
         and p.space = v_space
         and (v_campus is null or p.campus_id is null or p.campus_id = v_campus)
         and (not have_mine or public.roommate_gender_ok(mine, p))
         and not public.is_blocked_between(me, p.user_id)
         and (p_gender is null or p_gender in ('', 'any') or p.gender = p_gender)
         and (p_area is null or trim(p_area) = '' or lower(coalesce(p.area, '')) like '%' || lower(trim(p_area)) || '%')
         and (p_budget_max is null or p.budget_min is null or p.budget_min <= p_budget_max)
    ) x
   order by case when p_sort = 'new' then null else x.match_pct end desc nulls last, x.created_at desc
   limit least(greatest(coalesce(p_limit, 30), 1), 100);
end;
$$;

create or replace function public.roommate_post_detail(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  p public.roommate_posts;
  mine public.roommate_posts;
  have_mine boolean;
  it public.roommate_interests;
  have_int boolean;
  is_owner boolean;
  pr public.profiles;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into p from public.roommate_posts where id = p_id;
  if not found then raise exception 'Not found'; end if;
  is_owner := p.user_id = me;
  select * into it from public.roommate_interests where post_id = p_id and from_user = me;
  have_int := found;
  select * into mine from public.roommate_posts mp where mp.user_id = me and mp.status = 'open';
  have_mine := found;
  if not is_owner then
    if public.is_blocked_between(me, p.user_id) then raise exception 'Not found'; end if;
    if not have_int and not (p.status = 'open' and p.expires_at > now() and p.space = public.user_space(me)) then
      raise exception 'Not found';
    end if;
  end if;
  select * into pr from public.profiles where id = p.user_id;

  return jsonb_build_object(
    'id', p.id, 'status', p.status, 'is_mine', is_owner,
    'expired', (p.status = 'open' and p.expires_at <= now()),
    'area', p.area, 'budget_min', p.budget_min, 'budget_max', p.budget_max, 'move_in', p.move_in,
    'gender', p.gender, 'gender_pref', p.gender_pref, 'level_pref', p.level_pref, 'dept_pref', p.dept_pref,
    'traits', p.traits, 'criteria', p.criteria, 'note', p.note, 'created_at', p.created_at,
    'poster', jsonb_build_object(
      'id', p.user_id, 'name', public.roommate_name(p.user_id), 'avatar_url', pr.avatar_url,
      'level', p.level, 'department', p.department,
      'campus', (select c.name from public.campuses c where c.id = p.campus_id)),
    'match_pct', case when have_mine and not is_owner then public.roommate_match(mine, p) end,
    'mine', case when have_mine and not is_owner then jsonb_build_object(
      'id', mine.id, 'area', mine.area, 'budget_min', mine.budget_min, 'budget_max', mine.budget_max,
      'move_in', mine.move_in, 'gender', mine.gender, 'gender_pref', mine.gender_pref,
      'level_pref', mine.level_pref, 'dept_pref', mine.dept_pref, 'level', mine.level,
      'department', mine.department, 'traits', mine.traits, 'criteria', mine.criteria) end,
    'interest', case when have_int then jsonb_build_object(
      'id', it.id, 'status', it.status, 'message', it.message, 'conversation_id', it.conversation_id) end,
    'incoming_pending', case when is_owner then
      (select count(*) from public.roommate_interests i where i.post_id = p.id and i.status = 'pending') end);
end;
$$;

create or replace function public.close_roommate_post(p_id uuid, p_found boolean default false)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first'; end if;
  update public.roommate_posts
     set status = case when coalesce(p_found, false) then 'found' else 'closed' end, updated_at = now()
   where id = p_id and user_id = me and status = 'open';
  if not found then raise exception 'Post not found'; end if;
  update public.roommate_interests set status = 'declined', responded_at = now()
   where post_id = p_id and status = 'pending';
end;
$$;

-- Say "I'm interested". If the poster already showed interest in my open post, it's a match and a chat opens.
create or replace function public.roommate_express_interest(p_id uuid, p_message text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  p public.roommate_posts;
  mine public.roommate_posts;
  have_mine boolean;
  theirs public.roommate_interests;
  v_id uuid;
  v_msg text := nullif(left(trim(coalesce(p_message, '')), 200), '');
  cid uuid;
  who text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into p from public.roommate_posts where id = p_id;
  if not found or p.status <> 'open' or p.expires_at <= now() then raise exception 'This post is no longer open'; end if;
  if p.user_id = me then raise exception 'This is your own post'; end if;
  if public.is_blocked_between(me, p.user_id) then raise exception 'Not available'; end if;
  if p.space <> public.user_space(me) then raise exception 'Not available'; end if;
  if exists (select 1 from public.roommate_interests where post_id = p_id and from_user = me) then
    raise exception 'You already showed interest';
  end if;
  if (select count(*) from public.roommate_interests where from_user = me and status = 'pending') >= 20 then
    raise exception 'Too many open requests. Wait for replies first.';
  end if;

  insert into public.roommate_interests (post_id, from_user, message) values (p_id, me, v_msg) returning id into v_id;
  who := public.roommate_name(me);

  select * into mine from public.roommate_posts mp where mp.user_id = me and mp.status = 'open';
  have_mine := found;
  if have_mine then
    select * into theirs from public.roommate_interests
     where post_id = mine.id and from_user = p.user_id and status = 'pending';
    if found then
      cid := public.roommate_open_chat(me, p.user_id);
      update public.roommate_interests set status = 'accepted', conversation_id = cid, responded_at = now()
       where id in (v_id, theirs.id);
      if public.wants_alert(p.user_id, 'housing_alerts') then
        insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, app_audience)
        values (p.user_id, 'It''s a match!', who || ' likes you back. Say hi.', '/inbox/' || cid, 'chat', me,
                'roommate-' || p.id, 'student');
      end if;
      return v_id;
    end if;
  end if;

  if public.wants_alert(p.user_id, 'housing_alerts') then
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, app_audience)
    values (p.user_id, who || ' is interested', coalesce(v_msg, 'in your room-mate post'),
            '/roommates/' || p.id, 'general', me, 'roommate-' || p.id, 'student');
  end if;
  return v_id;
end;
$$;

-- Poster accepts or declines. Accepting opens a direct chat and returns its id.
create or replace function public.roommate_respond_interest(p_interest uuid, p_accept boolean)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  i public.roommate_interests;
  p public.roommate_posts;
  cid uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into i from public.roommate_interests where id = p_interest;
  if not found then raise exception 'Not found'; end if;
  select * into p from public.roommate_posts where id = i.post_id;
  if p.user_id <> me then raise exception 'Not found'; end if;
  if i.status <> 'pending' then raise exception 'Already answered'; end if;

  if coalesce(p_accept, false) then
    cid := public.roommate_open_chat(me, i.from_user);
    update public.roommate_interests set status = 'accepted', conversation_id = cid, responded_at = now() where id = i.id;
    if public.wants_alert(i.from_user, 'housing_alerts') then
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, app_audience)
      values (i.from_user, public.roommate_name(me) || ' accepted', 'Say hi to your room-mate.', '/inbox/' || cid,
              'chat', me, 'roommate-' || p.id, 'student');
    end if;
    return cid;
  end if;
  update public.roommate_interests set status = 'declined', responded_at = now() where id = i.id;
  return null;
end;
$$;

-- "Message" button: opens a chat when allowed (accepted interest, or the person takes messages from anyone).
create or replace function public.roommate_chat(p_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  p public.roommate_posts;
  it public.roommate_interests;
  cid uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into p from public.roommate_posts where id = p_id;
  if not found then raise exception 'Not found'; end if;
  if p.user_id = me then raise exception 'This is your own post'; end if;
  select * into it from public.roommate_interests where post_id = p_id and from_user = me and status = 'accepted';
  if found then
    return coalesce(it.conversation_id, public.roommate_open_chat(me, p.user_id));
  end if;
  if public.can_message(p.user_id) = 'ok' then
    return public.start_direct_chat(p.user_id);
  end if;
  raise exception 'Tap "I''m interested" first. They will reply if it fits.';
end;
$$;

create or replace function public.roommate_my_interests()
returns table (
  interest_id uuid, post_id uuid, post_status text, poster_id uuid, name text, avatar_url text, area text,
  budget_min integer, budget_max integer, status text, message text, created_at timestamptz,
  responded_at timestamptz, conversation_id uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, p.id, p.status, p.user_id, public.roommate_name(p.user_id), pr.avatar_url, p.area,
         p.budget_min, p.budget_max, i.status, i.message, i.created_at, i.responded_at, i.conversation_id
    from public.roommate_interests i
    join public.roommate_posts p on p.id = i.post_id
    left join public.profiles pr on pr.id = p.user_id
   where i.from_user = auth.uid()
   order by i.created_at desc
   limit 50;
$$;

-- People who showed interest in my open post.
create or replace function public.roommate_incoming()
returns table (
  interest_id uuid, post_id uuid, user_id uuid, name text, avatar_url text, level text, department text,
  message text, status text, created_at timestamptz, conversation_id uuid, match_pct integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  mine public.roommate_posts;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into mine from public.roommate_posts mp where mp.user_id = me and mp.status = 'open';
  if not found then return; end if;
  return query
  select i.id, i.post_id, i.from_user, public.roommate_name(i.from_user), pr.avatar_url,
         tp.level, tp.department, i.message, i.status, i.created_at, i.conversation_id,
         case when tp.id is not null then public.roommate_match(mine, tp) end
    from public.roommate_interests i
    left join public.profiles pr on pr.id = i.from_user
    left join public.roommate_posts tp on tp.user_id = i.from_user and tp.status = 'open'
   where i.post_id = mine.id
   order by (i.status = 'pending') desc, i.created_at desc
   limit 50;
end;
$$;

-- For the home card: nearby open posts, people waiting on me.
create or replace function public.roommate_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  mine public.roommate_posts;
  have_mine boolean;
  v_space text;
  v_campus uuid;
  v_nearby integer;
  v_pending integer := 0;
begin
  if me is null then return jsonb_build_object('has_post', false, 'nearby', 0, 'pending', 0); end if;
  v_space := public.user_space(me);
  v_campus := public.roommate_campus(me);
  select * into mine from public.roommate_posts mp where mp.user_id = me and mp.status = 'open';
  have_mine := found;
  select count(*) into v_nearby
    from public.roommate_posts p
   where p.status = 'open' and p.expires_at > now() and p.user_id <> me and p.space = v_space
     and (v_campus is null or p.campus_id is null or p.campus_id = v_campus)
     and (not have_mine or public.roommate_gender_ok(mine, p));
  if have_mine then
    select count(*) into v_pending from public.roommate_interests where post_id = mine.id and status = 'pending';
  end if;
  return jsonb_build_object('has_post', have_mine, 'nearby', v_nearby, 'pending', v_pending);
end;
$$;

/* ------------------------------ grants ------------------------------ */

revoke all on function public.roommate_name(uuid) from public, anon, authenticated;
revoke all on function public.roommate_campus(uuid) from public, anon, authenticated;
revoke all on function public.roommate_budget_text(integer, integer) from public, anon, authenticated;
revoke all on function public.roommate_clean_json(jsonb, boolean) from public, anon, authenticated;
revoke all on function public.roommate_fit(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.roommate_gender_ok(public.roommate_posts, public.roommate_posts) from public, anon, authenticated;
revoke all on function public.roommate_match(public.roommate_posts, public.roommate_posts) from public, anon, authenticated;
revoke all on function public.roommate_open_chat(uuid, uuid) from public, anon, authenticated;

revoke all on function public.save_roommate_post(text, integer, integer, date, text, text, text, text, jsonb, jsonb, text) from public, anon;
revoke all on function public.roommate_feed(text, text, integer, text, integer) from public, anon;
revoke all on function public.roommate_post_detail(uuid) from public, anon;
revoke all on function public.close_roommate_post(uuid, boolean) from public, anon;
revoke all on function public.roommate_express_interest(uuid, text) from public, anon;
revoke all on function public.roommate_respond_interest(uuid, boolean) from public, anon;
revoke all on function public.roommate_chat(uuid) from public, anon;
revoke all on function public.roommate_my_interests() from public, anon;
revoke all on function public.roommate_incoming() from public, anon;
revoke all on function public.roommate_summary() from public, anon;
grant execute on function public.save_roommate_post(text, integer, integer, date, text, text, text, text, jsonb, jsonb, text) to authenticated;
grant execute on function public.roommate_feed(text, text, integer, text, integer) to authenticated;
grant execute on function public.roommate_post_detail(uuid) to authenticated;
grant execute on function public.close_roommate_post(uuid, boolean) to authenticated;
grant execute on function public.roommate_express_interest(uuid, text) to authenticated;
grant execute on function public.roommate_respond_interest(uuid, boolean) to authenticated;
grant execute on function public.roommate_chat(uuid) to authenticated;
grant execute on function public.roommate_my_interests() to authenticated;
grant execute on function public.roommate_incoming() to authenticated;
grant execute on function public.roommate_summary() to authenticated;
