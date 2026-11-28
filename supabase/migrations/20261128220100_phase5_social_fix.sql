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

