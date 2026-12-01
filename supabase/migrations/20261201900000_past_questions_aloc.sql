-- Real past questions (ALOC): a server-side cache of questions fetched by the past-questions edge
-- function (service role only), a per-user rate limit, owner-only seen / attempt / saved tables.
-- The app never reads the cache tables; it talks to the edge function and to its own rows.

-- ---------------------------------------------------------------- cache (service role only)
create table if not exists public.aloc_questions (
  id uuid primary key default gen_random_uuid(),
  exam text not null check (exam in ('jamb', 'waec', 'neco', 'post_utme')),
  subject text not null,
  year integer not null default 0,
  source_id text not null,
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  unique (exam, subject, year, source_id)
);
create index if not exists aloc_questions_pool_idx on public.aloc_questions (exam, subject, year);

-- Small key/value cache: subject catalog, years per subject, upstream credit balance, cool-down.
create table if not exists public.aloc_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.aloc_questions enable row level security;
alter table public.aloc_kv enable row level security;
revoke all on public.aloc_questions, public.aloc_kv from public, anon, authenticated;

-- ---------------------------------------------------------------- per-user fetch log (rate limit)
create table if not exists public.past_question_fetch_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now()
);
create index if not exists past_question_fetch_log_user_idx on public.past_question_fetch_log (user_id, at desc);
alter table public.past_question_fetch_log enable row level security;
revoke all on public.past_question_fetch_log from public, anon, authenticated;

-- ---------------------------------------------------------------- owner-only tables
create table if not exists public.past_question_seen (
  user_id uuid not null references auth.users (id) on delete cascade,
  question_id uuid not null references public.aloc_questions (id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (user_id, question_id)
);
create index if not exists past_question_seen_question_idx on public.past_question_seen (question_id);

create table if not exists public.past_question_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  exam text not null check (exam in ('jamb', 'waec', 'neco', 'post_utme')),
  subject text not null check (char_length(subject) between 1 and 60),
  year integer check (year is null or year between 1980 and 2100),
  mode text not null check (mode in ('practice', 'timed')),
  score integer not null check (score >= 0),
  total integer not null check (total between 1 and 100),
  duration_s integer not null default 0 check (duration_s between 0 and 86400),
  answers jsonb not null default '[]'::jsonb
    check (jsonb_typeof(answers) = 'array' and pg_column_size(answers) < 400000),
  created_at timestamptz not null default now(),
  check (score <= total)
);
create index if not exists past_question_attempts_user_idx on public.past_question_attempts (user_id, created_at desc);

create table if not exists public.past_question_saved (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  question_id uuid not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) < 20000),
  created_at timestamptz not null default now(),
  primary key (user_id, question_id)
);

do $$
declare
  t text;
begin
  foreach t in array array['past_question_seen', 'past_question_attempts', 'past_question_saved'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))',
      t || '_owner_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()))',
      t || '_owner_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      t || '_owner_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (user_id = (select auth.uid()))',
      t || '_owner_delete', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- functions (service role only)
-- Counts a fetch against the user's hourly allowance. Returns whether it was allowed.
create or replace function public.past_question_rate_hit(p_user uuid, p_limit integer default 30)
returns table (allowed boolean, used integer, retry_after_s integer)
language plpgsql
volatile
set search_path = public
as $$
#variable_conflict use_column
declare
  v_used integer;
  v_oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('pq_rate:' || p_user::text, 0));
  delete from public.past_question_fetch_log l where l.user_id = p_user and l.at < now() - interval '2 hours';
  select count(*), min(l.at) into v_used, v_oldest
    from public.past_question_fetch_log l
   where l.user_id = p_user and l.at >= now() - interval '1 hour';
  if v_used >= greatest(p_limit, 1) then
    return query select false, v_used,
      greatest(1, ceil(extract(epoch from (v_oldest + interval '1 hour' - now())))::integer);
    return;
  end if;
  insert into public.past_question_fetch_log (user_id) values (p_user);
  return query select true, v_used + 1, 0;
end;
$$;

-- How many cached questions in a pool this user has not seen (and was not asked to exclude).
create or replace function public.past_question_unseen(
  p_user uuid, p_exam text, p_subject text, p_years integer[] default null, p_exclude uuid[] default null
)
returns integer
language sql
stable
set search_path = public
as $$
  select count(*)::integer
    from public.aloc_questions q
   where q.exam = p_exam and q.subject = p_subject
     and (p_years is null or q.year = any (p_years))
     and not (q.id = any (coalesce(p_exclude, '{}'::uuid[])))
     and not exists (select 1 from public.past_question_seen s where s.user_id = p_user and s.question_id = q.id);
$$;

-- Picks p_count random questions the user has not seen from a pool and marks them seen. When the
-- pool has fewer unseen questions than asked, the user's history for that pool is cleared first
-- (today's picks stay out of the refill).
create or replace function public.past_question_pick(
  p_user uuid, p_exam text, p_subject text, p_years integer[] default null,
  p_exclude uuid[] default null, p_count integer default 10
)
returns table (id uuid, year integer, payload jsonb, unseen_left integer)
language plpgsql
volatile
set search_path = public
as $$
#variable_conflict use_column
declare
  v_n integer := least(greatest(coalesce(p_count, 10), 1), 40);
  v_ex uuid[] := coalesce(p_exclude, '{}'::uuid[]);
  v_pool uuid[];
  v_pick uuid[];
  v_more uuid[];
  v_left integer;
begin
  select array_agg(q.id) into v_pool
    from public.aloc_questions q
   where q.exam = p_exam and q.subject = p_subject and (p_years is null or q.year = any (p_years));
  if v_pool is null then return; end if;

  select array_agg(t.qid) into v_pick
    from (select x as qid from unnest(v_pool) x
           where not (x = any (v_ex))
             and not exists (select 1 from public.past_question_seen s where s.user_id = p_user and s.question_id = x)
           order by random() limit v_n) t;
  v_pick := coalesce(v_pick, '{}'::uuid[]);

  if cardinality(v_pick) < v_n then
    delete from public.past_question_seen s
     where s.user_id = p_user and s.question_id = any (v_pool) and not (s.question_id = any (v_pick));
    select array_agg(t.qid) into v_more
      from (select x as qid from unnest(v_pool) x
             where not (x = any (v_pick)) and not (x = any (v_ex))
             order by random() limit v_n - cardinality(v_pick)) t;
    v_pick := v_pick || coalesce(v_more, '{}'::uuid[]);
  end if;
  if cardinality(v_pick) = 0 then return; end if;

  insert into public.past_question_seen (user_id, question_id)
  select p_user, x from unnest(v_pick) x
  on conflict (user_id, question_id) do update set seen_at = now();

  select count(*) into v_left
    from unnest(v_pool) x
   where not exists (select 1 from public.past_question_seen s where s.user_id = p_user and s.question_id = x);

  return query
  select q.id, q.year, q.payload, v_left
    from unnest(v_pick) with ordinality p(qid, ord)
    join public.aloc_questions q on q.id = p.qid
   order by random();
end;
$$;

revoke all on function public.past_question_rate_hit(uuid, integer) from public, anon, authenticated;
revoke all on function public.past_question_unseen(uuid, text, text, integer[], uuid[]) from public, anon, authenticated;
revoke all on function public.past_question_pick(uuid, text, text, integer[], uuid[], integer) from public, anon, authenticated;
grant execute on function public.past_question_rate_hit(uuid, integer) to service_role;
grant execute on function public.past_question_unseen(uuid, text, text, integer[], uuid[]) to service_role;
grant execute on function public.past_question_pick(uuid, text, text, integer[], uuid[], integer) to service_role;
