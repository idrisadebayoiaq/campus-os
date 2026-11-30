-- Celebrations: matriculation, graduation, birthday, convocation and custom days.
-- Students set their own; a school authority can set one for a whole school, campus,
-- department or level. The app shows a full-screen popup on the day (once per day)
-- and a daily 07:30 Lagos push goes out through notifications -> push-dispatch.

create table if not exists public.celebrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  institution_id uuid references public.institutions(id) on delete cascade,
  campus_id uuid references public.campuses(id) on delete cascade,
  department_id uuid references public.departments(id) on delete cascade,
  level text,
  kind text not null check (kind in ('matriculation', 'graduation', 'birthday', 'convocation', 'custom')),
  title text not null check (char_length(title) between 1 and 60),
  message text check (message is null or char_length(message) <= 160),
  theme text not null default 'confetti' check (theme in ('confetti', 'fireworks', 'gown', 'stars')),
  event_date date not null,
  yearly boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_by_role text not null check (created_by_role in ('self', 'school')),
  notified_on date,
  created_at timestamptz not null default now(),
  constraint celebrations_scope check (
    (created_by_role = 'self' and user_id is not null and institution_id is null)
    or (created_by_role = 'school' and user_id is null and institution_id is not null)
  )
);
create index if not exists celebrations_user_idx on public.celebrations (user_id) where user_id is not null;
create index if not exists celebrations_inst_idx on public.celebrations (institution_id) where institution_id is not null;
create index if not exists celebrations_date_idx on public.celebrations (event_date);

create table if not exists public.celebration_seen (
  user_id uuid not null references auth.users(id) on delete cascade,
  celebration_id uuid not null references public.celebrations(id) on delete cascade,
  seen_on date not null,
  seen_at timestamptz not null default now(),
  primary key (user_id, celebration_id, seen_on)
);

alter table public.celebrations enable row level security;
alter table public.celebration_seen enable row level security;

revoke all on public.celebrations, public.celebration_seen from public, anon, authenticated;
grant select on public.celebrations, public.celebration_seen to authenticated;

drop policy if exists celebrations_own_read on public.celebrations;
create policy celebrations_own_read on public.celebrations for select to authenticated
  using (user_id = auth.uid() or (institution_id is not null and public.is_school_admin_for(institution_id)));

drop policy if exists celebration_seen_own_read on public.celebration_seen;
create policy celebration_seen_own_read on public.celebration_seen for select to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------- helpers

create or replace function public._lagos_today() returns date
language sql stable set search_path = public
as $$ select (now() at time zone 'Africa/Lagos')::date; $$;

-- The day this celebration lands on, as seen from p_today (yearly ones repeat; Feb 29 -> Feb 28).
create or replace function public._celebration_on(c public.celebrations, p_today date)
returns date language plpgsql immutable set search_path = public
as $$
declare
  v_m int := extract(month from c.event_date)::int;
  v_d int := extract(day from c.event_date)::int;
  v_y int := extract(year from p_today)::int;
  v_this date;
begin
  if not c.yearly then return c.event_date; end if;
  v_this := make_date(v_y, v_m, least(v_d, extract(day from (make_date(v_y, v_m, 1) + interval '1 month - 1 day'))::int));
  if v_this >= p_today then return v_this; end if;
  v_y := v_y + 1;
  return make_date(v_y, v_m, least(v_d, extract(day from (make_date(v_y, v_m, 1) + interval '1 month - 1 day'))::int));
end;
$$;
-- Does this celebration belong to this student?
create or replace function public._celebration_applies(c public.celebrations, p_user uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select case
    when c.user_id is not null then c.user_id = p_user
    else exists (
      select 1
      from public.campus_memberships m
      left join public.student_profiles sp on sp.user_id = m.user_id
      where m.user_id = p_user
        and m.institution_id = c.institution_id
        and (c.campus_id is null or m.campus_id = c.campus_id)
        and (c.department_id is null or m.department_id = c.department_id)
        and (c.level is null or coalesce(nullif(sp.academic_level, ''), m.year_of_study) = c.level)
    ) end;
$$;

create or replace function public._celebration_default_theme(p_kind text)
returns text language sql immutable set search_path = public
as $$
  select case p_kind when 'graduation' then 'gown' when 'convocation' then 'fireworks'
                     when 'matriculation' then 'stars' else 'confetti' end;
$$;

create or replace function public._celebration_emoji(p_kind text)
returns text language sql immutable set search_path = public
as $$
  select case p_kind when 'graduation' then E'\U0001F393' when 'convocation' then E'\U0001F393'
                     when 'matriculation' then E'\U0001F31F' when 'birthday' then E'\U0001F382'
                     else E'\U0001F389' end;
$$;

create or replace function public._celebration_default_message(p_kind text)
returns text language sql immutable set search_path = public
as $$
  select case p_kind
    when 'matriculation' then 'Welcome to the family. Your story starts today.'
    when 'graduation' then 'You did it. Every late night was worth it.'
    when 'convocation' then 'A big day for you. Wear that gown with pride.'
    when 'birthday' then 'Another year of you. Make it a good one.'
    else 'Today is yours. Enjoy every minute.' end;
$$;

-- Push for one celebration: one notification per matching student (push-dispatch delivers it).
create or replace function public._celebration_push(p_id uuid)
returns integer language plpgsql volatile security definer set search_path = public
as $$
declare
  c public.celebrations;
  v_count integer := 0;
begin
  select * into c from public.celebrations where id = p_id;
  if not found then return 0; end if;
  insert into public.notifications (user_id, title, body, link, category, group_key, app_audience)
  select u.uid,
         left(public._celebration_emoji(c.kind) || ' Congratulations, ' ||
              coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), 'friend') || '!', 100),
         left(coalesce(nullif(trim(c.message), ''), c.title), 160),
         '/celebrations', 'celebration', 'celebration-' || c.id::text, 'student'
  from (
    select c.user_id as uid where c.user_id is not null
    union
    select m.user_id from public.campus_memberships m
    left join public.student_profiles sp on sp.user_id = m.user_id
    where c.user_id is null
      and m.institution_id = c.institution_id
      and (c.campus_id is null or m.campus_id = c.campus_id)
      and (c.department_id is null or m.department_id = c.department_id)
      and (c.level is null or coalesce(nullif(sp.academic_level, ''), m.year_of_study) = c.level)
  ) u
  left join public.profiles p on p.id = u.uid
  where u.uid is not null;
  get diagnostics v_count = row_count;
  update public.celebrations set notified_on = public._lagos_today() where id = c.id;
  return v_count;
end;
$$;

-- Cron entry: pushes everything due today that has not been pushed today.
create or replace function public.celebration_daily_push()
returns integer language plpgsql volatile security definer set search_path = public
as $$
declare
  c public.celebrations;
  v_today date := public._lagos_today();
  v_total integer := 0;
begin
  for c in
    select * from public.celebrations
    where (notified_on is distinct from v_today)
      and public._celebration_on(celebrations, v_today) = v_today
  loop
    v_total := v_total + public._celebration_push(c.id);
  end loop;
  return v_total;
end;
$$;

-- ------------------------------------------------------- student RPCs

create or replace function public.set_my_celebration(
  p_kind text, p_date date, p_title text default null, p_message text default null, p_theme text default null
) returns uuid
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_title text := nullif(trim(coalesce(p_title, '')), '');
  v_msg text := nullif(trim(coalesce(p_message, '')), '');
begin
  if v_uid is null then raise exception 'Sign in first.'; end if;
  if p_kind not in ('matriculation', 'graduation', 'birthday', 'convocation', 'custom') then
    raise exception 'Pick what you are celebrating.';
  end if;
  if p_date is null then raise exception 'Pick a date.'; end if;
  if (select count(*) from public.celebrations where user_id = v_uid) >= 20 then
    raise exception 'You can keep up to 20 celebrations.';
  end if;
  if p_theme is not null and p_theme not in ('confetti', 'fireworks', 'gown', 'stars') then
    raise exception 'Unknown style.';
  end if;
  v_title := left(coalesce(v_title, initcap(p_kind)), 60);
  insert into public.celebrations (user_id, kind, title, message, theme, event_date, yearly, created_by, created_by_role)
  values (v_uid, p_kind, v_title, left(v_msg, 160), coalesce(p_theme, public._celebration_default_theme(p_kind)),
          p_date, p_kind = 'birthday', v_uid, 'self')
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.delete_my_celebration(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  delete from public.celebrations where id = p_id and user_id = auth.uid() and created_by_role = 'self';
end;
$$;

create or replace function public.my_celebrations()
returns table (
  id uuid, kind text, title text, message text, theme text, event_date date,
  mine boolean, from_school boolean, school_name text, days_until integer
)
language sql stable security definer set search_path = public
as $$
  select c.id, c.kind, c.title, c.message, c.theme, c.event_date,
         c.user_id is not null as mine,
         c.user_id is null as from_school,
         i.short_name as school_name,
         (public._celebration_on(c, public._lagos_today()) - public._lagos_today())::integer as days_until
  from public.celebrations c
  left join public.institutions i on i.id = c.institution_id
  where auth.uid() is not null
    and public._celebration_applies(c, auth.uid())
    and (c.user_id is not null or c.yearly or c.event_date >= public._lagos_today() - 7)
  order by (public._celebration_on(c, public._lagos_today()) < public._lagos_today()), 10, c.created_at desc
  limit 100;
$$;

create or replace function public.todays_celebrations()
returns table (
  id uuid, kind text, title text, message text, theme text, event_date date,
  from_school boolean, school_name text, first_name text, avatar_url text, years integer
)
language sql stable security definer set search_path = public
as $$
  select c.id, c.kind, c.title, c.message, c.theme, c.event_date,
         c.user_id is null as from_school,
         coalesce(i.short_name, i.name) as school_name,
         coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), 'Friend') as first_name,
         p.avatar_url,
         (extract(year from public._lagos_today()) - extract(year from c.event_date))::integer as years
  from public.celebrations c
  left join public.institutions i on i.id = c.institution_id
  left join public.profiles p on p.id = auth.uid()
  where auth.uid() is not null
    and public._celebration_on(c, public._lagos_today()) = public._lagos_today()
    and public._celebration_applies(c, auth.uid())
    and not exists (
      select 1 from public.celebration_seen s
      where s.user_id = auth.uid() and s.celebration_id = c.id and s.seen_on = public._lagos_today()
    )
  order by c.created_at
  limit 5;
$$;

create or replace function public.mark_celebration_seen(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare
  c public.celebrations;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into c from public.celebrations where id = p_id;
  if not found or not public._celebration_applies(c, auth.uid()) then return; end if;
  insert into public.celebration_seen (user_id, celebration_id, seen_on)
  values (auth.uid(), p_id, public._lagos_today())
  on conflict do nothing;
end;
$$;

-- --------------------------------------------------- school authority RPCs

create or replace function public.school_set_celebration(
  p_institution uuid, p_campus uuid, p_department uuid, p_level text,
  p_kind text, p_date date, p_title text default null, p_message text default null, p_theme text default null
) returns uuid
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_id uuid;
  v_title text := nullif(trim(coalesce(p_title, '')), '');
  v_msg text := nullif(trim(coalesce(p_message, '')), '');
  v_level text := nullif(trim(coalesce(p_level, '')), '');
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_institution is null or not public.is_school_admin_for(p_institution) then
    raise exception 'Only school authorities can do this.';
  end if;
  if p_kind not in ('matriculation', 'graduation', 'birthday', 'convocation', 'custom') then
    raise exception 'Pick what you are celebrating.';
  end if;
  if p_date is null then raise exception 'Pick a date.'; end if;
  if p_campus is not null and not exists (select 1 from public.campuses where id = p_campus and institution_id = p_institution) then
    raise exception 'That campus is not part of this school.';
  end if;
  if p_department is not null and not exists (select 1 from public.departments where id = p_department and institution_id = p_institution) then
    raise exception 'That department is not part of this school.';
  end if;
  if p_theme is not null and p_theme not in ('confetti', 'fireworks', 'gown', 'stars') then
    raise exception 'Unknown style.';
  end if;
  v_title := left(coalesce(v_title, initcap(p_kind)), 60);
  insert into public.celebrations (institution_id, campus_id, department_id, level, kind, title, message, theme,
                                   event_date, yearly, created_by, created_by_role)
  values (p_institution, p_campus, p_department, v_level, p_kind, v_title, left(v_msg, 160),
          coalesce(p_theme, public._celebration_default_theme(p_kind)), p_date, false, auth.uid(), 'school')
  returning id into v_id;
  -- Created for today after the morning push already ran: send it now.
  if p_date = public._lagos_today() then
    perform public._celebration_push(v_id);
  end if;
  return v_id;
end;
$$;

create or replace function public.school_celebrations(p_institution uuid)
returns table (
  id uuid, kind text, title text, message text, theme text, event_date date,
  campus_name text, department_name text, level text, created_at timestamptz
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.uid() is null or p_institution is null or not public.is_school_admin_for(p_institution) then
    raise exception 'Only school authorities can do this.';
  end if;
  return query
    select c.id, c.kind, c.title, c.message, c.theme, c.event_date,
           ca.name, d.name, c.level, c.created_at
    from public.celebrations c
    left join public.campuses ca on ca.id = c.campus_id
    left join public.departments d on d.id = c.department_id
    where c.institution_id = p_institution
    order by c.event_date desc, c.created_at desc
    limit 100;
end;
$$;

create or replace function public.school_delete_celebration(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare
  v_inst uuid;
begin
  select institution_id into v_inst from public.celebrations where id = p_id and created_by_role = 'school';
  if v_inst is null then return; end if;
  if auth.uid() is null or not public.is_school_admin_for(v_inst) then
    raise exception 'Only school authorities can do this.';
  end if;
  delete from public.celebrations where id = p_id;
end;
$$;

-- --------------------------------------------------------------- grants

revoke execute on function
  public._lagos_today(),
  public._celebration_on(public.celebrations, date),
  public._celebration_applies(public.celebrations, uuid),
  public._celebration_default_theme(text),
  public._celebration_emoji(text),
  public._celebration_default_message(text),
  public._celebration_push(uuid),
  public.celebration_daily_push()
from public, anon, authenticated;
grant execute on function public.celebration_daily_push() to service_role;

revoke execute on function
  public.set_my_celebration(text, date, text, text, text),
  public.delete_my_celebration(uuid),
  public.my_celebrations(),
  public.todays_celebrations(),
  public.mark_celebration_seen(uuid),
  public.school_set_celebration(uuid, uuid, uuid, text, text, date, text, text, text),
  public.school_celebrations(uuid),
  public.school_delete_celebration(uuid)
from public, anon;
grant execute on function
  public.set_my_celebration(text, date, text, text, text),
  public.delete_my_celebration(uuid),
  public.my_celebrations(),
  public.todays_celebrations(),
  public.mark_celebration_seen(uuid),
  public.school_set_celebration(uuid, uuid, uuid, text, text, date, text, text, text),
  public.school_celebrations(uuid),
  public.school_delete_celebration(uuid)
to authenticated;
