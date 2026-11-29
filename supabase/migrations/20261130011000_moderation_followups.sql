-- Follow-ups to 20261130010000_feed_community_fixes:
--  * official posts from school authorities skip the "verified students only" rule
--  * staff can pause a reported person's posting from the report queue; alias entity types (unit, listing) can be hidden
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
     and not public.is_staff() and not v_official then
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

create or replace function public.resolve_report(p_report uuid, p_status text, p_resolution text, p_action text default 'none')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.reports;
  v_note text := nullif(trim(coalesce(p_resolution, '')), '');
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  if p_status not in ('reviewing', 'resolved', 'dismissed') then raise exception 'Invalid status'; end if;
  if coalesce(p_action, 'none') not in ('none', 'hide_listing', 'pause_business', 'restrict_user') then raise exception 'Invalid action'; end if;
  select * into r from public.reports where id = p_report;
  if r.id is null then raise exception 'Report not found'; end if;

  if p_action = 'hide_listing' then
    if r.entity_type in ('property_unit', 'unit') then
      update public.property_units set is_published = false where id = r.entity_id;
    elsif r.entity_type in ('marketplace_listing', 'listing') then
      update public.marketplace_listings set status = 'removed' where id = r.entity_id;
    elsif r.entity_type = 'business' then
      update public.business_profiles set is_active = false where id = r.entity_id;
    else
      raise exception 'This report is not about a listing';
    end if;
  elsif p_action = 'pause_business' then
    if r.business_id is null then raise exception 'No business on this report'; end if;
    update public.business_profiles set is_active = false where id = r.business_id;
  elsif p_action = 'restrict_user' then
    if r.entity_type <> 'user' then raise exception 'This report is not about a person'; end if;
    insert into public.user_restrictions (user_id, kind, reason, until, imposed_by, institution_id)
    values (r.entity_id, 'no_post', coalesce(v_note, 'Reported by other users'), now() + interval '7 days', auth.uid(), public.user_institution(r.entity_id));
    perform public._push(r.entity_id, 'Posting paused', 'You cannot post for 7 days. ' || coalesce(v_note, ''), '/notifications', 'mentions');
    insert into public.moderation_actions (actor_id, institution_id, target_type, target_id, action, reason)
    values (auth.uid(), public.user_institution(r.entity_id), 'user', r.entity_id, 'restrict', coalesce(v_note, ''));
  end if;

  update public.reports
    set status = p_status, resolution = v_note, resolved_by = auth.uid(),
        resolved_at = case when p_status in ('resolved', 'dismissed') then now() else null end
    where id = p_report;

  if p_status in ('resolved', 'dismissed') then
    perform public.notify_user(r.reporter_id, 'Your report was reviewed', coalesce(v_note, 'Thanks for helping keep CampusOS safe.'), null);
    if r.business_id is not null then
      perform public.notify_business_team(r.business_id, 'A report about you was ' || p_status, coalesce(v_note, 'CampusOS reviewed it.'), '/reviews?tab=reports');
    end if;
  end if;
end;
$$;
