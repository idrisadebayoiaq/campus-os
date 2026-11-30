-- Staff tools for the new student features: roommate post moderation, streak payout totals,
-- and safety/group counts on the admin dashboard. SOS stays counts-only (no locations or names).

-- Roommate posts for staff review, most-reported first.
create or replace function public.admin_roommate_posts(p_status text default 'open', p_limit int default 100)
returns table (
  id uuid,
  user_id uuid,
  poster text,
  campus text,
  space text,
  area text,
  budget text,
  gender text,
  note text,
  status text,
  interests int,
  open_reports int,
  created_at timestamptz,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  return query
  select p.id, p.user_id, public.roommate_name(p.user_id), c.name, p.space, p.area,
         public.roommate_budget_text(p.budget_min, p.budget_max), p.gender, p.note, p.status,
         (select count(*)::int from public.roommate_interests ri where ri.post_id = p.id),
         (select count(*)::int from public.reports r
           where r.entity_type = 'roommate_post' and r.entity_id = p.id and r.status in ('open', 'reviewing')),
         p.created_at, p.expires_at
    from public.roommate_posts p
    left join public.campuses c on c.id = p.campus_id
   where coalesce(p_status, '') = '' or p.status = p_status
   order by 12 desc, p.created_at desc
   limit least(greatest(coalesce(p_limit, 100), 1), 200);
end;
$$;

-- Close an abusive roommate post, resolve its open reports and tell the poster.
create or replace function public.admin_close_roommate_post(p_id uuid, p_reason text default null)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_note text := nullif(trim(coalesce(p_reason, '')), '');
  r record;
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  update public.roommate_posts set status = 'closed', updated_at = now()
   where id = p_id and status <> 'closed'
   returning user_id into v_owner;
  if v_owner is null then raise exception 'Post not found or already closed'; end if;

  for r in
    update public.reports
       set status = 'resolved', resolution = coalesce(v_note, 'Roommate post closed'),
           resolved_by = auth.uid(), resolved_at = now()
     where entity_type = 'roommate_post' and entity_id = p_id and status in ('open', 'reviewing')
     returning reporter_id
  loop
    perform public.notify_user(r.reporter_id, 'Your report was reviewed', coalesce(v_note, 'We closed that roommate post.'), null);
  end loop;

  perform public._push(v_owner, 'Roommate post closed',
    coalesce(v_note, 'Your roommate post was closed for breaking the community rules.'), '/roommates', 'mentions');
end;
$$;

-- Streak reward money the platform has paid out, plus what students still hold.
create or replace function public.admin_platform_payouts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  today date := public._lagos_today();
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  return (
    select jsonb_build_object(
      'paid_total', coalesce(sum(-l.amount), 0),
      'paid_today', coalesce(sum(-l.amount) filter (where (l.created_at at time zone 'Africa/Lagos')::date = today), 0),
      'paid_7d', coalesce(sum(-l.amount) filter (where l.created_at >= now() - interval '7 days'), 0),
      'paid_30d', coalesce(sum(-l.amount) filter (where l.created_at >= now() - interval '30 days'), 0),
      'claims_7d', count(*) filter (where l.created_at >= now() - interval '7 days'),
      'claimers_7d', count(distinct l.user_id) filter (where l.created_at >= now() - interval '7 days'),
      'held_by_students', (select coalesce(sum(streak_balance), 0) from public.streak_state),
      'moved_to_wallet', (select coalesce(sum(-amount), 0) from public.streak_ledger where kind = 'convert'),
      'by_day', coalesce((
        select jsonb_agg(jsonb_build_object('day', d.day, 'amount', d.amount) order by d.day desc)
          from (
            select (x.created_at at time zone 'Africa/Lagos')::date as day, sum(-x.amount) as amount
              from public.platform_ledger x
             where x.account = 'streak_rewards' and x.created_at >= now() - interval '7 days'
             group by 1
          ) d
      ), '[]'::jsonb)
    )
    from public.platform_ledger l
    where l.account = 'streak_rewards'
  );
end;
$$;

-- Dashboard totals, now with roommate, group and SOS counts.
create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.is_staff() or public.is_dashboard_session()) then
    raise exception 'not authorized';
  end if;
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'businesses', (select count(*) from public.business_profiles),
    'pending_business', (select count(*) from public.business_applications where status in ('submitted','under_review')),
    'pending_lecturers', (select count(*) from public.lecturer_applications where status in ('submitted','under_review','pending')),
    'pending_verifications', (select count(*) from public.student_verifications where status = 'pending'),
    'open_reports', (select count(*) from public.reports where status in ('open','pending','new')),
    'schools', (select count(*) from public.institutions),
    'published_properties', (select count(*) from public.properties where is_published),
    'active_listings', (select count(*) from public.marketplace_listings),
    'orders', (select count(*) from public.food_orders),
    'roommate_open', (select count(*) from public.roommate_posts where status = 'open' and expires_at > now()),
    'groups', (select count(*) from public.conversations where kind = 'group'),
    'public_groups', (select count(*) from public.conversations where kind = 'group' and visibility = 'public'),
    'pending_join_requests', (select count(*) from public.group_join_requests where status = 'pending'),
    'sos_active', (select count(*) from public.sos_alerts where status = 'active'),
    'sos_7d', (select count(*) from public.sos_alerts where created_at >= now() - interval '7 days'),
    'sos_false_alarms_30d', (select count(*) from public.sos_alerts where status = 'false_alarm' and created_at >= now() - interval '30 days'),
    'emergency_contact_users', (select count(distinct user_id) from public.emergency_contacts where removed_at is null)
  );
end;
$$;

-- Reports about roommate posts can be resolved by closing the post.
create or replace function public.resolve_report(p_report uuid, p_status text, p_resolution text, p_action text default 'none')
returns void
language plpgsql
volatile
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
    elsif r.entity_type = 'roommate_post' then
      update public.roommate_posts set status = 'closed', updated_at = now() where id = r.entity_id;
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

revoke all on function public.admin_roommate_posts(text, int) from public, anon;
revoke all on function public.admin_close_roommate_post(uuid, text) from public, anon;
revoke all on function public.admin_platform_payouts() from public, anon;
revoke all on function public.admin_dashboard_stats() from public, anon;
revoke all on function public.resolve_report(uuid, text, text, text) from public, anon;
grant execute on function public.admin_roommate_posts(text, int) to authenticated;
grant execute on function public.admin_close_roommate_post(uuid, text) to authenticated;
grant execute on function public.admin_platform_payouts() to authenticated;
grant execute on function public.admin_dashboard_stats() to authenticated;
grant execute on function public.resolve_report(uuid, text, text, text) to authenticated;
