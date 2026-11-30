-- Rich profiles for businesses, lecturers, school authorities / student leaders, and people.
-- Adds optional safe profile fields and strict SECURITY DEFINER read/write RPCs.

-- ---------------------------------------------------------------------------
-- 1. Optional safe profile columns
-- ---------------------------------------------------------------------------

alter table public.business_profiles
  add column if not exists website_url text,
  add column if not exists social_links jsonb not null default '{}'::jsonb,
  add column if not exists pickup_available boolean not null default true,
  add column if not exists delivery_note text,
  add column if not exists years_operating text;

-- Backfill website_url / years_operating from approved business_applications.extra where missing
update public.business_profiles bp
   set website_url = coalesce(
         bp.website_url,
         nullif(trim(ba.extra ->> 'website_or_social'), '')
       ),
       years_operating = coalesce(
         bp.years_operating,
         nullif(trim(ba.extra ->> 'years_operating'), '')
       )
  from public.business_applications ba
 where bp.application_id = ba.id
   and (
     (bp.website_url is null and nullif(trim(ba.extra ->> 'website_or_social'), '') is not null)
     or (bp.years_operating is null and nullif(trim(ba.extra ->> 'years_operating'), '') is not null)
   );

alter table public.lecturer_profiles
  add column if not exists bio text,
  add column if not exists qualifications text,
  add column if not exists research_interests text[] not null default '{}'::text[],
  add column if not exists office_location text,
  add column if not exists website_url text,
  add column if not exists show_email_public boolean not null default false;

alter table public.school_authority_profiles
  add column if not exists bio text,
  add column if not exists responsibilities text,
  add column if not exists office_location text,
  add column if not exists office_hours text,
  add column if not exists scope text not null default 'school',
  add column if not exists scope_label text,
  add column if not exists contact_email text,
  add column if not exists show_email_public boolean not null default false,
  add column if not exists show_phone_public boolean not null default false;

alter table public.school_authority_profiles drop constraint if exists school_authority_profiles_scope_check;
alter table public.school_authority_profiles
  add constraint school_authority_profiles_scope_check check (scope in ('school', 'faculty', 'department'));

alter table public.student_offices
  add column if not exists bio text,
  add column if not exists responsibilities text;

alter table public.social_profiles
  add column if not exists links jsonb not null default '[]'::jsonb,
  add column if not exists hometown text;

-- ---------------------------------------------------------------------------
-- 2. Fix business_open_now to handle both short ('mon') and full ('monday') day keys & closed flag
-- ---------------------------------------------------------------------------

create or replace function public.business_open_now(p_business uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b_accepting boolean;
  b_hours jsonb;
  local_ts timestamp := now() at time zone 'Africa/Lagos';
  short_key text := lower(to_char(local_ts, 'dy'));
  full_key text := trim(lower(to_char(local_ts, 'day')));
  h jsonb;
  o time;
  c time;
begin
  select accepting_orders, hours into b_accepting, b_hours from public.business_profiles where id = p_business;
  if not found or not b_accepting then
    return false;
  end if;
  if b_hours is null or b_hours = '{}'::jsonb then
    return true;
  end if;
  h := coalesce(b_hours -> short_key, b_hours -> full_key);
  if h is null or jsonb_typeof(h) <> 'object' then
    return false;
  end if;
  if coalesce((h ->> 'closed')::boolean, false) then
    return false;
  end if;
  if nullif(trim(h ->> 'open'), '') is null or nullif(trim(h ->> 'close'), '') is null then
    return false;
  end if;
  o := (h ->> 'open')::time;
  c := (h ->> 'close')::time;
  if c > o then
    return local_ts::time between o and c;
  end if;
  return local_ts::time >= o or local_ts::time <= c;
exception when others then
  return true;
end;
$$;

revoke all on function public.business_open_now(uuid) from public;
grant execute on function public.business_open_now(uuid) to authenticated, anon;

-- Helper to normalize links safely (http/https only)
create or replace function public._clean_url(p_url text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when nullif(trim(coalesce(p_url, '')), '') is null then null
    when trim(p_url) ~* '^https?://' then left(trim(p_url), 240)
    when trim(p_url) ~ '^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}' then left('https://' || trim(p_url), 240)
    else null
  end;
$$;
revoke all on function public._clean_url(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Portal profile writer RPCs (strict column ownership)
-- ---------------------------------------------------------------------------

create or replace function public.update_my_lecturer_profile(p jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  res text[];
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.lecturer_profiles where user_id = me) then
    raise exception 'Lecturer profile not found';
  end if;

  if p ? 'research_interests' then
    res := coalesce(
      array(
        select left(trim(x), 48)
          from jsonb_array_elements_text(p -> 'research_interests') x
         where nullif(trim(x), '') is not null
         limit 12
      ),
      '{}'::text[]
    );
  end if;

  update public.lecturer_profiles
     set staff_title = case when p ? 'staff_title' then nullif(left(trim(coalesce(p ->> 'staff_title', '')), 80), '') else staff_title end,
         bio = case when p ? 'bio' then nullif(left(trim(coalesce(p ->> 'bio', '')), 500), '') else bio end,
         qualifications = case when p ? 'qualifications' then nullif(left(trim(coalesce(p ->> 'qualifications', '')), 200), '') else qualifications end,
         research_interests = case when p ? 'research_interests' then res else research_interests end,
         office_location = case when p ? 'office_location' then nullif(left(trim(coalesce(p ->> 'office_location', '')), 120), '') else office_location end,
         website_url = case when p ? 'website_url' then public._clean_url(p ->> 'website_url') else website_url end,
         show_email_public = case when p ? 'show_email_public' then coalesce((p ->> 'show_email_public')::boolean, show_email_public) else show_email_public end,
         updated_at = now()
   where user_id = me;
end;
$$;

create or replace function public.save_lecturer_general_office_hours(p_slots jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  item jsonb;
  dow int;
  st time;
  et time;
  ven text;
  nts text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.lecturer_profiles where user_id = me) then
    raise exception 'Lecturer profile not found';
  end if;
  if jsonb_typeof(coalesce(p_slots, '[]'::jsonb)) <> 'array' then
    raise exception 'Invalid office hours format';
  end if;

  delete from public.class_office_hours
   where lecturer_user_id = me
     and class_id is null;

  for item in select value from jsonb_array_elements(p_slots) limit 10 loop
    dow := (item ->> 'day_of_week')::int;
    if dow is null or dow < 0 or dow > 6 then
      raise exception 'Day of week must be between 0 and 6';
    end if;
    st := (item ->> 'start_time')::time;
    et := (item ->> 'end_time')::time;
    if st is null or et is null or et <= st then
      raise exception 'End time must be after start time';
    end if;
    ven := nullif(left(trim(coalesce(item ->> 'venue', '')), 120), '');
    nts := nullif(left(trim(coalesce(item ->> 'notes', '')), 200), '');
    insert into public.class_office_hours (lecturer_user_id, class_id, day_of_week, start_time, end_time, venue, notes)
    values (me, null, dow, to_char(st, 'HH24:MI'), to_char(et, 'HH24:MI'), ven, nts);
  end loop;
end;
$$;

create or replace function public.update_my_authority_profile(p jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  sc text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.school_authority_profiles where user_id = me) then
    raise exception 'School authority profile not found';
  end if;

  if p ? 'scope' then
    sc := coalesce(nullif(trim(p ->> 'scope'), ''), 'school');
    if sc not in ('school', 'faculty', 'department') then
      raise exception 'Invalid scope';
    end if;
  end if;

  update public.school_authority_profiles
     set title = case when p ? 'title' then nullif(left(trim(coalesce(p ->> 'title', '')), 100), '') else title end,
         scope = case when p ? 'scope' then sc else scope end,
         scope_label = case when p ? 'scope_label' then nullif(left(trim(coalesce(p ->> 'scope_label', '')), 100), '') else scope_label end,
         bio = case when p ? 'bio' then nullif(left(trim(coalesce(p ->> 'bio', '')), 500), '') else bio end,
         responsibilities = case when p ? 'responsibilities' then nullif(left(trim(coalesce(p ->> 'responsibilities', '')), 500), '') else responsibilities end,
         office_location = case when p ? 'office_location' then nullif(left(trim(coalesce(p ->> 'office_location', '')), 120), '') else office_location end,
         office_hours = case when p ? 'office_hours' then nullif(left(trim(coalesce(p ->> 'office_hours', '')), 160), '') else office_hours end,
         contact_email = case when p ? 'contact_email' then nullif(left(trim(coalesce(p ->> 'contact_email', '')), 160), '') else contact_email end,
         show_email_public = case when p ? 'show_email_public' then coalesce((p ->> 'show_email_public')::boolean, show_email_public) else show_email_public end,
         show_phone_public = case when p ? 'show_phone_public' then coalesce((p ->> 'show_phone_public')::boolean, show_phone_public) else show_phone_public end
   where user_id = me;
end;
$$;

create or replace function public.update_my_office_profile(p_office uuid, p jsonb)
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
  update public.student_offices
     set bio = case when p ? 'bio' then nullif(left(trim(coalesce(p ->> 'bio', '')), 400), '') else bio end,
         responsibilities = case when p ? 'responsibilities' then nullif(left(trim(coalesce(p ->> 'responsibilities', '')), 400), '') else responsibilities end
   where id = p_office
     and user_id = me
     and status = 'active';
  if not found then
    raise exception 'Active student office not found';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. business_public_profile(p_business uuid)
-- ---------------------------------------------------------------------------

create or replace function public.business_public_profile(p_business uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  b public.business_profiles%rowtype;
  is_operator boolean;
  v_campus_id uuid;
  v_campus_name text;
  v_campus_city text;
  v_campus_state text;
  v_inst_name text;
  v_inst_short text;
  v_avg_rating numeric;
  v_review_count int := 0;
  v_reply_median numeric;
  v_reply_sample int := 0;
  replied_cnt int := 0;
  team_cnt int := 1;
  menu_cnt int := 0;
  specials_cnt int := 0;
  props_cnt int := 0;
  units_cnt int := 0;
  listings_cnt int := 0;
  rooms_cnt int := 0;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into b from public.business_profiles where id = p_business;
  if not found then return null; end if;

  is_operator := public.can_operate_business(b.id) or public.is_staff();
  if not b.is_active and not is_operator then return null; end if;
  if public.is_blocked_between(me, b.owner_user_id) and not is_operator then return null; end if;

  select c.id, c.name, c.city, c.state, i.name, i.short_name
    into v_campus_id, v_campus_name, v_campus_city, v_campus_state, v_inst_name, v_inst_short
    from public.campuses c
    join public.institutions i on i.id = c.institution_id
   where c.id = b.campus_id;

  select avg_rating, review_count into v_avg_rating, v_review_count
    from public.business_rating_stats(array[b.id]) limit 1;
  select median_minutes, sample into v_reply_median, v_reply_sample
    from public.business_reply_stats(array[b.id]) limit 1;
  select count(*)::int into replied_cnt
    from public.business_reviews br
   where br.business_id = b.id and not br.is_hidden and nullif(trim(br.business_reply), '') is not null;

  select 1 + count(distinct bm.user_id)::int into team_cnt
    from public.business_members bm
   where bm.business_id = b.id and bm.user_id <> b.owner_user_id;

  if b.business_type = 'food_vendor' then
    select count(*)::int into menu_cnt from public.menu_items m where m.business_id = b.id and m.is_published;
    select count(*)::int into specials_cnt from public.promotions pr
     where pr.business_id = b.id and pr.kind = 'special' and pr.is_active
       and pr.starts_at <= now() and pr.ends_at > now();
  elsif b.business_type = 'housing_provider' then
    select count(*)::int into props_cnt from public.properties p where p.business_id = b.id and p.is_published;
    select count(*)::int into units_cnt
      from public.property_units u
      join public.properties p on p.id = u.property_id
     where p.business_id = b.id and p.is_published and u.is_published and u.status = 'available';
  elsif b.business_type = 'tutor' then
    select count(*)::int into rooms_cnt from public.rooms r
     where r.business_id = b.id and r.status in ('published', 'paused');
  else
    select count(*)::int into listings_cnt from public.marketplace_listings ml
     where ml.business_id = b.id and ml.status = 'active'
       and (ml.expires_at is null or ml.expires_at > now());
  end if;

  return jsonb_build_object(
    'id', b.id,
    'slug', b.slug,
    'display_name', b.display_name,
    'business_type', b.business_type::text,
    'bio', b.bio,
    'logo_url', b.logo_url,
    'cover_url', b.cover_url,
    'campus', case when v_campus_id is not null then jsonb_build_object(
      'id', v_campus_id,
      'name', v_campus_name,
      'city', v_campus_city,
      'state', v_campus_state,
      'institution_name', v_inst_name,
      'institution_short_name', v_inst_short
    ) else null end,
    'service_zones', to_jsonb(coalesce(b.service_zones, '{}'::text[])),
    'discovery_tags', to_jsonb(coalesce(b.discovery_tags, '{}'::text[])),
    'address_text', b.address_text,
    'lat', b.lat,
    'lng', b.lng,
    'hours', coalesce(b.hours, '{}'::jsonb),
    'open_now', public.business_open_now(b.id),
    'accepting_orders', b.accepting_orders,
    'phone', case when b.show_phone_public or is_operator then b.phone else null end,
    'whatsapp', case when b.show_whatsapp_public or is_operator then b.whatsapp else null end,
    'email', case when b.show_email_public or is_operator then b.email else null end,
    'show_phone_public', b.show_phone_public,
    'show_whatsapp_public', b.show_whatsapp_public,
    'show_email_public', b.show_email_public,
    'website_url', public._clean_url(b.website_url),
    'social_links', coalesce(b.social_links, '{}'::jsonb),
    'years_operating', b.years_operating,
    'pickup_available', b.pickup_available,
    'delivery_note', b.delivery_note,
    'delivery_zones', case when b.business_type = 'food_vendor' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', dz.id, 'label', dz.label, 'radius_km', dz.radius_km, 'fee', dz.fee, 'min_order', dz.min_order
      ) order by dz.radius_km, dz.fee)
      from public.delivery_zones dz
      where dz.business_id = b.id and dz.is_active
    ), '[]'::jsonb) else '[]'::jsonb end,
    'payment_methods', jsonb_build_object(
      'accepts_card_wallet', public.business_accepts_cards(b.id),
      'cash_on_delivery', (b.business_type = 'food_vendor'),
      'pay_in_escrow', (b.business_type in ('food_vendor', 'marketplace_seller', 'campus_service', 'tutor'))
    ),
    'verification', jsonb_build_object(
      'level', b.verification_level,
      'label', b.verification_label,
      'cac_verified', (b.cac_verified_at is not null),
      'tutor_level', case when b.business_type = 'tutor' then b.tutor_level else null end,
      'endorsed', exists (select 1 from public.school_endorsements se where se.business_id = b.id),
      'endorsements', coalesce((
        select jsonb_agg(jsonb_build_object('school', coalesce(i.short_name, i.name), 'note', se.note))
          from public.school_endorsements se
          join public.institutions i on i.id = se.institution_id
         where se.business_id = b.id
      ), '[]'::jsonb),
      'has_plan', exists (
        select 1 from public.subscription_plans sp
         where sp.business_id = b.id and sp.status = 'active' and (sp.ends_at is null or sp.ends_at > now())
      ),
      'plan_code', (
        select sp.plan_code from public.subscription_plans sp
         where sp.business_id = b.id and sp.status = 'active' and (sp.ends_at is null or sp.ends_at > now())
         order by sp.created_at desc
         limit 1
      )
    ),
    'stats', jsonb_build_object(
      'rating_avg', v_avg_rating,
      'review_count', coalesce(v_review_count, 0),
      'reviews_replied_count', replied_cnt,
      'reply_median_minutes', v_reply_median,
      'reply_sample', coalesce(v_reply_sample, 0),
      'team_size', greatest(1, coalesce(team_cnt, 1)),
      'member_since', b.created_at,
      'menu_count', menu_cnt,
      'specials_count', specials_cnt,
      'properties_count', props_cnt,
      'units_count', units_cnt,
      'listings_count', listings_cnt,
      'rooms_count', rooms_cnt
    ),
    'gallery', coalesce((
      select jsonb_agg(jsonb_build_object('url', g.url, 'kind', g.kind, 'caption', g.caption)
        order by g.is_cover desc, g.sort_order, g.created_at desc)
        from (
          select distinct on (lm.url) lm.url, lm.kind, lm.caption, lm.is_cover, lm.sort_order, lm.created_at
            from public.listing_media lm
            left join public.properties p on p.id = lm.property_id
            left join public.property_units u on u.id = lm.unit_id
            left join public.properties pu on pu.id = u.property_id
            left join public.menu_items mi on mi.id = lm.menu_item_id
            left join public.marketplace_listings ml on ml.id = lm.market_listing_id
           where (p.business_id = b.id and p.is_published)
              or (pu.business_id = b.id and pu.is_published and u.is_published)
              or (mi.business_id = b.id and mi.is_published)
              or (ml.business_id = b.id and ml.status = 'active')
           order by lm.url, lm.is_cover desc, lm.sort_order, lm.created_at desc
           limit 12
        ) g
    ), '[]'::jsonb),
    'tutor_rooms', case when b.business_type = 'tutor' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'slug', r.slug,
        'title', r.title,
        'summary', r.summary,
        'category', r.category,
        'subject', r.subject,
        'billing', r.billing,
        'price', r.price,
        'member_count', r.member_count,
        'capacity', r.capacity,
        'rating_avg', r.rating_avg,
        'rating_count', r.rating_count,
        'cover_url', r.cover_url,
        'status', r.status
      ) order by (r.featured_until is not null and r.featured_until > now()) desc, r.member_count desc, r.created_at desc)
        from (
          select * from public.rooms
           where business_id = b.id and status in ('published', 'paused')
           order by (featured_until is not null and featured_until > now()) desc, member_count desc, created_at desc
           limit 12
        ) r
    ), '[]'::jsonb) else '[]'::jsonb end,
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', br.id,
        'rating', br.rating,
        'comment', br.comment,
        'business_reply', br.business_reply,
        'replied_at', br.replied_at,
        'created_at', br.created_at
      ) order by br.created_at desc)
        from (
          select id, rating, comment, business_reply, replied_at, created_at
            from public.business_reviews
           where business_id = b.id and not is_hidden
           order by created_at desc
           limit 5
        ) br
    ), '[]'::jsonb),
    'setup_complete', b.setup_complete,
    'is_operator', is_operator
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. lecturer_public_profile(p_user uuid)
-- ---------------------------------------------------------------------------

create or replace function public.lecturer_public_profile(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  lp public.lecturer_profiles%rowtype;
  pp public.profiles%rowtype;
  soc public.social_profiles%rowtype;
  v_inst_id uuid;
  v_inst_name text;
  v_inst_short text;
  v_dept_id uuid;
  v_dept_name text;
  v_fac_name text;
  v_camp_id uuid;
  v_camp_name text;
  v_camp_city text;
  v_camp_state text;
  v_tutor_id uuid;
  v_tutor_name text;
  v_tutor_level text;
  full_name text;
  can_view_private boolean;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if public.is_blocked_between(me, p_user) then return null; end if;

  select * into lp
    from public.lecturer_profiles
   where user_id = p_user
   order by (status = 'approved') desc, created_at desc
   limit 1;
  if not found then return null; end if;

  can_view_private := (p_user = me or public.is_staff() or public.is_school_admin_for(lp.institution_id));
  if lp.status <> 'approved' and not can_view_private then
    return null;
  end if;

  select * into pp from public.profiles where id = p_user;
  select * into soc from public.social_profiles where user_id = p_user;

  select id, name, short_name into v_inst_id, v_inst_name, v_inst_short
    from public.institutions where id = lp.institution_id;
  select d.id, d.name, f.name into v_dept_id, v_dept_name, v_fac_name
    from public.departments d
    left join public.faculties f on f.id = d.faculty_id
   where d.id = lp.department_id;
  select id, name, city, state into v_camp_id, v_camp_name, v_camp_city, v_camp_state
    from public.campuses where id = lp.campus_id;

  select id, display_name, tutor_level into v_tutor_id, v_tutor_name, v_tutor_level
    from public.business_profiles
   where owner_user_id = p_user and business_type = 'tutor' and is_active
   limit 1;

  full_name := coalesce(
    nullif(trim(pp.preferred_name), ''),
    nullif(trim(pp.full_name), ''),
    nullif(trim(concat_ws(' ', pp.first_name, pp.last_name)), ''),
    'Lecturer'
  );

  return jsonb_build_object(
    'id', p_user,
    'name', full_name,
    'avatar_url', pp.avatar_url,
    'handle', soc.handle,
    'staff_title', lp.staff_title,
    'status', lp.status,
    'verified', (lp.status = 'approved'),
    'institution', case when v_inst_id is not null then jsonb_build_object(
      'id', v_inst_id, 'name', v_inst_name, 'short_name', v_inst_short
    ) else null end,
    'department', case when v_dept_id is not null then jsonb_build_object(
      'id', v_dept_id, 'name', v_dept_name, 'faculty', v_fac_name
    ) else null end,
    'campus', case when v_camp_id is not null then jsonb_build_object(
      'id', v_camp_id, 'name', v_camp_name, 'city', v_camp_city, 'state', v_camp_state
    ) else null end,
    'bio', coalesce(nullif(trim(lp.bio), ''), nullif(trim(soc.bio), '')),
    'qualifications', lp.qualifications,
    'research_interests', to_jsonb(coalesce(lp.research_interests, '{}'::text[])),
    'office_location', lp.office_location,
    'website_url', public._clean_url(lp.website_url),
    'email', case when lp.show_email_public or can_view_private then lp.school_email else null end,
    'show_email_public', lp.show_email_public,
    'courses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'course_code', c.course_code,
        'course_title', c.course_title,
        'level', c.level,
        'semester', c.semester,
        'academic_session', c.academic_session,
        'department', d2.name,
        'role', case
          when c.lecturer_user_id = p_user then 'lecturer'
          else coalesce((
            select cs.role from public.class_staff cs
             where cs.class_id = c.id and cs.user_id = p_user and cs.status = 'active'
             limit 1
          ), 'co_lecturer')
        end,
        'enrolled', (select count(*)::int from public.class_enrollments e where e.class_id = c.id and e.status = 'active'),
        'is_enrolled', (
          public.is_enrolled_in_class(c.id)
          or public.can_manage_class(c.id)
          or public.is_class_rep(c.id)
        )
      ) order by c.academic_session desc nulls last, c.course_code)
      from public.class_offerings c
      left join public.departments d2 on d2.id = c.department_id
      where c.is_active = true
        and (
          c.lecturer_user_id = p_user
          or exists (
            select 1 from public.class_staff cs
             where cs.class_id = c.id and cs.user_id = p_user
               and cs.role in ('co_lecturer', 'ta') and cs.status = 'active'
          )
        )
    ), '[]'::jsonb),
    'office_hours', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', oh.id,
        'day_of_week', oh.day_of_week,
        'start_time', left(oh.start_time, 5),
        'end_time', left(oh.end_time, 5),
        'venue', oh.venue,
        'notes', oh.notes,
        'course_code', co.course_code
      ) order by oh.day_of_week, oh.start_time)
      from public.class_office_hours oh
      left join public.class_offerings co on co.id = oh.class_id
      where (oh.lecturer_user_id = p_user or (oh.class_id is not null and co.lecturer_user_id = p_user))
        and (oh.class_id is null or co.is_active = true)
    ), '[]'::jsonb),
    'badges', coalesce((
      select jsonb_agg(jsonb_build_object('kind', b.kind, 'label', b.label, 'detail', b.detail) order by b.rank, b.label)
        from public.profile_badges(p_user) b
    ), '[]'::jsonb),
    'tutor_business', case when v_tutor_id is not null then jsonb_build_object(
      'id', v_tutor_id, 'display_name', v_tutor_name, 'tutor_level', v_tutor_level
    ) else null end,
    'can_message', public.can_message(p_user),
    'has_social', (soc.user_id is not null),
    'posts_count', coalesce(soc.posts_count, 0),
    'member_since', lp.created_at,
    'is_me', (p_user = me)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. authority_public_profile(p_user uuid) & campus_authorities(p_institution uuid)
-- ---------------------------------------------------------------------------

create or replace function public.authority_public_profile(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  sa public.school_authority_profiles%rowtype;
  has_sa boolean := false;
  v_sa_inst_name text;
  v_sa_inst_short text;
  pp public.profiles%rowtype;
  soc public.social_profiles%rowtype;
  offices_json jsonb;
  reps_json jsonb;
  anns_json jsonb;
  full_name text;
  can_view_private boolean;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if public.is_blocked_between(me, p_user) then return null; end if;

  select * into sa
    from public.school_authority_profiles sa1
   where sa1.user_id = p_user
   order by sa1.is_primary desc, sa1.created_at asc
   limit 1;
  has_sa := found;

  if has_sa then
    select i.name, i.short_name into v_sa_inst_name, v_sa_inst_short
      from public.institutions i where i.id = sa.institution_id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'office', o.office,
    'title', o.title,
    'scope', o.scope,
    'scope_label', o.scope_label,
    'institution_id', o.institution_id,
    'institution_name', i.name,
    'institution_short_name', i.short_name,
    'bio', o.bio,
    'responsibilities', o.responsibilities,
    'term_starts_on', o.term_starts_on,
    'term_ends_on', o.term_ends_on
  ) order by o.term_starts_on desc, o.created_at desc), '[]'::jsonb)
    into offices_json
    from public.student_offices o
    join public.institutions i on i.id = o.institution_id
   where o.user_id = p_user
     and o.status = 'active'
     and (o.term_ends_on is null or o.term_ends_on >= current_date);

  select coalesce(jsonb_agg(jsonb_build_object(
    'class_id', c.id,
    'role', s.role,
    'course_code', c.course_code,
    'course_title', c.course_title,
    'level', c.level,
    'department', d.name,
    'institution_name', i.name,
    'term_ends_on', s.term_ends_on,
    'is_enrolled', (
      public.is_enrolled_in_class(c.id)
      or public.can_manage_class(c.id)
      or public.is_class_rep(c.id)
    )
  ) order by c.course_code), '[]'::jsonb)
    into reps_json
    from public.class_staff s
    join public.class_offerings c on c.id = s.class_id
    join public.institutions i on i.id = c.institution_id
    left join public.departments d on d.id = c.department_id
   where s.user_id = p_user
     and s.role in ('class_rep', 'assistant_rep')
     and s.status = 'active'
     and (s.term_ends_on is null or s.term_ends_on >= current_date)
     and c.is_active;

  if not has_sa and jsonb_array_length(offices_json) = 0 and jsonb_array_length(reps_json) = 0 then
    return null;
  end if;

  select * into pp from public.profiles where id = p_user;
  select * into soc from public.social_profiles where user_id = p_user;
  can_view_private := (p_user = me or public.is_staff());

  full_name := coalesce(
    nullif(trim(pp.preferred_name), ''),
    nullif(trim(pp.full_name), ''),
    nullif(trim(concat_ws(' ', pp.first_name, pp.last_name)), ''),
    case when has_sa then nullif(trim(sa.title), '') else null end,
    'School leader'
  );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'title', a.title,
    'body', left(coalesce(a.body, ''), 240),
    'scope', a.scope,
    'author_label', a.author_label,
    'created_at', a.created_at
  ) order by a.created_at desc), '[]'::jsonb)
    into anns_json
    from (
      select sa_ann.id, sa_ann.title, sa_ann.body, sa_ann.scope, sa_ann.author_label, sa_ann.created_at
        from public.school_announcements sa_ann
       where sa_ann.author_user_id = p_user
         and (
           public.is_staff()
           or public.is_school_admin_for(sa_ann.institution_id)
           or sa_ann.author_user_id = me
           or (
             sa_ann.audience in ('all', 'students')
             and exists (
               select 1 from public.campus_memberships cm
                where cm.user_id = me
                  and cm.institution_id = sa_ann.institution_id
                  and (
                    sa_ann.scope = 'school'
                    or (sa_ann.scope = 'department' and cm.department_id = sa_ann.scope_id)
                    or (sa_ann.scope = 'faculty' and exists (
                      select 1 from public.departments d where d.id = cm.department_id and d.faculty_id = sa_ann.scope_id
                    ))
                  )
             )
           )
         )
       order by sa_ann.created_at desc
       limit 5
    ) a;

  return jsonb_build_object(
    'id', p_user,
    'name', full_name,
    'avatar_url', pp.avatar_url,
    'handle', soc.handle,
    'is_me', (p_user = me),
    'can_message', public.can_message(p_user),
    'has_social', (soc.user_id is not null),
    'posts_count', coalesce(soc.posts_count, 0),
    'badges', coalesce((
      select jsonb_agg(jsonb_build_object('kind', b.kind, 'label', b.label, 'detail', b.detail) order by b.rank, b.label)
        from public.profile_badges(p_user) b
    ), '[]'::jsonb),
    'authority', case when has_sa then jsonb_build_object(
      'title', coalesce(nullif(trim(sa.title), ''), 'School Official'),
      'institution_id', sa.institution_id,
      'institution_name', v_sa_inst_name,
      'institution_short_name', v_sa_inst_short,
      'scope', coalesce(sa.scope, 'school'),
      'scope_label', sa.scope_label,
      'bio', sa.bio,
      'responsibilities', sa.responsibilities,
      'office_location', sa.office_location,
      'office_hours', sa.office_hours,
      'email', case when sa.show_email_public or can_view_private or public.is_school_admin_for(sa.institution_id) then sa.contact_email else null end,
      'phone', case when sa.show_phone_public or can_view_private or public.is_school_admin_for(sa.institution_id) then pp.phone else null end,
      'show_email_public', sa.show_email_public,
      'show_phone_public', sa.show_phone_public,
      'is_primary', sa.is_primary,
      'since', sa.created_at
    ) else null end,
    'offices', offices_json,
    'class_reps', reps_json,
    'announcements', anns_json,
    'bio', coalesce(
      case when has_sa then nullif(trim(sa.bio), '') else null end,
      nullif(trim(offices_json -> 0 ->> 'bio'), ''),
      nullif(trim(soc.bio), '')
    )
  );
end;
$$;

create or replace function public.campus_authorities(p_institution uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  inst_id uuid := coalesce(p_institution, public.user_institution(me));
begin
  if me is null then raise exception 'Sign in first'; end if;
  if inst_id is null then
    return jsonb_build_object('officials', '[]'::jsonb, 'student_leaders', '[]'::jsonb);
  end if;
  if not (
    public.is_staff()
    or public.is_school_admin_for(inst_id)
    or exists (select 1 from public.campus_memberships cm where cm.user_id = me and cm.institution_id = inst_id)
  ) then
    return jsonb_build_object('officials', '[]'::jsonb, 'student_leaders', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'officials', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', sa.user_id,
        'name', coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), sa.title, 'Official'),
        'avatar_url', p.avatar_url,
        'title', coalesce(nullif(trim(sa.title), ''), 'School Official'),
        'scope_label', sa.scope_label,
        'office_location', sa.office_location,
        'is_primary', sa.is_primary
      ) order by sa.is_primary desc, sa.created_at asc)
      from public.school_authority_profiles sa
      join public.profiles p on p.id = sa.user_id
      where sa.institution_id = inst_id
        and not public.is_blocked_between(me, sa.user_id)
    ), '[]'::jsonb),
    'student_leaders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', o.user_id,
        'name', coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Student leader'),
        'avatar_url', p.avatar_url,
        'title', o.title,
        'scope', o.scope,
        'scope_label', o.scope_label
      ) order by (o.scope = 'school') desc, o.title)
      from public.student_offices o
      join public.profiles p on p.id = o.user_id
      where o.institution_id = inst_id
        and o.status = 'active'
        and (o.term_ends_on is null or o.term_ends_on >= current_date)
        and not public.is_blocked_between(me, o.user_id)
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Extend social_profile (VOLATILE!), my_social_profile, update_social_profile, public_profile
-- ---------------------------------------------------------------------------

create or replace function public.social_profile(p_user uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  soc public.social_profiles;
  pr public.privacy_settings;
  pp public.profiles;
  sp public.student_profiles;
  v_cm_inst uuid;
  v_cm_dept text;
  v_cm_dept_id uuid;
  v_cm_year text;
  inst_name text;
  fac_name text;
  dept_name text;
  lvl text;
  same_space boolean := public.user_space(p_user) = public.user_space(me);
  conn text;
  conn_cnt int := 0;
  show_more boolean;
  rel text;
  badges_json jsonb;
  tutor_biz uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if public.is_blocked_between(me, p_user) then raise exception 'Profile not available'; end if;
  if not same_space and not public.is_staff() then raise exception 'Profile not available'; end if;
  perform public.ensure_social_profile(p_user);
  select * into soc from public.social_profiles where user_id = p_user;
  select * into pr from public.privacy_settings where user_id = p_user;
  select * into pp from public.profiles where id = p_user;
  select * into sp from public.student_profiles where user_id = p_user;

  select cm1.institution_id, cm1.department, cm1.department_id, cm1.year_of_study
    into v_cm_inst, v_cm_dept, v_cm_dept_id, v_cm_year
    from public.campus_memberships cm1
   where cm1.user_id = p_user and cm1.is_primary
   order by cm1.created_at desc
   limit 1;

  select i.name into inst_name from public.institutions i where i.id = coalesce(v_cm_inst, public.user_institution(p_user));
  select d.name, f.name into dept_name, fac_name
    from public.departments d
    left join public.faculties f on f.id = d.faculty_id
   where d.id = v_cm_dept_id;
  dept_name := coalesce(dept_name, nullif(trim(v_cm_dept), ''), nullif(trim(sp.department_name), ''));
  fac_name := coalesce(fac_name, nullif(trim(sp.faculty_name), ''));
  lvl := coalesce(public.level_digits(v_cm_year), public.level_digits(sp.academic_level));

  select status into conn from public.connections c where c.user_a = least(me, p_user) and c.user_b = greatest(me, p_user);
  select count(*)::int into conn_cnt
    from public.connections c
   where (c.user_a = p_user or c.user_b = p_user) and c.status = 'accepted';

  show_more := p_user = me or (sp.kind is distinct from 'exam_prep'
    and (pr.profile_visibility = 'public' or (pr.profile_visibility = 'school' and public.user_institution(p_user) = public.user_institution(me)) or public.is_connected(me, p_user)));

  if show_more and coalesce(pr.show_school, true) and sp.user_id is not null and sp.kind is distinct from 'exam_prep' then
    rel := nullif(trim(concat_ws(' · ',
      case sp.student_status
        when 'fresher' then 'Fresher'
        when 'alumni' then 'Alumni'
        when 'postgraduate' then 'Postgraduate'
        when 'current' then 'Current student'
        else nullif(initcap(replace(coalesce(sp.student_status, ''), '_', ' ')), '')
      end,
      nullif(trim(sp.programme_type), ''),
      case when nullif(trim(sp.expected_graduation_year), '') is not null then 'Class of ' || sp.expected_graduation_year end
    )), '');
  end if;

  if show_more then
    select coalesce(jsonb_agg(jsonb_build_object('kind', b.kind, 'label', b.label, 'detail', b.detail) order by b.rank, b.label), '[]'::jsonb)
      into badges_json
      from public.profile_badges(p_user) b;
  else
    select coalesce(jsonb_agg(jsonb_build_object('kind', b.kind, 'label', b.label, 'detail', b.detail) order by b.rank, b.label), '[]'::jsonb)
      into badges_json
      from public.profile_badges(p_user) b
     where b.kind in ('authority', 'lecturer');
  end if;

  select bp.id into tutor_biz
    from public.business_profiles bp
   where bp.owner_user_id = p_user and bp.business_type = 'tutor' and bp.is_active
   limit 1;

  return jsonb_build_object(
    'id', p_user,
    'handle', soc.handle,
    'name', public._author_json(p_user, me) ->> 'name',
    'avatar_url', pp.avatar_url,
    'banner_url', case when show_more then soc.banner_url else null end,
    'label', public._author_json(p_user, me) ->> 'label',
    'headline', case when show_more then soc.headline else '' end,
    'bio', case when show_more then soc.bio else '' end,
    'interests', case when show_more then to_jsonb(soc.interests) else '[]'::jsonb end,
    'links', case when show_more then coalesce(soc.links, '[]'::jsonb) else '[]'::jsonb end,
    'hometown', case when show_more then soc.hometown else null end,
    'school', case when show_more and pr.show_school then inst_name else null end,
    'department', case when show_more and pr.show_school then dept_name else null end,
    'faculty', case when show_more and pr.show_school then fac_name else null end,
    'programme', case when show_more and pr.show_school then sp.programme_name else null end,
    'level', case when show_more and pr.show_school then lvl else null end,
    'relationship', rel,
    'verified_student', case when show_more then (sp.verification_level = 'verified') else false end,
    'joined_at', soc.created_at,
    'connections_count', conn_cnt,
    'followers_count', soc.followers_count,
    'following_count', soc.following_count,
    'posts_count', soc.posts_count,
    'following', exists (select 1 from public.follows f where f.follower_id = me and f.followee_id = p_user),
    'follows_me', exists (select 1 from public.follows f where f.follower_id = p_user and f.followee_id = me),
    'connection', conn,
    'connection_requested_by_me', exists (select 1 from public.connections c where c.user_a = least(me, p_user) and c.user_b = greatest(me, p_user) and c.requested_by = me),
    'can_message', public.can_message(p_user),
    'muted', exists (select 1 from public.user_mutes m where m.muter_id = me and m.muted_id = p_user),
    'is_me', p_user = me,
    'badges', badges_json,
    'roles', jsonb_build_object(
      'is_lecturer', exists (select 1 from public.lecturer_profiles lp where lp.user_id = p_user and lp.status = 'approved'),
      'is_authority', exists (select 1 from public.school_authority_profiles sap where sap.user_id = p_user),
      'has_office', (
        exists (select 1 from public.student_offices so where so.user_id = p_user and so.status = 'active' and (so.term_ends_on is null or so.term_ends_on >= current_date))
        or exists (select 1 from public.class_staff cs where cs.user_id = p_user and cs.role in ('class_rep', 'assistant_rep') and cs.status = 'active' and (cs.term_ends_on is null or cs.term_ends_on >= current_date))
      ),
      'tutor_business_id', tutor_biz
    ),
    'mutual_groups', case when p_user <> me then coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'avatar_url', g.avatar_url, 'members', g.members))
        from public.groups_in_common(p_user) g
    ), '[]'::jsonb) else '[]'::jsonb end,
    'mutual_classes', case when p_user <> me and show_more then coalesce((
      select jsonb_agg(jsonb_build_object('id', mc.id, 'course_code', mc.course_code, 'course_title', mc.course_title))
        from (
          select c.id, c.course_code, c.course_title
            from public.class_enrollments e1
            join public.class_enrollments e2 on e2.class_id = e1.class_id
            join public.class_offerings c on c.id = e1.class_id
           where e1.student_user_id = me and e1.status = 'active'
             and e2.student_user_id = p_user and e2.status = 'active'
             and c.is_active
           order by c.course_code
           limit 10
        ) mc
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

create or replace function public.my_social_profile()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform public.ensure_social_profile(auth.uid());
  return public.social_profile(auth.uid()) || jsonb_build_object(
    'privacy', (select to_jsonb(s) - 'user_id' from public.privacy_settings s where s.user_id = auth.uid())
  );
end;
$$;

create or replace function public.update_social_profile(p jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  h text := lower(nullif(trim(p ->> 'handle'), ''));
  cleaned_links jsonb;
begin
  perform public.ensure_social_profile(me);
  if h is not null and h !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'Handles use 3 to 24 letters, numbers or underscores';
  end if;

  if p ? 'links' and jsonb_typeof(p -> 'links') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'label', coalesce(nullif(left(trim(sub.x ->> 'label'), 30), ''), 'Link'),
      'url', public._clean_url(sub.x ->> 'url')
    )), '[]'::jsonb)
      into cleaned_links
      from (
        select x
          from jsonb_array_elements(p -> 'links') x
         where public._clean_url(x ->> 'url') is not null
         limit 5
      ) sub;
  end if;

  begin
    update public.social_profiles set
      handle = coalesce(h, handle),
      headline = coalesce(left(p ->> 'headline', 80), headline),
      bio = coalesce(left(p ->> 'bio', 280), bio),
      interests = case when p ? 'interests' then coalesce(array(select left(trim(x), 30) from jsonb_array_elements_text(p -> 'interests') x limit 12), '{}') else interests end,
      banner_url = case when p ? 'banner_url' then nullif(p ->> 'banner_url', '') else banner_url end,
      hometown = case when p ? 'hometown' then nullif(left(trim(coalesce(p ->> 'hometown', '')), 60), '') else hometown end,
      links = case when p ? 'links' then coalesce(cleaned_links, '[]'::jsonb) else links end,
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

create or replace function public.public_profile(p_handle text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'handle', s.handle,
    'name', coalesce(nullif(trim(a.preferred_name), ''), nullif(trim(a.full_name), ''), 'Student'),
    'avatar_url', a.avatar_url,
    'banner_url', s.banner_url,
    'headline', s.headline,
    'bio', s.bio,
    'interests', to_jsonb(coalesce(s.interests, '{}'::text[])),
    'links', coalesce(s.links, '[]'::jsonb),
    'school', case when coalesce(ps.show_school, true) then (select i.name from public.institutions i where i.id = public.user_institution(s.user_id)) else null end,
    'department', case when coalesce(ps.show_school, true) then (select cm.department from public.campus_memberships cm where cm.user_id = s.user_id and cm.is_primary limit 1) else null end,
    'badges', coalesce((
      select jsonb_agg(jsonb_build_object('kind', b.kind, 'label', b.label, 'detail', b.detail) order by b.rank, b.label)
        from public.profile_badges(s.user_id) b
    ), '[]'::jsonb),
    'followers_count', s.followers_count,
    'posts_count', s.posts_count
  )
    from public.social_profiles s
    join public.profiles a on a.id = s.user_id
    left join public.privacy_settings ps on ps.user_id = s.user_id
   where s.handle = lower(p_handle)
     and coalesce(ps.profile_visibility, 'public') = 'public'
     and coalesce(ps.searchable, true)
     and public.user_space(s.user_id) = 'main';
$$;

-- Also expose lecturer_user_id on class_overview so class header links directly to the lecturer profile.
create or replace function public.class_overview(p_class uuid)
returns json
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  cls public.class_offerings%rowtype;
  my_role text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into cls from public.class_offerings where id = p_class;
  if not found then raise exception 'Class not found'; end if;
  if not (public.is_enrolled_in_class(p_class) or public.can_manage_class(p_class)
          or public.is_class_rep(p_class) or public.is_staff()
          or exists (select 1 from public.class_staff s where s.class_id = p_class and s.user_id = me and s.status = 'invited')) then
    raise exception 'You are not in this class';
  end if;
  my_role := case when public.can_manage_class(p_class) then 'lecturer'
                  when public.is_class_rep(p_class) then 'rep'
                  else 'student' end;

  return json_build_object(
    'id', cls.id,
    'course_code', cls.course_code,
    'course_title', cls.course_title,
    'level', cls.level,
    'semester', cls.semester,
    'academic_session', cls.academic_session,
    'department', (select d.name from public.departments d where d.id = cls.department_id),
    'lecturer_user_id', cls.lecturer_user_id,
    'lecturer', (select coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Lecturer')
                   from public.profiles p where p.id = cls.lecturer_user_id),
    'enrolled', (select count(*) from public.class_enrollments e where e.class_id = p_class and e.status = 'active'),
    'my_role', my_role,
    'conversation_id', (select c.id from public.conversations c
                          join public.conversation_participants cp on cp.conversation_id = c.id and cp.user_id = me
                         where c.class_id = p_class limit 1),
    'reps', coalesce((
      select json_agg(json_build_object(
               'user_id', s.user_id,
               'role', s.role,
               'name', coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Student'),
               'avatar_url', p.avatar_url)
             order by s.role desc, s.created_at)
        from public.class_staff s join public.profiles p on p.id = s.user_id
       where s.class_id = p_class and s.role in ('class_rep', 'assistant_rep') and s.status = 'active'
    ), '[]'::json),
    'my_invite', (
      select json_build_object('id', s.id, 'role', s.role)
        from public.class_staff s
       where s.class_id = p_class and s.user_id = me and s.status = 'invited'
         and s.role in ('class_rep', 'assistant_rep')
       limit 1
    ),
    'announcements', coalesce((
      select json_agg(x order by x.created_at desc)
        from (
          select a.id, a.title, a.body, a.created_at, a.author_role,
                 coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Lecturer') as author
            from public.class_announcements a
            left join public.profiles p on p.id = a.author_user_id
           where a.class_id = p_class
           order by a.created_at desc
           limit 30
        ) x
    ), '[]'::json)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'update_my_lecturer_profile(jsonb)',
    'save_lecturer_general_office_hours(jsonb)',
    'update_my_authority_profile(jsonb)',
    'update_my_office_profile(uuid, jsonb)',
    'business_public_profile(uuid)',
    'lecturer_public_profile(uuid)',
    'authority_public_profile(uuid)',
    'campus_authorities(uuid)',
    'social_profile(uuid)',
    'my_social_profile()',
    'update_social_profile(jsonb)',
    'class_overview(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end $$;

revoke all on function public.public_profile(text) from public;
grant execute on function public.public_profile(text) to anon, authenticated;
