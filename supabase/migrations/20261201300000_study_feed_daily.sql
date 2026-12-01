-- Study feed once a day instead of hourly. Each scope (department, or an exam-prep subject) gets one
-- tip, one topic and one Q&A per day, and each student gets at most one study-feed push a day.
-- Exam-prep students rotate through their chosen subjects (and the card kinds) from day to day.

-- Members of exam scopes come with the exams they are preparing for, so cards fit JAMB, WAEC, NECO...
drop function if exists public.study_feed_scopes();
create function public.study_feed_scopes()
returns table (scope_key text, label text, exam boolean, users uuid[], exams text[])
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
  ),
  g as (
    select k.key, array_agg(distinct k.user_id) as members from k group by k.key
  )
  select g.key,
         public.study_feed_scope_label(g.key),
         g.key like 'exam%',
         g.members,
         case when g.key like 'exam%' then coalesce(
           (select array_agg(distinct lower(btrim(t)))
              from public.student_profiles sp, unnest(sp.exam_targets) t
             where sp.user_id = any (g.members) and btrim(t) <> ''),
           '{}'::text[])
         else '{}'::text[] end
    from g;
$$;

-- Newest day first; within a day, one card per scope before the next, so a prep student's
-- home card shows each of their subjects instead of three cards from one.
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
  with mine as (
    select public.study_feed_scope_keys(auth.uid()) as keys
  ),
  ranked as (
    select i.*,
           (i.created_at at time zone 'Africa/Lagos')::date as day,
           row_number() over (
             partition by i.scope_key, (i.created_at at time zone 'Africa/Lagos')::date
             order by i.created_at desc
           ) as rn
      from public.study_feed_items i, mine
     where i.scope_key = any (mine.keys)
  )
  select r.id, r.kind, r.title, r.summary, r.scope_label, r.created_at, r.detail_md is not null,
         exists (select 1 from public.study_feed_saves s
                  where s.item_id = r.id and s.user_id = auth.uid() and s.note_id is not null)
    from ranked r
   order by r.day desc, r.rn, r.created_at desc
   limit least(greatest(coalesce(p_limit, 6), 1), 60);
$$;

-- Kept for older callers; now also skips students who already had a study-feed push today.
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
     and public.wants_alert(u, 'study_tips')
     and not exists (select 1 from public.notifications n
                      where n.user_id = u and n.group_key = 'study-feed'
                        and n.created_at > now() - interval '18 hours');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- One push per student per day, picked from the cards written since p_since. Students with several
-- scopes (exam subjects) rotate: day N prefers their N-th subject, and the kind rotates too.
create or replace function public.study_feed_daily_push(p_since timestamptz)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_day integer := (now() at time zone 'Africa/Lagos')::date - date '2026-01-01';
  v_count integer;
begin
  with members as (
    select x.uid,
           (select array_agg(s order by s) from unnest(public.study_feed_scope_keys(x.uid)) s) as ks
      from (select user_id as uid from public.campus_memberships
            union
            select user_id from public.student_profiles) x
  ),
  pick as (
    select distinct on (m.uid)
           m.uid, i.id as item_id, i.kind as item_kind, i.title as item_title,
           i.summary as item_summary, i.scope_label as item_scope, cardinality(m.ks) as n_scopes
      from members m
      join public.study_feed_items i
        on i.scope_key = any (m.ks) and i.created_at >= p_since
     where cardinality(m.ks) > 0
       and exists (select 1 from public.profiles p where p.id = m.uid)
       and public.wants_alert(m.uid, 'study_tips')
       and not exists (select 1 from public.notifications n
                        where n.user_id = m.uid and n.group_key = 'study-feed'
                          and n.created_at > now() - interval '18 hours')
     order by m.uid,
              (i.scope_key = m.ks[1 + v_day % cardinality(m.ks)]) desc,
              (i.kind = (array['question', 'tip', 'topic'])[1 + v_day % 3]) desc,
              i.created_at desc
  )
  insert into public.notifications (user_id, title, body, link, category, group_key, app_audience)
  select p.uid,
         left(case p.item_kind when 'tip' then 'Tip: ' when 'question' then 'Q: ' else '' end || p.item_title, 140),
         left(case when p.n_scopes > 1 then p.item_scope || ': ' else '' end || p.item_summary, 200),
         '/study/feed/' || p.item_id,
         'study',
         'study-feed',
         'student'
    from pick p;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.study_feed_scopes() from public, anon, authenticated;
revoke all on function public.study_feed_daily_push(timestamptz) from public, anon, authenticated;
grant execute on function public.study_feed_scopes() to service_role;
grant execute on function public.study_feed_daily_push(timestamptz) to service_role;
revoke all on function public.my_study_feed(integer) from public, anon;
grant execute on function public.my_study_feed(integer) to authenticated;

-- 06:30 Lagos; the 08:30 and 10:30 runs only pick up scopes the first run did not reach.
select cron.unschedule(jobname) from cron.job where jobname in ('study-feed-hourly', 'study-feed-daily');
select cron.schedule(
  'study-feed-daily',
  '30 5,7,9 * * *',
  $cron$
  select net.http_post(
    url := 'https://dwdqeapwesrjsvenbwvk.supabase.co/functions/v1/study-feed',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-feed-token', (select value from public.internal_secrets where key = 'study_feed_token')
    ),
    body := '{"action":"generate"}'::jsonb,
    timeout_milliseconds := 30000
  );
  $cron$
);
