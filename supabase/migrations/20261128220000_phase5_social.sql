-- Phase 5: Feeds and People
-- Posts, media, likes, reposts, quotes, bookmarks, views, hashtags, follows, connections, privacy,
-- message requests and moderation. Exam-prep students live in a separate space ('prep').

insert into public.platform_settings (key, value, description) values
  ('social_enabled', 'true'::jsonb, 'Master switch for posts and feeds'),
  ('social_require_verified', 'false'::jsonb, 'Only verified students can post'),
  ('social_posts_per_hour', '20'::jsonb, 'Posts, quotes and reposts per person per hour'),
  ('social_replies_per_hour', '60'::jsonb, 'Replies per person per hour'),
  ('social_posts_per_day', '150'::jsonb, 'All posts per person per day'),
  ('social_report_hide_after', '3'::jsonb, 'Distinct reports that hide a post until a moderator looks')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
create table if not exists public.social_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_]{3,24}$'),
  headline text not null default '' check (char_length(headline) <= 80),
  bio text not null default '' check (char_length(bio) <= 280),
  interests text[] not null default '{}',
  banner_url text,
  followers_count integer not null default 0,
  following_count integer not null default 0,
  posts_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.privacy_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  who_can_message text not null default 'everyone' check (who_can_message in ('everyone', 'connections', 'nobody')),
  profile_visibility text not null default 'public' check (profile_visibility in ('public', 'school', 'connections')),
  show_school boolean not null default true,
  searchable boolean not null default true,
  read_receipts boolean not null default true,
  show_online boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.follows (
  follower_id uuid not null references auth.users(id) on delete cascade,
  followee_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index if not exists follows_followee_idx on public.follows (followee_id);

create table if not exists public.connections (
  user_a uuid not null references auth.users(id) on delete cascade,
  user_b uuid not null references auth.users(id) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  primary key (user_a, user_b),
  check (user_a < user_b)
);
create index if not exists connections_b_idx on public.connections (user_b);

create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create table if not exists public.user_mutes (
  muter_id uuid not null references auth.users(id) on delete cascade,
  muted_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (muter_id, muted_id)
);

create table if not exists public.message_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  conversation_id uuid references public.conversations(id) on delete set null,
  created_at timestamptz not null default now(),
  responded_at timestamptz
);
create unique index if not exists message_requests_one_pending on public.message_requests (sender_id, recipient_id) where status = 'pending';
create index if not exists message_requests_recipient_idx on public.message_requests (recipient_id, status);

-- ---------------------------------------------------------------------------
-- Posts
-- ---------------------------------------------------------------------------
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id) on delete cascade,
  kind text not null default 'post' check (kind in ('post', 'reply', 'quote', 'repost')),
  body text not null default '' check (char_length(body) <= 500),
  parent_id uuid references public.posts(id) on delete cascade,
  root_id uuid references public.posts(id) on delete cascade,
  quote_of uuid references public.posts(id) on delete set null,
  repost_of uuid references public.posts(id) on delete cascade,
  audience text not null default 'public' check (audience in ('public', 'school', 'followers')),
  reply_policy text not null default 'everyone' check (reply_policy in ('everyone', 'followers', 'connections', 'mentioned', 'nobody')),
  space text not null default 'main' check (space in ('main', 'prep')),
  institution_id uuid references public.institutions(id) on delete set null,
  is_official boolean not null default false,
  official_institution_id uuid references public.institutions(id) on delete set null,
  status text not null default 'live' check (status in ('live', 'pending', 'removed')),
  mentions uuid[] not null default '{}',
  hashtags text[] not null default '{}',
  like_count integer not null default 0,
  reply_count integer not null default 0,
  repost_count integer not null default 0,
  quote_count integer not null default 0,
  bookmark_count integer not null default 0,
  view_count integer not null default 0,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind <> 'repost' or repost_of is not null),
  check (kind <> 'reply' or parent_id is not null)
);
create index if not exists posts_created_idx on public.posts (created_at desc) where deleted_at is null and status = 'live';
create index if not exists posts_author_idx on public.posts (author_id, created_at desc);
create index if not exists posts_parent_idx on public.posts (parent_id) where parent_id is not null;
create index if not exists posts_hashtags_idx on public.posts using gin (hashtags);
create index if not exists posts_official_idx on public.posts (created_at desc) where is_official;

create table if not exists public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  kind text not null check (kind in ('image', 'video')),
  path text not null,
  width integer,
  height integer,
  duration_ms integer,
  position integer not null default 0
);
create index if not exists post_media_post_idx on public.post_media (post_id, position);

create table if not exists public.post_likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create table if not exists public.post_bookmarks (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists post_bookmarks_user_idx on public.post_bookmarks (user_id, created_at desc);
create table if not exists public.post_views (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  primary key (post_id, user_id, day)
);

-- ---------------------------------------------------------------------------
-- Moderation
-- ---------------------------------------------------------------------------
create table if not exists public.post_reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('spam', 'abuse', 'harassment', 'adult', 'scam', 'misinformation', 'other')),
  details text not null default '' check (char_length(details) <= 500),
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  institution_id uuid references public.institutions(id) on delete set null,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (post_id, reporter_id)
);
create index if not exists post_reports_status_idx on public.post_reports (status, created_at desc);

create table if not exists public.user_restrictions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null default 'no_post' check (kind in ('no_post')),
  reason text not null default '',
  until timestamptz not null,
  imposed_by uuid references auth.users(id) on delete set null,
  institution_id uuid references public.institutions(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists user_restrictions_user_idx on public.user_restrictions (user_id, until);

create table if not exists public.moderation_actions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  institution_id uuid references public.institutions(id) on delete set null,
  target_type text not null check (target_type in ('post', 'user')),
  target_id uuid not null,
  action text not null,
  reason text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists moderation_actions_inst_idx on public.moderation_actions (institution_id, created_at desc);

create table if not exists public.school_social_settings (
  institution_id uuid primary key references public.institutions(id) on delete cascade,
  posting_enabled boolean not null default true,
  require_approval boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.banned_words (
  word text primary key check (word = lower(word)),
  action text not null default 'flag' check (action in ('flag', 'block'))
);
insert into public.banned_words (word, action) values ('scam alert', 'flag'), ('send me your pin', 'block'), ('whatsapp me for exam answers', 'flag')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- RLS: reads only through the functions below, except a few direct reads
-- ---------------------------------------------------------------------------
alter table public.social_profiles enable row level security;
alter table public.privacy_settings enable row level security;
alter table public.follows enable row level security;
alter table public.connections enable row level security;
alter table public.user_blocks enable row level security;
alter table public.user_mutes enable row level security;
alter table public.message_requests enable row level security;
alter table public.posts enable row level security;
alter table public.post_media enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_bookmarks enable row level security;
alter table public.post_views enable row level security;
alter table public.post_reports enable row level security;
alter table public.user_restrictions enable row level security;
alter table public.moderation_actions enable row level security;
alter table public.school_social_settings enable row level security;
alter table public.banned_words enable row level security;

revoke all on public.social_profiles, public.privacy_settings, public.follows, public.connections, public.user_blocks, public.user_mutes,
  public.message_requests, public.posts, public.post_media, public.post_likes, public.post_bookmarks, public.post_views,
  public.post_reports, public.user_restrictions, public.moderation_actions, public.school_social_settings, public.banned_words
  from anon, authenticated;
grant all on public.social_profiles, public.privacy_settings, public.follows, public.connections, public.user_blocks, public.user_mutes,
  public.message_requests, public.posts, public.post_media, public.post_likes, public.post_bookmarks, public.post_views,
  public.post_reports, public.user_restrictions, public.moderation_actions, public.school_social_settings, public.banned_words
  to service_role;
-- Own rows only. Posts themselves are read through feed_posts / post_thread so visibility rules are applied.
grant select on public.privacy_settings, public.user_blocks, public.user_mutes, public.message_requests, public.post_bookmarks to authenticated;
grant select on public.school_social_settings to authenticated;

create policy privacy_own on public.privacy_settings for select to authenticated using (user_id = auth.uid());
create policy blocks_own on public.user_blocks for select to authenticated using (blocker_id = auth.uid());
create policy mutes_own on public.user_mutes for select to authenticated using (muter_id = auth.uid());
create policy message_requests_own on public.message_requests for select to authenticated using (sender_id = auth.uid() or recipient_id = auth.uid());
create policy bookmarks_own on public.post_bookmarks for select to authenticated using (user_id = auth.uid());
create policy school_social_read on public.school_social_settings for select to authenticated using (true);

do $$
begin
  begin alter publication supabase_realtime add table public.posts; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.message_requests; exception when duplicate_object then null; end;
end $$;

-- ---------------------------------------------------------------------------
-- Storage for post images and videos (public links, uploads into your own folder)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('post-media', 'post-media', true, 52428800)
on conflict (id) do nothing;
drop policy if exists "post media upload" on storage.objects;
create policy "post media upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "post media delete" on storage.objects;
create policy "post media delete" on storage.objects for delete to authenticated
  using (bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.user_institution(p_user uuid)
returns uuid
language sql stable security definer
set search_path = public
as $$
  select institution_id from public.campus_memberships where user_id = p_user and is_primary order by created_at desc limit 1;
$$;

create or replace function public.user_space(p_user uuid)
returns text
language sql stable security definer
set search_path = public
as $$
  select case when exists (select 1 from public.student_profiles where user_id = p_user and kind = 'exam_prep') then 'prep' else 'main' end;
$$;

create or replace function public.is_blocked_between(p_a uuid, p_b uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.user_blocks where (blocker_id = p_a and blocked_id = p_b) or (blocker_id = p_b and blocked_id = p_a));
$$;

create or replace function public.is_connected(p_a uuid, p_b uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.connections c where c.user_a = least(p_a, p_b) and c.user_b = greatest(p_a, p_b) and c.status = 'accepted');
$$;

create or replace function public.ensure_social_profile(p_user uuid)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  h text;
  base text;
  tries integer := 0;
begin
  select handle into h from public.social_profiles where user_id = p_user;
  if h is not null then
    insert into public.privacy_settings (user_id) values (p_user) on conflict do nothing;
    return h;
  end if;
  select lower(regexp_replace(coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'student'), '[^a-zA-Z0-9]', '', 'g')) into base from public.profiles where id = p_user;
  base := coalesce(nullif(left(base, 14), ''), 'student');
  if char_length(base) < 3 then base := base || 'ok'; end if;
  loop
    h := base || floor(random() * 9000 + 1000)::int::text;
    begin
      insert into public.social_profiles (user_id, handle) values (p_user, h);
      exit;
    exception when unique_violation then
      tries := tries + 1;
      if tries > 8 then h := base || replace(left(gen_random_uuid()::text, 8), '-', ''); insert into public.social_profiles (user_id, handle) values (p_user, h) on conflict do nothing; exit; end if;
    end;
  end loop;
  insert into public.privacy_settings (user_id) values (p_user) on conflict do nothing;
  return h;
end;
$$;

create or replace function public.can_manage_school_social(p_institution uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.is_staff() or (p_institution is not null and public.is_school_admin_for(p_institution));
$$;

create or replace function public.has_role_for(p_user uuid, p_role text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = p_user and role::text = p_role);
$$;

-- One person as the viewer sees them.
create or replace function public._author_json(p_author uuid, p_viewer uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id,
    'name', case when sp.kind = 'exam_prep' and p.id <> p_viewer then coalesce(nullif(trim(p.first_name), ''), 'Student')
                 else coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Student') end,
    'handle', soc.handle,
    'avatar_url', p.avatar_url,
    'headline', case when sp.kind = 'exam_prep' and p.id <> p_viewer then '' else coalesce(soc.headline, '') end,
    'label', case when public.has_role_for(p.id, 'admin') or public.has_role_for(p.id, 'support') then 'CampusOS'
                  when exists (select 1 from public.business_profiles b where b.owner_user_id = p.id and b.business_type::text = 'tutor' and b.is_active) then 'Tutor'
                  when exists (select 1 from public.user_roles ur where ur.user_id = p.id and ur.role::text = 'lecturer') then 'Lecturer'
                  when sp.kind = 'exam_prep' then 'Exam prep' end
  )
  from public.profiles p
  left join public.social_profiles soc on soc.user_id = p.id
  left join public.student_profiles sp on sp.user_id = p.id
  where p.id = p_author;
$$;

-- Can this person see this post?
create or replace function public.post_visible(p public.posts, p_viewer uuid)
returns boolean
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_space text := public.user_space(p_viewer);
begin
  if p.author_id = p_viewer then return p.deleted_at is null; end if;
  if public.is_staff() then return p.deleted_at is null; end if;
  if p.deleted_at is not null or p.status <> 'live' then return false; end if;
  if public.is_blocked_between(p.author_id, p_viewer) then return false; end if;
  if p.is_official then
    return p.official_institution_id is null or p.official_institution_id = public.user_institution(p_viewer);
  end if;
  if p.space <> v_space then return false; end if;
  if p.audience = 'public' then return true; end if;
  if p.audience = 'school' then return p.institution_id is not null and p.institution_id = public.user_institution(p_viewer); end if;
  return exists (select 1 from public.follows f where f.follower_id = p_viewer and f.followee_id = p.author_id);
end;
$$;

create or replace function public._post_json(p_id uuid, p_viewer uuid, p_depth integer default 0)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  p public.posts;
  inner_id uuid;
begin
  select * into p from public.posts where id = p_id;
  if not found then return null; end if;
  inner_id := coalesce(p.repost_of, p.quote_of);
  return jsonb_build_object(
    'id', p.id, 'kind', p.kind, 'body', case when p.deleted_at is not null or p.status = 'removed' then '' else p.body end,
    'created_at', p.created_at, 'edited_at', p.edited_at, 'parent_id', p.parent_id, 'root_id', p.root_id,
    'audience', p.audience, 'reply_policy', p.reply_policy, 'is_official', p.is_official, 'status', p.status,
    'like_count', p.like_count, 'reply_count', p.reply_count, 'repost_count', p.repost_count, 'quote_count', p.quote_count,
    'bookmark_count', p.bookmark_count, 'view_count', p.view_count, 'hashtags', p.hashtags,
    'author', public._author_json(p.author_id, p_viewer),
    'liked', exists (select 1 from public.post_likes l where l.post_id = p.id and l.user_id = p_viewer),
    'bookmarked', exists (select 1 from public.post_bookmarks b where b.post_id = p.id and b.user_id = p_viewer),
    'reposted', exists (select 1 from public.posts r where r.repost_of = p.id and r.author_id = p_viewer and r.deleted_at is null),
    'media', coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'path', m.path, 'width', m.width, 'height', m.height, 'duration_ms', m.duration_ms) order by m.position)
                         from public.post_media m where m.post_id = p.id), '[]'::jsonb),
    'inner', case when inner_id is not null and p_depth < 1 and exists (select 1 from public.posts x where x.id = inner_id and public.post_visible(x, p_viewer))
                  then public._post_json(inner_id, p_viewer, p_depth + 1) else null end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Counters and notifications
-- ---------------------------------------------------------------------------
create or replace function public._post_recount(p_id uuid)
returns void
language sql security definer
set search_path = public
as $$
  update public.posts t set
    reply_count = (select count(*) from public.posts x where x.parent_id = t.id and x.deleted_at is null and x.status = 'live'),
    repost_count = (select count(*) from public.posts x where x.repost_of = t.id and x.deleted_at is null and x.status = 'live'),
    quote_count = (select count(*) from public.posts x where x.quote_of = t.id and x.deleted_at is null and x.status = 'live')
  where t.id = p_id;
$$;

create or replace function public.posts_after_change()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  target uuid;
begin
  foreach target in array array[new.parent_id, new.repost_of, new.quote_of] loop
    if target is not null then perform public._post_recount(target); end if;
  end loop;
  if tg_op = 'INSERT' then
    update public.social_profiles set posts_count = posts_count + 1 where user_id = new.author_id and new.kind in ('post', 'quote');
  end if;
  return null;
end;
$$;
drop trigger if exists posts_after_change on public.posts;
create trigger posts_after_change after insert or update of status, deleted_at on public.posts
  for each row execute function public.posts_after_change();

create or replace function public.post_likes_after()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_post uuid := case when tg_op = 'DELETE' then old.post_id else new.post_id end;
  c integer;
  a uuid;
  who text;
begin
  update public.posts set like_count = (select count(*) from public.post_likes where post_id = v_post) where id = v_post returning like_count, author_id into c, a;
  if tg_op = 'INSERT' and a is not null and a <> new.user_id and c in (1, 5, 10, 25, 50, 100, 250, 500, 1000) then
    select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = new.user_id;
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
    values (a, case when c = 1 then who || ' liked your post' else c || ' people liked your post' end,
            coalesce((select left(body, 80) from public.posts where id = v_post), ''), '/post/' || v_post, 'mentions', new.user_id, 'post_like_' || v_post);
  end if;
  return null;
end;
$$;
drop trigger if exists post_likes_after on public.post_likes;
create trigger post_likes_after after insert or delete on public.post_likes for each row execute function public.post_likes_after();

create or replace function public.post_bookmarks_after()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_post uuid := case when tg_op = 'DELETE' then old.post_id else new.post_id end;
begin
  update public.posts set bookmark_count = (select count(*) from public.post_bookmarks where post_id = v_post) where id = v_post;
  return null;
end;
$$;
drop trigger if exists post_bookmarks_after on public.post_bookmarks;
create trigger post_bookmarks_after after insert or delete on public.post_bookmarks for each row execute function public.post_bookmarks_after();

create or replace function public.follows_after()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  a uuid := case when tg_op = 'DELETE' then old.follower_id else new.follower_id end;
  b uuid := case when tg_op = 'DELETE' then old.followee_id else new.followee_id end;
  who text;
begin
  update public.social_profiles set following_count = (select count(*) from public.follows where follower_id = a) where user_id = a;
  update public.social_profiles set followers_count = (select count(*) from public.follows where followee_id = b) where user_id = b;
  if tg_op = 'INSERT' then
    select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = a;
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
    values (b, who || ' followed you', '', '/people/' || a, 'mentions', a, 'follow_' || b);
  end if;
  return null;
end;
$$;
drop trigger if exists follows_after on public.follows;
create trigger follows_after after insert or delete on public.follows for each row execute function public.follows_after();

-- ---------------------------------------------------------------------------
-- Posting
-- ---------------------------------------------------------------------------
create or replace function public.post_create(p jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_kind text := coalesce(p ->> 'kind', 'post');
  v_text text := trim(coalesce(p ->> 'body', ''));
  v_parent uuid := nullif(p ->> 'parent_id', '')::uuid;
  v_quote uuid := nullif(p ->> 'quote_of', '')::uuid;
  v_repost uuid := nullif(p ->> 'repost_of', '')::uuid;
  v_audience text := coalesce(p ->> 'audience', 'public');
  v_policy text := coalesce(p ->> 'reply_policy', 'everyone');
  v_media jsonb := coalesce(p -> 'media', '[]'::jsonb);
  v_official boolean := coalesce((p ->> 'official')::boolean, false);
  v_official_inst uuid := nullif(p ->> 'official_institution_id', '')::uuid;
  v_inst uuid := public.user_institution(auth.uid());
  v_space text := public.user_space(auth.uid());
  v_status text := 'live';
  v_tags text[];
  v_mentions uuid[];
  tgt public.posts;
  new_id uuid := gen_random_uuid();
  recent integer;
  m jsonb;
  pos integer := 0;
  w record;
  settings public.school_social_settings;
  has_settings boolean := false;
  tag text;
  who text;
  handle_txt text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not public.setting_bool('social_enabled', true) then raise exception 'Posting is paused right now'; end if;
  if v_kind not in ('post', 'reply', 'quote', 'repost') then raise exception 'Invalid post'; end if;
  perform public.ensure_social_profile(me);
  if exists (select 1 from public.user_restrictions r where r.user_id = me and r.kind = 'no_post' and r.until > now()) then
    raise exception 'Your posting is restricted for now. Check your notifications.';
  end if;
  if public.setting_bool('social_require_verified', false) and not exists (
       select 1 from public.student_profiles s where s.user_id = me and coalesce(s.verification_level, 'unverified') <> 'unverified')
     and not public.is_staff() then
    raise exception 'Verify your student account to post';
  end if;
  if v_inst is not null then
    select * into settings from public.school_social_settings where institution_id = v_inst;
    has_settings := found;
    if found and not settings.posting_enabled and not v_official then raise exception 'Posting is turned off for your school'; end if;
  end if;
  if v_official then
    if not (public.is_staff() or (v_official_inst is not null and public.is_school_admin_for(v_official_inst))) then
      raise exception 'Only CampusOS staff and school authorities can post as official';
    end if;
    v_space := 'main';
  else
    v_official_inst := null;
  end if;
  if char_length(v_text) > 500 then raise exception 'Posts are up to 500 characters'; end if;
  if v_kind <> 'repost' and v_text = '' and jsonb_array_length(v_media) = 0 then raise exception 'Write something or add a photo'; end if;
  if jsonb_array_length(v_media) > 4 then raise exception 'Up to 4 photos or 1 video'; end if;
  if v_audience not in ('public', 'school', 'followers') then v_audience := 'public'; end if;
  if v_audience = 'school' and v_inst is null then v_audience := 'public'; end if;
  if v_space = 'prep' then v_audience := 'public'; end if;

  -- Rate limits
  select count(*) into recent from public.posts where author_id = me and created_at > now() - interval '1 hour'
     and ((v_kind = 'reply' and kind = 'reply') or (v_kind <> 'reply' and kind <> 'reply'));
  if recent >= (case when v_kind = 'reply' then public.setting_num('social_replies_per_hour', 60) else public.setting_num('social_posts_per_hour', 20) end) then
    raise exception 'You are posting too fast. Try again in a bit.';
  end if;
  select count(*) into recent from public.posts where author_id = me and created_at > now() - interval '1 day';
  if recent >= public.setting_num('social_posts_per_day', 150) then raise exception 'Daily posting limit reached'; end if;

  -- Targets
  if v_kind = 'reply' then
    select * into tgt from public.posts where id = v_parent;
    if not found or not public.post_visible(tgt, me) then raise exception 'That post is not available'; end if;
    if public.is_blocked_between(tgt.author_id, me) then raise exception 'You cannot reply to this post'; end if;
    if tgt.author_id <> me then
      if tgt.reply_policy = 'nobody' then raise exception 'Replies are turned off for this post'; end if;
      if tgt.reply_policy = 'followers' and not exists (select 1 from public.follows f where f.follower_id = tgt.author_id and f.followee_id = me) then
        raise exception 'Only people the author follows can reply'; end if;
      if tgt.reply_policy = 'connections' and not public.is_connected(me, tgt.author_id) then raise exception 'Only the author''s connections can reply'; end if;
      if tgt.reply_policy = 'mentioned' and not (me = any (tgt.mentions)) then raise exception 'Only mentioned people can reply'; end if;
    end if;
    v_policy := 'everyone';
  elsif v_kind in ('quote', 'repost') then
    select * into tgt from public.posts where id = coalesce(v_quote, v_repost);
    if not found or not public.post_visible(tgt, me) then raise exception 'That post is not available'; end if;
    if tgt.audience <> 'public' and not tgt.is_official then raise exception 'This post cannot be shared'; end if;
    if public.is_blocked_between(tgt.author_id, me) then raise exception 'You cannot share this post'; end if;
    if v_kind = 'repost' then
      v_text := '';
      if exists (select 1 from public.posts r where r.author_id = me and r.repost_of = tgt.id and r.deleted_at is null) then
        raise exception 'You already reposted this';
      end if;
    end if;
  end if;

  -- Words
  for w in select * from public.banned_words loop
    if lower(v_text) like '%' || w.word || '%' then
      if w.action = 'block' then raise exception 'This post breaks our rules'; end if;
      v_status := 'pending';
    end if;
  end loop;
  if v_inst is not null and has_settings and settings.require_approval and not v_official then v_status := 'pending'; end if;

  -- Hashtags and mentions
  v_tags := coalesce(array(select distinct lower(r.m[1]) from regexp_matches(v_text, '#([A-Za-z0-9_]{2,30})', 'g') as r(m) limit 10), '{}');
  v_mentions := coalesce(array(select s.user_id from public.social_profiles s
    where s.handle in (select lower(r.m[1]) from regexp_matches(v_text, '@([A-Za-z0-9_]{3,24})', 'g') as r(m)) limit 10), '{}');

  insert into public.posts (id, author_id, kind, body, parent_id, root_id, quote_of, repost_of, audience, reply_policy, space, institution_id,
                            is_official, official_institution_id, status, mentions, hashtags)
  values (new_id, me, v_kind, v_text, v_parent, case when v_kind = 'reply' then coalesce(tgt.root_id, tgt.id) end,
          case when v_kind = 'quote' then v_quote end, case when v_kind = 'repost' then v_repost end,
          v_audience, v_policy, v_space, v_inst, v_official, v_official_inst, v_status, v_mentions, v_tags);

  for m in select value from jsonb_array_elements(v_media) loop
    if (m ->> 'path') not like me::text || '/%' then raise exception 'Bad media path'; end if;
    insert into public.post_media (post_id, kind, path, width, height, duration_ms, position)
    values (new_id, coalesce(m ->> 'kind', 'image'), m ->> 'path', nullif(m ->> 'width', '')::int, nullif(m ->> 'height', '')::int, nullif(m ->> 'duration_ms', '')::int, pos);
    pos := pos + 1;
  end loop;

  select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = me;
  if v_status = 'live' then
    if v_kind = 'reply' and tgt.author_id <> me then
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
      values (tgt.author_id, who || ' replied to your post', left(v_text, 100), '/post/' || new_id, 'mentions', me, 'post_reply_' || tgt.id);
    elsif v_kind in ('quote', 'repost') and tgt.author_id <> me then
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
      values (tgt.author_id, who || case when v_kind = 'repost' then ' reposted your post' else ' quoted your post' end, left(v_text, 100), '/post/' || new_id, 'mentions', me, 'post_share_' || tgt.id);
    end if;
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
    select u, who || ' mentioned you', left(v_text, 100), '/post/' || new_id, 'mentions', me, 'mention_' || new_id
      from unnest(v_mentions) u where u <> me and not public.is_blocked_between(u, me);
  end if;
  return public._post_json(new_id, me);
end;
$$;

create or replace function public.post_edit(p_post uuid, p_body text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  p public.posts;
begin
  select * into p from public.posts where id = p_post and author_id = auth.uid() and deleted_at is null;
  if not found then raise exception 'Not allowed'; end if;
  if p.created_at < now() - interval '30 minutes' then raise exception 'Posts can be edited for 30 minutes'; end if;
  if char_length(trim(p_body)) not between 1 and 500 then raise exception 'Posts are up to 500 characters'; end if;
  if exists (select 1 from public.banned_words w where w.action = 'block' and lower(p_body) like '%' || w.word || '%') then raise exception 'This post breaks our rules'; end if;
  update public.posts set body = trim(p_body), edited_at = now(),
    hashtags = coalesce(array(select distinct lower(r.m[1]) from regexp_matches(p_body, '#([A-Za-z0-9_]{2,30})', 'g') as r(m) limit 10), '{}')
   where id = p_post;
  return public._post_json(p_post, auth.uid());
end;
$$;

create or replace function public.post_delete(p_post uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  p public.posts;
begin
  select * into p from public.posts where id = p_post;
  if not found then return; end if;
  if p.author_id <> auth.uid() and not public.can_manage_school_social(p.institution_id) then raise exception 'Not allowed'; end if;
  update public.posts set deleted_at = now() where id = p_post;
end;
$$;

create or replace function public.post_toggle_like(p_post uuid)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  p public.posts;
begin
  select * into p from public.posts where id = p_post;
  if not found or not public.post_visible(p, me) then raise exception 'That post is not available'; end if;
  if exists (select 1 from public.post_likes where post_id = p_post and user_id = me) then
    delete from public.post_likes where post_id = p_post and user_id = me;
    return false;
  end if;
  insert into public.post_likes (post_id, user_id) values (p_post, me);
  return true;
end;
$$;

create or replace function public.post_toggle_bookmark(p_post uuid)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  p public.posts;
begin
  select * into p from public.posts where id = p_post;
  if not found or not public.post_visible(p, me) then raise exception 'That post is not available'; end if;
  if exists (select 1 from public.post_bookmarks where post_id = p_post and user_id = me) then
    delete from public.post_bookmarks where post_id = p_post and user_id = me;
    return false;
  end if;
  insert into public.post_bookmarks (post_id, user_id) values (p_post, me);
  return true;
end;
$$;

create or replace function public.post_unrepost(p_post uuid)
returns void
language sql security definer
set search_path = public
as $$
  update public.posts set deleted_at = now() where repost_of = p_post and author_id = auth.uid() and deleted_at is null;
$$;

create or replace function public.record_post_views(p_posts uuid[])
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then return; end if;
  foreach v_id in array coalesce(p_posts, '{}') loop
    insert into public.post_views (post_id, user_id) values (v_id, auth.uid()) on conflict do nothing;
    if found then update public.posts set view_count = view_count + 1 where posts.id = v_id; end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Feeds
-- ---------------------------------------------------------------------------
create or replace function public.feed_posts(
  p_feed text default 'for_you',
  p_tag text default null,
  p_user uuid default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns setof jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  my_inst uuid := public.user_institution(auth.uid());
  v_lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_off integer := greatest(coalesce(p_offset, 0), 0);
begin
  if me is null then raise exception 'Sign in first'; end if;
  return query
  with base as (
    select p.*
      from public.posts p
     where p.deleted_at is null and p.status = 'live' and p.kind <> 'reply' or (p_feed = 'user' and p.kind = 'reply' and p.author_id = p_user and p.deleted_at is null and p.status = 'live')
  ), cand as (
    select b.id,
           case when p_feed = 'for_you' then
             ((b.like_count * 2 + b.reply_count * 3 + b.repost_count * 3 + b.quote_count * 3 + 1)::float
              / power(extract(epoch from (now() - b.created_at)) / 3600.0 + 2, 1.4))
             * case when exists (select 1 from public.follows f where f.follower_id = me and f.followee_id = b.author_id) then 2.0 else 1.0 end
             * case when b.institution_id is not null and b.institution_id = my_inst then 1.3 else 1.0 end
             * case when b.is_official then 1.5 else 1.0 end
           else 0 end as score,
           b.created_at
      from base b
     where public.post_visible(b, me)
       and not exists (select 1 from public.user_mutes mu where mu.muter_id = me and mu.muted_id = b.author_id and b.author_id <> me)
       and case p_feed
         when 'for_you' then b.created_at > now() - interval '14 days' and b.kind in ('post', 'quote', 'repost')
         when 'following' then (b.author_id = me or exists (select 1 from public.follows f where f.follower_id = me and f.followee_id = b.author_id)) and b.kind in ('post', 'quote', 'repost')
         when 'official' then b.is_official
         when 'hashtag' then lower(p_tag) = any (b.hashtags) and b.kind in ('post', 'quote')
         when 'user' then b.author_id = p_user
         when 'bookmarks' then exists (select 1 from public.post_bookmarks k where k.post_id = b.id and k.user_id = me)
         else false end
  )
  select public._post_json(c.id, me) from cand c
   order by case when p_feed = 'for_you' then c.score end desc nulls last, c.created_at desc
   limit v_lim offset v_off;
end;
$$;

create or replace function public.post_thread(p_post uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  p public.posts;
begin
  select * into p from public.posts where id = p_post;
  if not found or not public.post_visible(p, me) then raise exception 'That post is not available'; end if;
  return jsonb_build_object(
    'post', public._post_json(p.id, me),
    'ancestors', coalesce((
      select jsonb_agg(public._post_json(a.id, me) order by a.created_at)
        from public.posts a
       where p.root_id is not null and (a.id = p.root_id or (a.root_id = p.root_id and a.created_at < p.created_at and a.id = p.parent_id))
         and public.post_visible(a, me)), '[]'::jsonb),
    'replies', coalesce((
      select jsonb_agg(public._post_json(r.id, me) order by r.like_count desc, r.created_at)
        from (select * from public.posts x where x.parent_id = p.id and x.deleted_at is null and x.status = 'live' order by x.like_count desc, x.created_at limit 100) r
       where public.post_visible(r, me)
         and not exists (select 1 from public.user_mutes mu where mu.muter_id = me and mu.muted_id = r.author_id)), '[]'::jsonb)
  );
end;
$$;

create or replace function public.trending_hashtags(p_limit integer default 10)
returns table (tag text, uses bigint)
language sql stable security definer
set search_path = public
as $$
  select t, count(*) as uses
    from public.posts p, unnest(p.hashtags) t
   where p.created_at > now() - interval '48 hours' and p.deleted_at is null and p.status = 'live' and p.audience = 'public'
     and p.space = public.user_space(auth.uid())
   group by t
   order by uses desc, t
   limit least(coalesce(p_limit, 10), 30);
$$;

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
create or replace function public.can_message(p_to uuid)
returns text
language plpgsql stable security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  pr public.privacy_settings;
begin
  if me is null or p_to = me then return 'blocked'; end if;
  if public.is_blocked_between(me, p_to) then return 'blocked'; end if;
  -- Exam-prep students and enrolled students (and tutors) are kept apart.
  if public.user_space(me) <> public.user_space(p_to) then return 'blocked'; end if;
  select * into pr from public.privacy_settings where user_id = p_to;
  if not found or pr.who_can_message = 'everyone' then return 'ok'; end if;
  if pr.who_can_message = 'nobody' then return 'blocked'; end if;
  if public.is_connected(me, p_to) or exists (select 1 from public.message_requests r where r.sender_id = p_to and r.recipient_id = me) then return 'ok'; end if;
  return 'request';
end;
$$;

create or replace function public.start_direct_chat(p_peer uuid)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  verdict text := public.can_message(p_peer);
  cid uuid;
begin
  if verdict = 'blocked' then raise exception 'You cannot message this person'; end if;
  if verdict = 'request' then raise exception 'This person only accepts messages from connections. Send a message request instead.'; end if;
  select c.id into cid
    from public.conversations c
    join public.conversation_participants a on a.conversation_id = c.id and a.user_id = me
    join public.conversation_participants b on b.conversation_id = c.id and b.user_id = p_peer
   where c.kind = 'direct' limit 1;
  if cid is not null then return cid; end if;
  insert into public.conversations (kind, created_by) values ('direct', me) returning id into cid;
  insert into public.conversation_participants (conversation_id, user_id, role, last_read_at) values (cid, me, 'member', now()), (cid, p_peer, 'member', null);
  return cid;
end;
$$;

create or replace function public.send_message_request(p_peer uuid, p_body text)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  verdict text := public.can_message(p_peer);
  rid uuid;
  who text;
begin
  if verdict = 'blocked' then raise exception 'You cannot message this person'; end if;
  if verdict = 'ok' then raise exception 'You can message this person directly'; end if;
  if char_length(trim(coalesce(p_body, ''))) < 1 then raise exception 'Write a short message'; end if;
  insert into public.message_requests (sender_id, recipient_id, body) values (me, p_peer, left(trim(p_body), 500))
  on conflict do nothing returning id into rid;
  if rid is null then raise exception 'You already sent a request'; end if;
  select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = me;
  insert into public.notifications (user_id, title, body, link, category, actor_id)
  values (p_peer, who || ' sent you a message request', left(trim(p_body), 100), '/inbox/requests', 'mentions', me);
  return rid;
end;
$$;

create or replace function public.respond_message_request(p_request uuid, p_accept boolean)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  r public.message_requests;
  cid uuid;
begin
  select * into r from public.message_requests where id = p_request and recipient_id = auth.uid() and status = 'pending' for update;
  if not found then raise exception 'Request not found'; end if;
  if not p_accept then
    update public.message_requests set status = 'declined', responded_at = now() where id = p_request;
    return null;
  end if;
  insert into public.conversations (kind, created_by) values ('direct', r.sender_id) returning id into cid;
  insert into public.conversation_participants (conversation_id, user_id, role, last_read_at) values (cid, r.sender_id, 'member', now()), (cid, r.recipient_id, 'member', null);
  insert into public.messages (conversation_id, sender_id, body, message_type) values (cid, r.sender_id, r.body, 'text');
  update public.message_requests set status = 'accepted', conversation_id = cid, responded_at = now() where id = p_request;
  return cid;
end;
$$;

create or replace function public.my_message_requests()
returns table (id uuid, sender_id uuid, name text, avatar_url text, body text, created_at timestamptz)
language sql stable security definer
set search_path = public
as $$
  select r.id, r.sender_id, a ->> 'name', a ->> 'avatar_url', r.body, r.created_at
    from public.message_requests r
    cross join lateral (select public._author_json(r.sender_id, auth.uid()) as a) j
   where r.recipient_id = auth.uid() and r.status = 'pending'
   order by r.created_at desc;
$$;

create or replace function public.social_profile(p_user uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  soc public.social_profiles;
  pr public.privacy_settings;
  pp public.profiles;
  sp public.student_profiles;
  same_space boolean := public.user_space(p_user) = public.user_space(me);
  conn text;
  show_more boolean;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if public.is_blocked_between(me, p_user) then raise exception 'Profile not available'; end if;
  if not same_space and not public.is_staff() then raise exception 'Profile not available'; end if;
  perform public.ensure_social_profile(p_user);
  select * into soc from public.social_profiles where user_id = p_user;
  select * into pr from public.privacy_settings where user_id = p_user;
  select * into pp from public.profiles where id = p_user;
  select * into sp from public.student_profiles where user_id = p_user;
  select status into conn from public.connections c where c.user_a = least(me, p_user) and c.user_b = greatest(me, p_user);
  show_more := p_user = me or (sp.kind is distinct from 'exam_prep'
    and (pr.profile_visibility = 'public' or (pr.profile_visibility = 'school' and public.user_institution(p_user) = public.user_institution(me)) or public.is_connected(me, p_user)));
  return jsonb_build_object(
    'id', p_user, 'handle', soc.handle,
    'name', public._author_json(p_user, me) ->> 'name',
    'avatar_url', pp.avatar_url,
    'label', public._author_json(p_user, me) ->> 'label',
    'headline', case when show_more then soc.headline else '' end,
    'bio', case when show_more then soc.bio else '' end,
    'interests', case when show_more then to_jsonb(soc.interests) else '[]'::jsonb end,
    'school', case when show_more and pr.show_school then (select i.name from public.institutions i where i.id = public.user_institution(p_user)) end,
    'department', case when show_more and pr.show_school then (select department from public.campus_memberships where user_id = p_user and is_primary limit 1) end,
    'followers_count', soc.followers_count, 'following_count', soc.following_count, 'posts_count', soc.posts_count,
    'following', exists (select 1 from public.follows f where f.follower_id = me and f.followee_id = p_user),
    'follows_me', exists (select 1 from public.follows f where f.follower_id = p_user and f.followee_id = me),
    'connection', conn,
    'connection_requested_by_me', exists (select 1 from public.connections c where c.user_a = least(me, p_user) and c.user_b = greatest(me, p_user) and c.requested_by = me),
    'can_message', public.can_message(p_user),
    'muted', exists (select 1 from public.user_mutes m where m.muter_id = me and m.muted_id = p_user),
    'is_me', p_user = me
  );
end;
$$;

create or replace function public.my_social_profile()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.ensure_social_profile(auth.uid());
  return public.social_profile(auth.uid()) || jsonb_build_object('privacy', (select to_jsonb(s) - 'user_id' from public.privacy_settings s where s.user_id = auth.uid()));
end;
$$;

create or replace function public.update_social_profile(p jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  h text := lower(nullif(trim(p ->> 'handle'), ''));
begin
  perform public.ensure_social_profile(me);
  if h is not null and h !~ '^[a-z0-9_]{3,24}$' then raise exception 'Handles use 3 to 24 letters, numbers or underscores'; end if;
  begin
    update public.social_profiles set
      handle = coalesce(h, handle),
      headline = coalesce(left(p ->> 'headline', 80), headline),
      bio = coalesce(left(p ->> 'bio', 280), bio),
      interests = case when p ? 'interests' then coalesce(array(select left(trim(x), 30) from jsonb_array_elements_text(p -> 'interests') x limit 12), '{}') else interests end,
      banner_url = case when p ? 'banner_url' then nullif(p ->> 'banner_url', '') else banner_url end,
      updated_at = now()
    where user_id = me;
  exception when unique_violation then
    raise exception 'That handle is taken';
  end;
  update public.privacy_settings set
    who_can_message = coalesce(p #>> '{privacy,who_can_message}', who_can_message),
    profile_visibility = coalesce(p #>> '{privacy,profile_visibility}', profile_visibility),
    show_school = coalesce((p #>> '{privacy,show_school}')::boolean, show_school),
    searchable = coalesce((p #>> '{privacy,searchable}')::boolean, searchable),
    read_receipts = coalesce((p #>> '{privacy,read_receipts}')::boolean, read_receipts),
    show_online = coalesce((p #>> '{privacy,show_online}')::boolean, show_online),
    updated_at = now()
  where user_id = me;
end;
$$;

create or replace function public.search_people(
  p_query text default null,
  p_institution uuid default null,
  p_department text default null,
  p_level text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns setof jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  q text := nullif(trim(coalesce(p_query, '')), '');
  my_space text := public.user_space(auth.uid());
begin
  if me is null then raise exception 'Sign in first'; end if;
  return query
  select public.social_profile(u.id)
    from (
      select pr.id,
             case when q is not null and lower(coalesce(nullif(trim(pr.preferred_name), ''), pr.full_name, '')) like lower(q) || '%' then 0 else 1 end as rank
        from public.profiles pr
        left join public.privacy_settings ps on ps.user_id = pr.id
        left join public.social_profiles soc on soc.user_id = pr.id
        left join public.campus_memberships cm on cm.user_id = pr.id and cm.is_primary
       where pr.id <> me
         and coalesce(ps.searchable, true)
         and public.user_space(pr.id) = my_space
         and not public.is_blocked_between(me, pr.id)
         and (q is null or pr.full_name ilike '%' || q || '%' or pr.preferred_name ilike '%' || q || '%' or soc.handle ilike '%' || lower(q) || '%')
         and (p_institution is null or cm.institution_id = p_institution)
         and (p_department is null or cm.department ilike '%' || p_department || '%')
         and (p_level is null or public.level_digits(cm.year_of_study) = public.level_digits(p_level))
         and (my_space = 'prep' or exists (select 1 from public.student_profiles s where s.user_id = pr.id) or exists (select 1 from public.business_profiles b where b.owner_user_id = pr.id and b.business_type::text = 'tutor'))
       order by 2, pr.full_name
       limit least(coalesce(p_limit, 20), 50) offset greatest(coalesce(p_offset, 0), 0)
    ) u;
end;
$$;

create or replace function public.suggest_people(p_limit integer default 12)
returns setof jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  my_space text := public.user_space(auth.uid());
  mine public.campus_memberships;
begin
  select * into mine from public.campus_memberships where user_id = me and is_primary limit 1;
  return query
  select public.social_profile(u.id)
    from (
      select pr.id,
             (case when cm.department_id is not null and cm.department_id = mine.department_id then 3 else 0 end
            + case when cm.campus_id is not null and cm.campus_id = mine.campus_id then 2 else 0 end
            + case when public.level_digits(cm.year_of_study) = public.level_digits(mine.year_of_study) then 1 else 0 end
            + least(coalesce(soc.followers_count, 0), 50) / 25.0) as score
        from public.profiles pr
        left join public.privacy_settings ps on ps.user_id = pr.id
        left join public.social_profiles soc on soc.user_id = pr.id
        left join public.campus_memberships cm on cm.user_id = pr.id and cm.is_primary
       where pr.id <> me and coalesce(ps.searchable, true) and public.user_space(pr.id) = my_space
         and not exists (select 1 from public.follows f where f.follower_id = me and f.followee_id = pr.id)
         and not public.is_blocked_between(me, pr.id)
         and exists (select 1 from public.student_profiles s where s.user_id = pr.id)
       order by score desc, random()
       limit least(coalesce(p_limit, 12), 30)
    ) u;
end;
$$;

create or replace function public.follow_user(p_user uuid, p_on boolean default true)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or p_user = me then return; end if;
  perform public.ensure_social_profile(me);
  perform public.ensure_social_profile(p_user);
  if p_on then
    if public.is_blocked_between(me, p_user) or public.user_space(me) <> public.user_space(p_user) then raise exception 'You cannot follow this person'; end if;
    insert into public.follows (follower_id, followee_id) values (me, p_user) on conflict do nothing;
  else
    delete from public.follows where follower_id = me and followee_id = p_user;
  end if;
end;
$$;

create or replace function public.connect_user(p_user uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  who text;
  c public.connections;
begin
  if me is null or p_user = me then return; end if;
  if public.is_blocked_between(me, p_user) or public.user_space(me) <> public.user_space(p_user) then raise exception 'You cannot connect with this person'; end if;
  select * into c from public.connections where user_a = least(me, p_user) and user_b = greatest(me, p_user);
  if found and c.status = 'pending' and c.requested_by <> me then
    update public.connections set status = 'accepted', responded_at = now() where user_a = c.user_a and user_b = c.user_b;
    return;
  end if;
  if found and c.status = 'accepted' then return; end if;
  insert into public.connections (user_a, user_b, requested_by) values (least(me, p_user), greatest(me, p_user), me)
  on conflict (user_a, user_b) do update set status = 'pending', requested_by = me, responded_at = null;
  select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = me;
  insert into public.notifications (user_id, title, body, link, category, actor_id)
  values (p_user, who || ' wants to connect', '', '/people/' || me, 'mentions', me);
end;
$$;

create or replace function public.respond_connection(p_user uuid, p_accept boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  update public.connections set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where user_a = least(me, p_user) and user_b = greatest(me, p_user) and status = 'pending' and requested_by = p_user;
end;
$$;

create or replace function public.remove_connection(p_user uuid)
returns void
language sql security definer
set search_path = public
as $$
  delete from public.connections where user_a = least(auth.uid(), p_user) and user_b = greatest(auth.uid(), p_user);
$$;

create or replace function public.my_connection_requests()
returns setof jsonb
language sql stable security definer
set search_path = public
as $$
  select public._author_json(c.requested_by, auth.uid()) || jsonb_build_object('requested_at', c.created_at)
    from public.connections c
   where c.status = 'pending' and c.requested_by <> auth.uid() and auth.uid() in (c.user_a, c.user_b)
   order by c.created_at desc;
$$;

create or replace function public.block_user(p_user uuid, p_on boolean default true)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or p_user = auth.uid() then return; end if;
  if p_on then
    insert into public.user_blocks (blocker_id, blocked_id) values (auth.uid(), p_user) on conflict do nothing;
    delete from public.follows where (follower_id = auth.uid() and followee_id = p_user) or (follower_id = p_user and followee_id = auth.uid());
    delete from public.connections where user_a = least(auth.uid(), p_user) and user_b = greatest(auth.uid(), p_user);
  else
    delete from public.user_blocks where blocker_id = auth.uid() and blocked_id = p_user;
  end if;
end;
$$;

create or replace function public.mute_user(p_user uuid, p_on boolean default true)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if p_on then insert into public.user_mutes (muter_id, muted_id) values (auth.uid(), p_user) on conflict do nothing;
  else delete from public.user_mutes where muter_id = auth.uid() and muted_id = p_user; end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reports and moderation (school authorities and CampusOS staff)
-- ---------------------------------------------------------------------------
create or replace function public.report_post(p_post uuid, p_reason text, p_details text default '')
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  p public.posts;
  n integer;
begin
  select * into p from public.posts where id = p_post;
  if not found or not public.post_visible(p, auth.uid()) then raise exception 'That post is not available'; end if;
  insert into public.post_reports (post_id, reporter_id, reason, details, institution_id)
  values (p_post, auth.uid(), p_reason, left(coalesce(p_details, ''), 500), p.institution_id)
  on conflict (post_id, reporter_id) do nothing;
  select count(distinct reporter_id) into n from public.post_reports where post_id = p_post and status = 'open';
  if n >= public.setting_num('social_report_hide_after', 3) and p.status = 'live' and not p.is_official then
    update public.posts set status = 'pending' where id = p_post;
  end if;
end;
$$;

create or replace function public.moderation_queue(p_institution uuid default null, p_status text default 'open', p_limit integer default 30, p_offset integer default 0)
returns table (post_id uuid, post jsonb, institution_id uuid, reports bigint, reasons text[], pending boolean, last_reported_at timestamptz, author_id uuid)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.can_manage_school_social(p_institution) then raise exception 'Not allowed'; end if;
  return query
  select p.id, public._post_json(p.id, auth.uid()), p.institution_id,
         count(r.id) filter (where r.status = p_status), coalesce(array_agg(distinct r.reason) filter (where r.status = p_status), '{}'),
         (p.status = 'pending'), max(r.created_at), p.author_id
    from public.posts p
    left join public.post_reports r on r.post_id = p.id
   where p.deleted_at is null
     and (p_institution is null or p.institution_id = p_institution)
     and (public.is_staff() or p.institution_id = p_institution)
     and ((p_status = 'open' and (p.status = 'pending' or exists (select 1 from public.post_reports x where x.post_id = p.id and x.status = 'open')))
       or (p_status <> 'open' and exists (select 1 from public.post_reports x where x.post_id = p.id and x.status = p_status)))
   group by p.id
   order by max(r.created_at) desc nulls last, p.created_at desc
   limit least(coalesce(p_limit, 30), 100) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

create or replace function public.moderate_post(p_post uuid, p_action text, p_reason text default '')
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  p public.posts;
begin
  select * into p from public.posts where id = p_post;
  if not found then raise exception 'Post not found'; end if;
  if not public.can_manage_school_social(p.institution_id) then raise exception 'Not allowed'; end if;
  if p_action not in ('remove', 'restore', 'approve', 'dismiss') then raise exception 'Invalid action'; end if;
  if p_action = 'remove' then
    update public.posts set status = 'removed' where id = p_post;
    update public.post_reports set status = 'actioned', reviewed_by = auth.uid(), reviewed_at = now() where post_id = p_post and status = 'open';
    insert into public.notifications (user_id, title, body, link, category) values (p.author_id, 'A post was removed', coalesce(nullif(trim(p_reason), ''), 'It broke the community rules.'), '/notifications', 'mentions');
  elsif p_action in ('restore', 'approve', 'dismiss') then
    update public.posts set status = 'live' where id = p_post and status <> 'live';
    update public.post_reports set status = 'dismissed', reviewed_by = auth.uid(), reviewed_at = now() where post_id = p_post and status = 'open';
  end if;
  insert into public.moderation_actions (actor_id, institution_id, target_type, target_id, action, reason)
  values (auth.uid(), p.institution_id, 'post', p_post, p_action, coalesce(p_reason, ''));
end;
$$;

create or replace function public.restrict_user_posting(p_user uuid, p_days integer, p_reason text default '')
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  inst uuid := public.user_institution(p_user);
begin
  if not public.can_manage_school_social(inst) then raise exception 'Not allowed'; end if;
  if coalesce(p_days, 0) <= 0 then
    delete from public.user_restrictions where user_id = p_user and kind = 'no_post';
  else
    insert into public.user_restrictions (user_id, kind, reason, until, imposed_by, institution_id)
    values (p_user, 'no_post', coalesce(p_reason, ''), now() + make_interval(days => p_days), auth.uid(), inst);
    insert into public.notifications (user_id, title, body, link, category)
    values (p_user, 'Posting paused', 'You cannot post for ' || p_days || ' day(s). ' || coalesce(nullif(trim(p_reason), ''), ''), '/notifications', 'mentions');
  end if;
  insert into public.moderation_actions (actor_id, institution_id, target_type, target_id, action, reason)
  values (auth.uid(), inst, 'user', p_user, case when coalesce(p_days, 0) <= 0 then 'unrestrict' else 'restrict' end, coalesce(p_reason, ''));
end;
$$;

create or replace function public.set_school_social(p_institution uuid, p_posting boolean, p_require_approval boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.can_manage_school_social(p_institution) then raise exception 'Not allowed'; end if;
  insert into public.school_social_settings (institution_id, posting_enabled, require_approval) values (p_institution, p_posting, p_require_approval)
  on conflict (institution_id) do update set posting_enabled = excluded.posting_enabled, require_approval = excluded.require_approval, updated_at = now();
end;
$$;

create or replace function public.moderation_log(p_institution uuid default null, p_limit integer default 50)
returns table (id uuid, actor_name text, target_type text, target_id uuid, action text, reason text, created_at timestamptz)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.can_manage_school_social(p_institution) then raise exception 'Not allowed'; end if;
  return query
  select a.id, coalesce(nullif(trim(p.preferred_name), ''), p.full_name, 'Staff'), a.target_type, a.target_id, a.action, a.reason, a.created_at
    from public.moderation_actions a left join public.profiles p on p.id = a.actor_id
   where (p_institution is null or a.institution_id = p_institution)
   order by a.created_at desc limit least(coalesce(p_limit, 50), 200);
end;
$$;

-- ---------------------------------------------------------------------------
-- Public cards for the website (no sign-in)
-- ---------------------------------------------------------------------------
create or replace function public.public_post(p_id uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id, 'body', p.body, 'created_at', p.created_at, 'like_count', p.like_count, 'reply_count', p.reply_count,
    'author', jsonb_build_object('name', coalesce(nullif(trim(a.preferred_name), ''), nullif(trim(a.full_name), ''), 'Student'), 'handle', s.handle, 'avatar_url', a.avatar_url),
    'media', coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'path', m.path) order by m.position) from public.post_media m where m.post_id = p.id), '[]'::jsonb))
    from public.posts p join public.profiles a on a.id = p.author_id left join public.social_profiles s on s.user_id = p.author_id
   where p.id = p_id and p.audience = 'public' and p.space = 'main' and p.status = 'live' and p.deleted_at is null and p.kind in ('post', 'quote');
$$;

create or replace function public.public_profile(p_handle text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object('handle', s.handle, 'name', coalesce(nullif(trim(a.preferred_name), ''), nullif(trim(a.full_name), ''), 'Student'),
    'avatar_url', a.avatar_url, 'headline', s.headline, 'bio', s.bio, 'followers_count', s.followers_count, 'posts_count', s.posts_count)
    from public.social_profiles s
    join public.profiles a on a.id = s.user_id
    left join public.privacy_settings ps on ps.user_id = s.user_id
   where s.handle = lower(p_handle) and coalesce(ps.profile_visibility, 'public') = 'public' and coalesce(ps.searchable, true)
     and public.user_space(s.user_id) = 'main';
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'ensure_social_profile(uuid)', 'post_create(jsonb)', 'post_edit(uuid, text)', 'post_delete(uuid)', 'post_toggle_like(uuid)',
    'post_toggle_bookmark(uuid)', 'post_unrepost(uuid)', 'record_post_views(uuid[])', 'feed_posts(text, text, uuid, integer, integer)',
    'post_thread(uuid)', 'trending_hashtags(integer)', 'can_message(uuid)', 'start_direct_chat(uuid)', 'send_message_request(uuid, text)',
    'respond_message_request(uuid, boolean)', 'my_message_requests()', 'social_profile(uuid)', 'my_social_profile()', 'update_social_profile(jsonb)',
    'search_people(text, uuid, text, text, integer, integer)', 'suggest_people(integer)', 'follow_user(uuid, boolean)', 'connect_user(uuid)',
    'respond_connection(uuid, boolean)', 'remove_connection(uuid)', 'my_connection_requests()', 'block_user(uuid, boolean)', 'mute_user(uuid, boolean)',
    'report_post(uuid, text, text)', 'moderation_queue(uuid, text, integer, integer)', 'moderate_post(uuid, text, text)',
    'restrict_user_posting(uuid, integer, text)', 'set_school_social(uuid, boolean, boolean)', 'moderation_log(uuid, integer)',
    'can_manage_school_social(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
  revoke all on function public.public_post(uuid) from public;
  revoke all on function public.public_profile(text) from public;
  grant execute on function public.public_post(uuid) to anon, authenticated;
  grant execute on function public.public_profile(text) to anon, authenticated;
  foreach fn in array array[
    'user_institution(uuid)', 'user_space(uuid)', 'is_blocked_between(uuid, uuid)', 'is_connected(uuid, uuid)', '_author_json(uuid, uuid)',
    'has_role_for(uuid, text)', 'post_visible(public.posts, uuid)', '_post_json(uuid, uuid, integer)', '_post_recount(uuid)', 'posts_after_change()',
    'post_likes_after()', 'post_bookmarks_after()', 'follows_after()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end $$;

-- Read receipts switch: when someone turns it off, others do not see their blue ticks.
create or replace function public.peer_read_visible(p_user uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select read_receipts from public.privacy_settings where user_id = p_user), true);
$$;
revoke all on function public.peer_read_visible(uuid) from public, anon;
grant execute on function public.peer_read_visible(uuid) to authenticated;
