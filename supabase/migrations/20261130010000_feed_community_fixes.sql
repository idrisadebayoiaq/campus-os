-- Feed & community fixes:
--  * "My school" feed, reposts of hidden posts no longer show as blank cards, own pending posts on my profile
--  * full reply chain in threads + can_reply so the app can hide the reply box up front
--  * report reasons from the app are normalised to the allowed codes (most reports used to fail the check)
--  * moderation decisions notify the author and the reporters; removed posts are restorable from the queue
--  * posts_count stays right after deletes/removals
--  * social_context() and profile_id_by_handle() helpers for the app

-- Why a viewer cannot reply (null = they can).
create or replace function public._reply_block_reason(p public.posts, p_viewer uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p.author_id = p_viewer then null
    when public.is_blocked_between(p.author_id, p_viewer) then 'You cannot reply to this post'
    when p.reply_policy = 'nobody' then 'Replies are turned off'
    when p.reply_policy = 'followers'
         and not exists (select 1 from public.follows f where f.follower_id = p.author_id and f.followee_id = p_viewer)
      then 'Only people the author follows can reply'
    when p.reply_policy = 'connections' and not public.is_connected(p_viewer, p.author_id)
      then 'Only the author''s connections can reply'
    when p.reply_policy = 'mentioned' and not (p_viewer = any (p.mentions))
      then 'Only people mentioned can reply'
    else null
  end;
$$;

revoke execute on function public._reply_block_reason(public.posts, uuid) from public, anon, authenticated;

-- Feeds: for_you, following, school, official, hashtag, user, bookmarks.
create or replace function public.feed_posts(
  p_feed text default 'for_you',
  p_tag text default null,
  p_user uuid default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  my_inst uuid := public.user_institution(auth.uid());
  v_tag text := lower(ltrim(trim(coalesce(p_tag, '')), '#'));
  v_lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_off integer := greatest(coalesce(p_offset, 0), 0);
begin
  if me is null then raise exception 'Sign in first'; end if;
  if p_feed = 'school' and my_inst is null then return; end if;
  return query
  with base as (
    select p.*
      from public.posts p
     where p.deleted_at is null
       and (p.status = 'live' or (p_feed = 'user' and p_user = me and p.author_id = me and p.status = 'pending'))
       and (p.kind <> 'reply' or (p_feed = 'user' and p.author_id = p_user))
       and case p_feed
         when 'for_you' then p.created_at > now() - interval '60 days' and p.kind in ('post', 'quote', 'repost')
         when 'following' then p.kind in ('post', 'quote', 'repost')
           and (p.author_id = me or exists (select 1 from public.follows f where f.follower_id = me and f.followee_id = p.author_id))
         when 'school' then p.kind in ('post', 'quote')
           and ((p.institution_id = my_inst and not p.is_official) or (p.is_official and p.official_institution_id = my_inst))
         when 'official' then p.is_official and p.kind in ('post', 'quote')
         when 'hashtag' then v_tag <> '' and v_tag = any (p.hashtags) and p.kind in ('post', 'quote')
         when 'user' then p.author_id = p_user
         when 'bookmarks' then exists (select 1 from public.post_bookmarks k where k.post_id = p.id and k.user_id = me)
         else false
       end
  ), cand as (
    select b.id,
           case when p_feed = 'for_you' then
             ((b.like_count * 2 + b.reply_count * 3 + b.repost_count * 3 + b.quote_count * 3 + 1)::float
              / power(extract(epoch from (now() - b.created_at)) / 3600.0 + 2, 1.4))
             * case when exists (select 1 from public.follows f where f.follower_id = me and f.followee_id = b.author_id) then 2.0 else 1.0 end
             * case when b.institution_id is not null and b.institution_id = my_inst then 1.3 else 1.0 end
             * case when b.is_official then 1.5 else 1.0 end
           else 0 end as score,
           case when p_feed = 'bookmarks'
                then (select k.created_at from public.post_bookmarks k where k.post_id = b.id and k.user_id = me)
                else b.created_at end as sort_at
      from base b
     where public.post_visible(b, me)
       and not exists (select 1 from public.user_mutes mu where mu.muter_id = me and mu.muted_id = b.author_id and b.author_id <> me)
       and (b.kind <> 'repost' or exists (select 1 from public.posts x where x.id = b.repost_of and public.post_visible(x, me)))
  )
  select public._post_json(c.id, me)
    from cand c
   order by case when p_feed = 'for_you' then c.score end desc nulls last, c.sort_at desc, c.id
   limit v_lim offset v_off;
end;
$$;

create or replace function public.post_create(p jsonb)
returns jsonb
language plpgsql
security definer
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
  v_why text;
  tgt public.posts;
  new_id uuid := gen_random_uuid();
  recent integer;
  m jsonb;
  pos integer := 0;
  w record;
  settings public.school_social_settings;
  has_settings boolean := false;
  who text;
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
  if v_official and v_official_inst is null and not public.is_staff() then
    select s.institution_id into v_official_inst from public.school_authority_profiles s
     where s.user_id = me order by s.is_primary desc nulls last, s.created_at limit 1;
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
  if v_policy not in ('everyone', 'followers', 'connections', 'mentioned', 'nobody') then v_policy := 'everyone'; end if;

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
    if not found or not public.post_visible(tgt, me) or tgt.status <> 'live' then raise exception 'That post is not available'; end if;
    if tgt.kind = 'repost' then raise exception 'Reply to the original post'; end if;
    v_why := public._reply_block_reason(tgt, me);
    if v_why is not null then raise exception '%', v_why; end if;
    v_policy := 'everyone';
  elsif v_kind in ('quote', 'repost') then
    select * into tgt from public.posts where id = coalesce(v_quote, v_repost);
    if not found or not public.post_visible(tgt, me) or tgt.status <> 'live' then raise exception 'That post is not available'; end if;
    if tgt.kind = 'repost' then raise exception 'Share the original post'; end if;
    if tgt.audience <> 'public' and not tgt.is_official then raise exception 'This post cannot be shared'; end if;
    if public.is_blocked_between(tgt.author_id, me) then raise exception 'You cannot share this post'; end if;
    if v_kind = 'repost' then
      v_text := '';
      v_media := '[]'::jsonb;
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
  if v_inst is not null and has_settings and settings.require_approval and not v_official and v_kind <> 'repost' then v_status := 'pending'; end if;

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
    values (new_id, case when m ->> 'kind' = 'video' then 'video' else 'image' end, m ->> 'path',
            nullif(m ->> 'width', '')::int, nullif(m ->> 'height', '')::int, nullif(m ->> 'duration_ms', '')::int, pos);
    pos := pos + 1;
  end loop;

  select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = me;
  if v_status = 'live' then
    if v_kind = 'reply' and tgt.author_id <> me then
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
      values (tgt.author_id, who || ' replied to your post', left(v_text, 100), '/post/' || new_id, 'mentions', me, 'post_reply_' || tgt.id);
    elsif v_kind in ('quote', 'repost') and tgt.author_id <> me then
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
      values (tgt.author_id, who || case when v_kind = 'repost' then ' reposted your post' else ' quoted your post' end, left(v_text, 100),
              '/post/' || case when v_kind = 'repost' then tgt.id else new_id end, 'mentions', me, 'post_share_' || tgt.id);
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
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.posts;
  v_text text := trim(coalesce(p_body, ''));
  v_status text;
begin
  select * into p from public.posts where id = p_post and author_id = auth.uid() and deleted_at is null;
  if not found or p.kind = 'repost' then raise exception 'Not allowed'; end if;
  if p.status = 'removed' then raise exception 'This post was removed'; end if;
  if p.created_at < now() - interval '30 minutes' then raise exception 'Posts can be edited for 30 minutes'; end if;
  if char_length(v_text) > 500 then raise exception 'Posts are up to 500 characters'; end if;
  if v_text = '' and p.kind <> 'quote' and not exists (select 1 from public.post_media m where m.post_id = p_post) then
    raise exception 'Write something';
  end if;
  if exists (select 1 from public.banned_words w where w.action = 'block' and lower(v_text) like '%' || w.word || '%') then
    raise exception 'This post breaks our rules';
  end if;
  v_status := case when exists (select 1 from public.banned_words w where w.action <> 'block' and lower(v_text) like '%' || w.word || '%')
                   then 'pending' else p.status end;
  update public.posts set
    body = v_text,
    edited_at = now(),
    status = v_status,
    hashtags = coalesce(array(select distinct lower(r.m[1]) from regexp_matches(v_text, '#([A-Za-z0-9_]{2,30})', 'g') as r(m) limit 10), '{}'),
    mentions = coalesce(array(select s.user_id from public.social_profiles s
      where s.handle in (select lower(r.m[1]) from regexp_matches(v_text, '@([A-Za-z0-9_]{3,24})', 'g') as r(m)) limit 10), '{}')
   where id = p_post;
  return public._post_json(p_post, auth.uid());
end;
$$;

create or replace function public.posts_after_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target uuid;
begin
  foreach target in array array[new.parent_id, new.repost_of, new.quote_of] loop
    if target is not null then perform public._post_recount(target); end if;
  end loop;
  update public.social_profiles s
     set posts_count = (select count(*) from public.posts x
                         where x.author_id = new.author_id and x.kind in ('post', 'quote') and x.deleted_at is null and x.status = 'live')
   where s.user_id = new.author_id;
  return null;
end;
$$;

update public.social_profiles s
   set posts_count = (select count(*) from public.posts x
                       where x.author_id = s.user_id and x.kind in ('post', 'quote') and x.deleted_at is null and x.status = 'live');

create or replace function public.post_thread(p_post uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  p public.posts;
  v_why text;
begin
  select * into p from public.posts where id = p_post;
  if not found or not public.post_visible(p, me) then raise exception 'That post is not available'; end if;
  v_why := case
    when p.kind = 'repost' then 'Reply to the original post'
    when p.status <> 'live' then 'Replies open once this post is live'
    else public._reply_block_reason(p, me) end;
  return jsonb_build_object(
    'post', public._post_json(p.id, me),
    'ancestors', coalesce((
      with recursive chain(id, parent_id, depth) as (
        select x.id, x.parent_id, 1 from public.posts x where x.id = p.parent_id
        union all
        select y.id, y.parent_id, c.depth + 1 from public.posts y join chain c on y.id = c.parent_id where c.depth < 25
      )
      select jsonb_agg(public._post_json(a.id, me) order by c.depth desc)
        from chain c join public.posts a on a.id = c.id
       where public.post_visible(a, me)), '[]'::jsonb),
    'replies', coalesce((
      select jsonb_agg(public._post_json(r.id, me) order by (r.author_id = me) desc, r.like_count desc, r.created_at)
        from (select x.* from public.posts x
               where x.parent_id = p.id and x.deleted_at is null and (x.status = 'live' or x.author_id = me)
               order by x.like_count desc, x.created_at limit 100) r
       where public.post_visible(r, me)
         and not exists (select 1 from public.user_mutes mu where mu.muter_id = me and mu.muted_id = r.author_id)), '[]'::jsonb),
    'can_reply', v_why is null,
    'reply_note', v_why
  );
end;
$$;

create or replace function public.report_post(p_post uuid, p_reason text, p_details text default '')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.posts;
  n integer;
  v_raw text := lower(trim(coalesce(p_reason, '')));
  v_reason text;
  v_details text := left(trim(coalesce(p_details, '')), 500);
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into p from public.posts where id = p_post;
  if not found or not public.post_visible(p, auth.uid()) then raise exception 'That post is not available'; end if;
  if p.author_id = auth.uid() then raise exception 'You cannot report your own post'; end if;
  v_reason := case
    when v_raw in ('spam', 'abuse', 'harassment', 'adult', 'scam', 'misinformation', 'other') then v_raw
    when v_raw like '%bully%' or v_raw like '%harass%' then 'harassment'
    when v_raw like '%scam%' or v_raw like '%fake%' or v_raw like '%fraud%' then 'scam'
    when v_raw like '%inappropriate%' or v_raw like '%nud%' or v_raw like '%sexual%' or v_raw like '%adult%' then 'adult'
    when v_raw like '%hate%' or v_raw like '%abus%' or v_raw like '%violen%' then 'abuse'
    when v_raw like '%false%' or v_raw like '%misinfo%' then 'misinformation'
    when v_raw like '%spam%' then 'spam'
    else 'other' end;
  if v_reason = 'other' and v_raw not in ('', 'other') and v_details = '' then v_details := left(trim(p_reason), 500); end if;
  insert into public.post_reports (post_id, reporter_id, reason, details, institution_id)
  values (p_post, auth.uid(), v_reason, v_details, p.institution_id)
  on conflict (post_id, reporter_id) do nothing;
  select count(distinct reporter_id) into n from public.post_reports where post_id = p_post and status = 'open';
  if n >= public.setting_num('social_report_hide_after', 3) and p.status = 'live' and not p.is_official then
    update public.posts set status = 'pending' where id = p_post;
    perform public._push(p.author_id, 'A post is hidden for review', 'Several people reported it. A moderator will check it soon.', '/post/' || p_post, 'mentions');
  end if;
end;
$$;

create or replace function public.moderate_post(p_post uuid, p_action text, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.posts;
  r record;
begin
  select * into p from public.posts where id = p_post;
  if not found then raise exception 'Post not found'; end if;
  if not public.can_manage_school_social(coalesce(p.institution_id, p.official_institution_id)) then raise exception 'Not allowed'; end if;
  if p_action not in ('remove', 'restore', 'approve', 'dismiss') then raise exception 'Invalid action'; end if;
  if p_action = 'remove' then
    update public.posts set status = 'removed' where id = p_post;
    for r in select distinct reporter_id from public.post_reports where post_id = p_post and status = 'open' loop
      perform public._push(r.reporter_id, 'Thanks for your report', 'We removed the post you reported.', null, 'mentions');
    end loop;
    update public.post_reports set status = 'actioned', reviewed_by = auth.uid(), reviewed_at = now() where post_id = p_post and status = 'open';
    if p.status <> 'removed' then
      perform public._push(p.author_id, 'A post was removed', coalesce(nullif(trim(p_reason), ''), 'It broke the community rules.'), '/notifications', 'mentions');
    end if;
  else
    for r in select distinct reporter_id from public.post_reports where post_id = p_post and status = 'open' loop
      perform public._push(r.reporter_id, 'Your report was reviewed', 'The post you reported does not break our rules.', null, 'mentions');
    end loop;
    update public.posts set status = 'live' where id = p_post and status <> 'live';
    update public.post_reports set status = 'dismissed', reviewed_by = auth.uid(), reviewed_at = now() where post_id = p_post and status = 'open';
    if p.status <> 'live' then
      perform public._push(p.author_id,
        case when p.status = 'removed' then 'Your post was restored' else 'Your post is live' end,
        left(p.body, 100), '/post/' || p_post, 'mentions');
    end if;
  end if;
  insert into public.moderation_actions (actor_id, institution_id, target_type, target_id, action, reason)
  values (auth.uid(), coalesce(p.institution_id, p.official_institution_id), 'post', p_post, p_action, coalesce(p_reason, ''));
end;
$$;

drop function if exists public.moderation_queue(uuid, text, integer, integer);
create function public.moderation_queue(
  p_institution uuid default null,
  p_status text default 'open',
  p_limit integer default 30,
  p_offset integer default 0
)
returns table(post_id uuid, post jsonb, institution_id uuid, reports bigint, reasons text[], notes text[], pending boolean, removed boolean,
              last_reported_at timestamptz, author_id uuid)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_rs text := case when p_status in ('open', 'actioned', 'dismissed') then p_status else 'open' end;
begin
  if not public.can_manage_school_social(p_institution) then raise exception 'Not allowed'; end if;
  return query
  select p.id,
         public._post_json(p.id, auth.uid()) || jsonb_build_object('body', p.body),
         p.institution_id,
         count(r.id) filter (where r.status = v_rs),
         coalesce(array_agg(distinct r.reason) filter (where r.status = v_rs), '{}'),
         coalesce(array_agg(r.details) filter (where r.status = v_rs and coalesce(r.details, '') <> ''), '{}'),
         (p.status = 'pending'),
         (p.status = 'removed'),
         max(r.created_at),
         p.author_id
    from public.posts p
    left join public.post_reports r on r.post_id = p.id
   where p.deleted_at is null
     and (p_institution is null or p.institution_id = p_institution or p.official_institution_id = p_institution)
     and (public.is_staff() or p.institution_id = p_institution or p.official_institution_id = p_institution)
     and case v_rs
       when 'open' then p.status = 'pending' or exists (select 1 from public.post_reports x where x.post_id = p.id and x.status = 'open')
       when 'actioned' then p.status = 'removed'
       else p.status = 'live'
         and exists (select 1 from public.post_reports x where x.post_id = p.id and x.status = 'dismissed')
         and not exists (select 1 from public.post_reports x where x.post_id = p.id and x.status = 'open')
     end
   group by p.id
   order by max(r.created_at) desc nulls last, p.created_at desc
   limit least(coalesce(p_limit, 30), 100) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke execute on function public.moderation_queue(uuid, text, integer, integer) from public, anon;
grant execute on function public.moderation_queue(uuid, text, integer, integer) to authenticated;

create or replace function public.trending_hashtags(p_limit integer default 10)
returns table(tag text, uses bigint)
language sql
stable
security definer
set search_path = public
as $$
  select t, count(*) as uses
    from public.posts p, unnest(p.hashtags) t
   where p.created_at > now() - interval '7 days' and p.deleted_at is null and p.status = 'live' and p.audience = 'public'
     and p.space = public.user_space(auth.uid())
   group by t
   order by uses desc, t
   limit least(coalesce(p_limit, 10), 30);
$$;

create or replace function public.mute_user(p_user uuid, p_on boolean default true)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or p_user is null or p_user = auth.uid() then return; end if;
  if p_on then insert into public.user_mutes (muter_id, muted_id) values (auth.uid(), p_user) on conflict do nothing;
  else delete from public.user_mutes where muter_id = auth.uid() and muted_id = p_user; end if;
end;
$$;

-- What the app needs to draw the feed filters and composer.
create or replace function public.social_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  inst uuid := public.user_institution(auth.uid());
  auth_inst uuid;
  st public.school_social_settings;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select s.institution_id into auth_inst from public.school_authority_profiles s
   where s.user_id = me order by s.is_primary desc nulls last, s.created_at limit 1;
  select * into st from public.school_social_settings where institution_id = inst;
  return jsonb_build_object(
    'institution_id', inst,
    'school_name', (select coalesce(nullif(trim(i.short_name), ''), i.name) from public.institutions i where i.id = inst),
    'space', public.user_space(me),
    'can_post_official', public.is_staff() or auth_inst is not null,
    'official_institution_id', auth_inst,
    'posting_enabled', coalesce(st.posting_enabled, true),
    'require_approval', coalesce(st.require_approval, false),
    'restricted_until', (select max(r.until) from public.user_restrictions r where r.user_id = me and r.kind = 'no_post' and r.until > now())
  );
end;
$$;

revoke execute on function public.social_context() from public, anon;
grant execute on function public.social_context() to authenticated;

-- Opens a profile from an @handle (exact match, respects blocks and spaces).
create or replace function public.profile_id_by_handle(p_handle text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select s.user_id
    from public.social_profiles s
   where auth.uid() is not null
     and s.handle = lower(ltrim(trim(coalesce(p_handle, '')), '@'))
     and not public.is_blocked_between(auth.uid(), s.user_id)
     and (s.user_id = auth.uid() or public.user_space(s.user_id) = public.user_space(auth.uid()) or public.is_staff())
   limit 1;
$$;

revoke execute on function public.profile_id_by_handle(text) from public, anon;
grant execute on function public.profile_id_by_handle(text) to authenticated;
