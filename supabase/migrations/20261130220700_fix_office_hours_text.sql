-- Fix class_office_hours text columns in save_lecturer_general_office_hours and lecturer_public_profile.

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
