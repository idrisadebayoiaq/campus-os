-- Room-mate finder: hide posts whose gender preference excludes the viewer from detail and interest, too.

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
    if not have_int and not (p.status = 'open' and p.expires_at > now() and p.space = public.user_space(me)
                             and (not have_mine or public.roommate_gender_ok(mine, p))) then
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
  select * into mine from public.roommate_posts mp where mp.user_id = me and mp.status = 'open';
  have_mine := found;
  if have_mine and not public.roommate_gender_ok(mine, p) then raise exception 'Not available'; end if;
  if exists (select 1 from public.roommate_interests where post_id = p_id and from_user = me) then
    raise exception 'You already showed interest';
  end if;
  if (select count(*) from public.roommate_interests where from_user = me and status = 'pending') >= 20 then
    raise exception 'Too many open requests. Wait for replies first.';
  end if;

  insert into public.roommate_interests (post_id, from_user, message) values (p_id, me, v_msg) returning id into v_id;
  who := public.roommate_name(me);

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


revoke all on function public.roommate_post_detail(uuid) from public, anon;
revoke all on function public.roommate_express_interest(uuid, text) from public, anon;
grant execute on function public.roommate_post_detail(uuid) to authenticated;
grant execute on function public.roommate_express_interest(uuid, text) to authenticated;
