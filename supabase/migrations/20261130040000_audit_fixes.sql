-- Audit fixes across auth/consent, admission levels, wallet transfer encoding,
-- notification audiences & cross-app links, and alert switches.

-- 1. handle_new_user: persist terms/privacy/marketing consents and marketing_email
-- cleanly inside the signup trigger so email-confirmation signups work without client RLS failures
-- and without client-side writes clobbering exam_prep onboarding tasks.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  intent text := coalesce(nullif(meta->>'signup_intent', ''), 'student');
  kind_v text := case when meta->>'student_kind' = 'exam_prep' then 'exam_prep' else 'enrolled' end;
  exams_v text[] := coalesce(string_to_array(nullif(meta->>'exam_targets', ''), ','), '{}');
  marketing_v boolean := lower(coalesce(meta->>'marketing_opt_in', 'false')) = 'true';
  terms_v boolean := lower(coalesce(meta->>'terms_accepted', 'false')) = 'true';
  consent_ver text := coalesce(nullif(meta->>'consent_version', ''), '2026-11');
  loc_lat double precision;
  loc_lng double precision;
  p_item text;
begin
  begin
    loc_lat := nullif(meta->>'location_lat', '')::double precision;
    loc_lng := nullif(meta->>'location_lng', '')::double precision;
  exception when others then
    loc_lat := null;
    loc_lng := null;
  end;

  insert into public.profiles (
    id, full_name, first_name, last_name, preferred_name,
    location_label, location_lat, location_lng, location_updated_at
  )
  values (
    new.id,
    coalesce(
      nullif(trim(meta->>'full_name'), ''),
      nullif(trim(concat(coalesce(meta->>'first_name', ''), ' ', coalesce(meta->>'last_name', ''))), ''),
      split_part(new.email, '@', 1)
    ),
    nullif(meta->>'first_name', ''),
    nullif(meta->>'last_name', ''),
    nullif(meta->>'preferred_name', ''),
    nullif(meta->>'location_label', ''),
    loc_lat,
    loc_lng,
    case when loc_lat is not null then now() end
  )
  on conflict (id) do update set
    full_name = excluded.full_name,
    first_name = coalesce(excluded.first_name, public.profiles.first_name),
    last_name = coalesce(excluded.last_name, public.profiles.last_name),
    preferred_name = coalesce(excluded.preferred_name, public.profiles.preferred_name),
    location_label = coalesce(excluded.location_label, public.profiles.location_label),
    location_lat = coalesce(excluded.location_lat, public.profiles.location_lat),
    location_lng = coalesce(excluded.location_lng, public.profiles.location_lng),
    location_updated_at = coalesce(excluded.location_updated_at, public.profiles.location_updated_at);

  insert into public.notification_preferences (user_id, marketing_email)
  values (new.id, marketing_v)
  on conflict (user_id) do update set marketing_email = excluded.marketing_email;

  if terms_v then
    foreach p_item in array array['terms_of_service', 'privacy_notice'] loop
      insert into public.user_consents (user_id, purpose, version, granted)
      select new.id, p_item, consent_ver, true
      where not exists (
        select 1 from public.user_consents c
        where c.user_id = new.id and c.purpose = p_item and c.version = consent_ver
      );
    end loop;
  end if;

  if marketing_v then
    insert into public.user_consents (user_id, purpose, version, granted)
    select new.id, 'marketing', consent_ver, true
    where not exists (
      select 1 from public.user_consents c
      where c.user_id = new.id and c.purpose = 'marketing' and c.version = consent_ver
    );
  end if;

  if exists (
    select 1 from public.support_invites i
    where i.email = lower(new.email) and i.accepted_at is null
  ) then
    insert into public.user_roles (user_id, role)
    values (new.id, 'support')
    on conflict (user_id, role) do nothing;
    update public.support_invites
    set accepted_at = now(), user_id = new.id
    where email = lower(new.email);
    return new;
  end if;

  if intent = 'student' then
    insert into public.user_roles (user_id, role)
    values (new.id, 'student')
    on conflict (user_id, role) do nothing;

    insert into public.student_profiles (user_id, kind, exam_targets)
    values (new.id, kind_v, case when kind_v = 'exam_prep' then exams_v else '{}' end)
    on conflict (user_id) do nothing;

    insert into public.student_preferences (user_id)
    values (new.id)
    on conflict (user_id) do nothing;

    insert into public.onboarding_progress (user_id, current_step, setup_tasks)
    values (
      new.id,
      'status',
      case when kind_v = 'exam_prep'
        then array['set_exam_goal','pick_subjects','start_study_plan']
        else array['add_courses','add_timetable','set_housing_budget','set_study_goal'] end
    )
    on conflict (user_id) do nothing;
  end if;

  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- 2. complete_admission: keep non-numeric levels (ND1, ND2, HND1, HND2, Postgraduate) intact
-- while still normalizing via level_digits() inside assign_student_classes; preserve verified status
-- when updating campus/department within the same verified school.
create or replace function public.complete_admission(
  p_institution uuid,
  p_campus uuid,
  p_department_id uuid default null::uuid,
  p_department_name text default null::text,
  p_level text default null::text
)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  dept uuid := p_department_id;
  dept_name text;
  fac_name text;
  lvl text := nullif(trim(p_level), '');
  was_prep boolean;
  added int;
  init_status text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.institutions i where i.id = p_institution and i.is_active) then
    raise exception 'Choose your school';
  end if;
  if p_campus is null or not exists (select 1 from public.campuses c where c.id = p_campus and c.institution_id = p_institution) then
    raise exception 'Choose your campus';
  end if;
  if dept is not null and not exists (select 1 from public.departments d where d.id = dept and d.institution_id = p_institution) then
    dept := null;
  end if;
  if dept is null and nullif(trim(p_department_name), '') is not null then
    select d.id into dept from public.departments d
     where d.institution_id = p_institution and lower(d.name) = lower(trim(p_department_name))
     limit 1;
  end if;
  select d.name, f.name into dept_name, fac_name
    from public.departments d left join public.faculties f on f.id = d.faculty_id
   where d.id = dept;
  dept_name := coalesce(dept_name, nullif(trim(p_department_name), ''));

  select kind = 'exam_prep' into was_prep from public.student_profiles where user_id = me;

  perform set_config('app.kind_change', '1', true);
  insert into public.student_profiles (user_id, kind, student_status, academic_level, department_name, faculty_name, updated_at)
  values (me, 'enrolled', 'current', lvl, dept_name, fac_name, now())
  on conflict (user_id) do update set
    kind = 'enrolled',
    student_status = case when public.student_profiles.kind = 'exam_prep' then 'fresher' else public.student_profiles.student_status end,
    academic_level = coalesce(excluded.academic_level, public.student_profiles.academic_level),
    department_name = coalesce(excluded.department_name, public.student_profiles.department_name),
    faculty_name = coalesce(excluded.faculty_name, public.student_profiles.faculty_name),
    updated_at = now();

  update public.campus_memberships set is_primary = false where user_id = me and campus_id <> p_campus;
  insert into public.campus_memberships (user_id, institution_id, campus_id, department, department_id, year_of_study, is_primary)
  values (me, p_institution, p_campus, dept_name, dept, lvl, true)
  on conflict (user_id, campus_id) do update set
    institution_id = excluded.institution_id,
    department = coalesce(excluded.department, public.campus_memberships.department),
    department_id = coalesce(excluded.department_id, public.campus_memberships.department_id),
    year_of_study = coalesce(excluded.year_of_study, public.campus_memberships.year_of_study),
    is_primary = true;

  select case when exists (
    select 1 from public.student_enrollments e
    where e.user_id = me and e.institution_id = p_institution and e.verification_status = 'verified'
  ) then 'verified' else 'unverified' end into init_status;

  update public.student_enrollments set is_primary = false where user_id = me and (institution_id <> p_institution or campus_id <> p_campus);
  insert into public.student_enrollments (user_id, institution_id, campus_id, department_id, is_primary, verification_status)
  values (me, p_institution, p_campus, dept, true, init_status)
  on conflict (user_id, institution_id, campus_id) do update set
    department_id = coalesce(excluded.department_id, public.student_enrollments.department_id),
    is_primary = true;

  added := public.assign_student_classes(me);

  if coalesce(was_prep, false) then
    insert into public.notifications (user_id, title, body, link)
    values (me, 'Welcome to your school',
            case when added > 0 then added || ' class' || case when added = 1 then '' else 'es' end || ' from your department were added.'
                 else 'Your courses, timetable and CGPA tools are ready.' end,
            '/study/classes');
  elsif added > 0 then
    insert into public.notifications (user_id, title, body, link)
    values (me, 'Your classes are ready',
            added || ' class' || case when added = 1 then '' else 'es' end || ' from your department were added.',
            '/study/classes');
  end if;

  return json_build_object('classes_added', added, 'department_id', dept, 'switched', coalesce(was_prep, false));
end;
$$;
revoke execute on function public.complete_admission(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.complete_admission(uuid, uuid, uuid, text, text) to authenticated;

-- 3. wallet_transfer: fix '?' currency symbol corruption in error messages.
create or replace function public.wallet_transfer(
  p_account text,
  p_amount numeric,
  p_note text default null::text,
  p_client_ref text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  acc text := regexp_replace(coalesce(p_account, ''), '\D', '', 'g');
  amt numeric := round(coalesce(p_amount, 0), 2);
  my_acc text;
  owner uuid;
  t public.wallet_transfers;
  e_out public.wallet_entries;
  e_in public.wallet_entries;
  me_name text;
  to_name text;
  note text := nullif(trim(coalesce(p_note, '')), '');
  ref text := 'p2p_' || coalesce(nullif(regexp_replace(coalesce(p_client_ref, ''), '[^A-Za-z0-9_-]', '', 'g'), ''), replace(gen_random_uuid()::text, '-', ''));
  sent_today numeric;
  cap numeric := public.setting_num('wallet_cap', 200000);
  rw public.wallets;
  sw public.wallets;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not public.setting_bool('wallet_enabled', true) then raise exception 'The wallet is not available right now'; end if;

  select * into t from public.wallet_transfers where reference = ref;
  if found then
    if t.sender_id <> me then raise exception 'Not allowed'; end if;
    select * into e_out from public.wallet_entries where reference = ref || '_out';
    return jsonb_build_object('id', t.id, 'reference', t.reference, 'amount', t.amount, 'balance_after', e_out.balance_after,
      'entry_id', e_out.id, 'account_number', t.recipient_account, 'account_name', public._wallet_holder_name(t.recipient_id),
      'created_at', t.created_at, 'duplicate', true);
  end if;

  if not public._is_verified_student(me) then raise exception 'Verify your student ID first to send money.'; end if;
  select account_number into my_acc from public.wallet_accounts where user_id = me;
  if my_acc is null then raise exception 'Generate your account number first.'; end if;
  if length(acc) <> 10 then raise exception 'Enter the 10-digit OS Wallet account number.'; end if;
  select user_id into owner from public.wallet_accounts where account_number = acc;
  if owner is null then raise exception 'No OS Wallet account has this number.'; end if;
  if owner = me then raise exception 'You cannot send money to yourself.'; end if;
  if note is not null and char_length(note) > 120 then note := left(note, 120); end if;

  if amt < public.setting_num('p2p_min', 50) then
    raise exception 'The smallest transfer is ₦%', public.setting_num('p2p_min', 50);
  end if;
  if amt > public.setting_num('p2p_max', 100000) then
    raise exception 'The largest single transfer is ₦%', public.setting_num('p2p_max', 100000);
  end if;

  insert into public.wallets (user_id) values (me) on conflict (user_id) do nothing;
  insert into public.wallets (user_id) values (owner) on conflict (user_id) do nothing;
  perform 1 from public.wallets where user_id in (me, owner) order by user_id for update;
  select * into sw from public.wallets where user_id = me;
  select * into rw from public.wallets where user_id = owner;
  if sw.status <> 'active' then raise exception 'Your wallet is on hold. Contact support.'; end if;
  if rw.status <> 'active' then raise exception 'This account cannot receive money right now.'; end if;
  if sw.balance < amt then raise exception 'Not enough wallet balance'; end if;
  if rw.balance + amt > cap then raise exception 'The receiver''s wallet is full. Send a smaller amount.'; end if;

  select coalesce(sum(amount), 0) into sent_today from public.wallet_transfers
   where sender_id = me and created_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  if sent_today + amt > public.setting_num('p2p_daily_max', 200000) then
    raise exception 'This goes over your daily transfer limit of ₦%', public.setting_num('p2p_daily_max', 200000);
  end if;

  me_name := public._wallet_holder_name(me);
  to_name := public._wallet_holder_name(owner);

  insert into public.wallet_transfers (sender_id, recipient_id, sender_account, recipient_account, amount, note, reference)
  values (me, owner, my_acc, acc, amt, note, ref) returning * into t;

  e_out := public.wallet_apply(me, -amt, 'p2p_out', 'transfer', 'wallet_transfer', t.id, ref || '_out', 'Transfer to ' || initcap(lower(to_name)));
  e_in := public.wallet_apply(owner, amt, 'p2p_in', 'transfer', 'wallet_transfer', t.id, ref || '_in', 'Transfer from ' || initcap(lower(me_name)));

  perform set_config('campusos.app_audience', 'student', true);
  perform public.notify_user(owner,
    'Money received · ₦' || to_char(amt, 'FM999,999,990.00'),
    initcap(lower(me_name)) || ' sent you money' || coalesce(' · "' || note || '"', '') || ' · Balance ₦' || to_char(e_in.balance_after, 'FM999,999,990.00'),
    '/receipt?kind=tx&id=w_' || e_in.id);
  perform set_config('campusos.app_audience', '', true);

  return jsonb_build_object('id', t.id, 'reference', t.reference, 'amount', amt, 'balance_after', e_out.balance_after,
    'entry_id', e_out.id, 'account_number', acc, 'account_name', to_name, 'created_at', t.created_at, 'duplicate', false);
end;
$$;
revoke execute on function public.wallet_transfer(text, numeric, text, text) from public, anon;
grant execute on function public.wallet_transfer(text, numeric, text, text) to authenticated;

-- 4. alert_switch_for: include saved-room availability & price-drop alerts under housing_alerts.
create or replace function public.alert_switch_for(p_link text, p_title text)
returns text
language sql
immutable
set search_path to 'public'
as $$
  select case
    when p_title like 'Assignment graded%' then null
    when p_title in (
      'New room that fits you',
      'Price dropped on a room you saved',
      'A room you saved is available'
    ) then 'housing_alerts'
    when p_link like '/study/groups%' then 'study_group_messages'
    when p_link like '/study/exams%' then 'examination_alerts'
    when p_link like '/study/assignments%' or p_link like '/study/planner%' then 'academic_reminders'
    when p_link like '/study/timetable%' or p_link like '/study/classes%' or p_link like '/study/class/%' then 'lecture_alerts'
    when p_link = '/notifications' and p_title like 'Campus announcement:%' then 'campus_announcements'
    else null
  end;
$$;
revoke execute on function public.alert_switch_for(text, text) from public, anon, authenticated;

-- 5. Fix notification app_audience ('business' vs 'student') and broken deep links across portal & support flows.

create or replace function public.notify_business_app_status()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status::text is not distinct from old.status::text
     or new.status::text not in ('approved', 'rejected', 'needs_changes', 'under_review') then
    return new;
  end if;
  perform set_config('campusos.app_audience', 'business', true);
  perform public.notify_user(new.user_id,
    case new.status::text
      when 'approved' then 'Business approved'
      when 'rejected' then 'Business application not approved'
      when 'needs_changes' then 'Business application needs changes'
      else 'Business application under review'
    end,
    coalesce(nullif(trim(new.decision_reason), ''),
      case when new.status::text = 'approved' then coalesce(new.business_name, 'Your business') || ' is live on CampusOS.' else 'Open your application for details.' end),
    '/applications/' || new.id::text);
  perform set_config('campusos.app_audience', '', true);
  return new;
end;
$$;
revoke all on function public.notify_business_app_status() from public, anon, authenticated;

create or replace function public.notify_lecturer_app_status()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status is not distinct from old.status or new.status not in ('approved', 'rejected', 'needs_changes', 'under_review') then
    return new;
  end if;
  perform set_config('campusos.app_audience', 'business', true);
  perform public.notify_user(new.user_id,
    case new.status
      when 'approved' then 'Lecturer application approved'
      when 'rejected' then 'Lecturer application not approved'
      when 'needs_changes' then 'Lecturer application needs changes'
      else 'Lecturer application under review'
    end,
    coalesce(nullif(trim(new.review_note), ''),
      case when new.status = 'approved' then 'Open Classes in the CampusOS Portal to start teaching.' else 'Open the CampusOS Portal for details.' end),
    case when new.status = 'approved' then '/classes' else '/dashboard' end);
  perform set_config('campusos.app_audience', '', true);
  return new;
end;
$$;
revoke all on function public.notify_lecturer_app_status() from public, anon, authenticated;

create or replace function public.notify_lecturer_app_submitted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.notifications (user_id, title, body, link, app_audience)
  select sap.user_id, 'New lecturer application', coalesce(new.full_name, 'A lecturer') || ' applied to teach.', '/school/lecturers', 'business'
    from public.school_authority_profiles sap
   where sap.institution_id = new.institution_id;
  return new;
end;
$$;
revoke all on function public.notify_lecturer_app_submitted() from public, anon, authenticated;

create or replace function public.notify_student_id_submitted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.notifications (user_id, title, body, link, app_audience)
  select sap.user_id, 'Student ID to review', 'A student sent an ID for verification.', '/school/verifications', 'business'
    from public.campus_memberships cm
    join public.school_authority_profiles sap on sap.institution_id = cm.institution_id
   where cm.user_id = new.user_id and cm.is_primary;
  return new;
end;
$$;
revoke all on function public.notify_student_id_submitted() from public, anon, authenticated;

create or replace function public.notify_school_authority_added()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform set_config('campusos.app_audience', 'business', true);
  perform public.notify_user(new.user_id, 'You are a school authority',
    'Sign in to the school portal to review students and lecturers.', '/school/students');
  perform set_config('campusos.app_audience', '', true);
  return new;
end;
$$;
revoke all on function public.notify_school_authority_added() from public, anon, authenticated;

create or replace function public.school_new_students_digest()
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r record;
begin
  for r in
    with fresh as (
      select cm.institution_id, coalesce(d.name, nullif(trim(cm.department), ''), 'No department yet') dept, count(distinct cm.user_id) n
        from public.campus_memberships cm
        left join public.departments d on d.id = cm.department_id
       where cm.created_at > now() - interval '24 hours'
         and not exists (select 1 from public.lecturer_profiles lp where lp.user_id = cm.user_id)
       group by 1, 2
    ),
    per_school as (
      select institution_id, sum(n)::int total,
             string_agg(n || ' ' || dept, ', ' order by n desc) parts
        from fresh group by 1
    )
    select ps.*, sa.user_id
      from per_school ps
      join public.school_authority_profiles sa on sa.institution_id = ps.institution_id
  loop
    insert into public.notifications (user_id, title, body, link, app_audience)
    values (r.user_id,
            r.total || ' new student' || case when r.total = 1 then '' else 's' end || ' joined today',
            left(r.parts, 300), '/school/students', 'business');
  end loop;
end;
$$;
revoke all on function public.school_new_students_digest() from public, anon, authenticated;

create or replace function public.admin_add_support_agent(p_email text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  target uuid;
  clean text := lower(trim(p_email));
begin
  if not public.has_role('admin') then
    raise exception 'Only admins can manage the support team';
  end if;
  if clean is null or clean !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address';
  end if;

  select u.id into target from auth.users u where lower(u.email) = clean;

  if target is not null then
    insert into public.user_roles (user_id, role) values (target, 'support')
    on conflict (user_id, role) do nothing;
    insert into public.support_invites (email, invited_by, user_id, accepted_at)
    values (clean, auth.uid(), target, now())
    on conflict (email) do update set user_id = excluded.user_id, accepted_at = coalesce(public.support_invites.accepted_at, now());
    perform set_config('campusos.app_audience', 'business', true);
    perform public.notify_user(
      target,
      'You joined the CampusOS support team',
      'Open the Support desk in the CampusOS Portal to start answering requests.',
      '/support-desk'
    );
    perform set_config('campusos.app_audience', '', true);
    return 'added';
  end if;

  insert into public.support_invites (email, invited_by)
  values (clean, auth.uid())
  on conflict (email) do update set invited_by = excluded.invited_by, accepted_at = null, user_id = null;
  return 'invited';
end;
$$;
revoke execute on function public.admin_add_support_agent(text) from public, anon;
grant execute on function public.admin_add_support_agent(text) to authenticated;

create or replace function public.support_ticket_after_insert()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  agent record;
  notified int := 0;
begin
  perform set_config('campusos.app_audience', 'business', true);
  for agent in
    select distinct r.user_id from public.user_roles r where r.role = 'support'
  loop
    perform public.notify_user(
      agent.user_id,
      'New ticket #' || new.number
        || case when new.priority in ('high', 'urgent') then ' · ' || new.priority else '' end,
      new.subject,
      '/support-desk/' || new.id
    );
    notified := notified + 1;
  end loop;
  if notified = 0 then
    for agent in
      select distinct r.user_id from public.user_roles r where r.role = 'admin'
    loop
      perform public.notify_user(
        agent.user_id, 'New ticket #' || new.number, new.subject, '/support-desk/' || new.id
      );
    end loop;
  end if;
  perform set_config('campusos.app_audience', '', true);
  return new;
end;
$$;
revoke all on function public.support_ticket_after_insert() from public, anon, authenticated;

create or replace function public.support_ticket_after_update()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status = 'resolved' and old.status <> 'resolved' then
    insert into public.messages (conversation_id, sender_id, message_type, body)
    values (
      new.conversation_id, null, 'system',
      'Ticket #' || new.number || ' was marked as resolved. Reply here if you still need help.'
    );
    if new.audience = 'student' then
      perform set_config('campusos.app_audience', 'student', true);
      perform public.notify_user(
        new.requester_id,
        'Ticket #' || new.number || ' resolved',
        'Tap to view and rate this support chat.',
        '/inbox/' || new.conversation_id
      );
    else
      perform set_config('campusos.app_audience', 'business', true);
      perform public.notify_user(
        new.requester_id,
        'Ticket #' || new.number || ' resolved',
        'Tell us how we did — rate the chat in Help & support.',
        '/support/tickets/' || new.id
      );
    end if;
    perform set_config('campusos.app_audience', '', true);
  end if;
  if new.assigned_to is not null
     and new.assigned_to is distinct from old.assigned_to
     and new.assigned_to is distinct from auth.uid() then
    perform set_config('campusos.app_audience', 'business', true);
    perform public.notify_user(
      new.assigned_to,
      'Ticket #' || new.number || ' assigned to you',
      new.subject,
      '/support-desk/' || new.id
    );
    perform set_config('campusos.app_audience', '', true);
  end if;
  return new;
end;
$$;
revoke all on function public.support_ticket_after_update() from public, anon, authenticated;

create or replace function public.support_message_activity()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  t public.support_tickets;
begin
  if new.sender_id is null then
    return new;
  end if;
  select * into t from public.support_tickets where conversation_id = new.conversation_id;
  if t.id is null then
    return new;
  end if;

  if new.sender_id = t.requester_id then
    update public.support_tickets
    set status = 'open', last_message_at = new.created_at
    where id = t.id;
    if t.assigned_to is not null and t.status <> 'open' then
      perform set_config('campusos.app_audience', 'business', true);
      perform public.notify_user(
        t.assigned_to,
        'Reply on ticket #' || t.number,
        left(coalesce(new.body, ''), 140),
        '/support-desk/' || t.id
      );
      perform set_config('campusos.app_audience', '', true);
    end if;
  elsif public.user_is_support_agent(new.sender_id) then
    update public.support_tickets
    set status = case when status = 'resolved' then status else 'waiting' end,
        first_response_at = coalesce(first_response_at, new.created_at),
        assigned_to = coalesce(assigned_to, new.sender_id),
        last_message_at = new.created_at
    where id = t.id;
  end if;
  return new;
end;
$$;
revoke all on function public.support_message_activity() from public, anon, authenticated;

create or replace function public.notify_support_reply()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  t public.support_tickets;
begin
  if new.sender_id is null or new.message_type <> 'text' then
    return new;
  end if;
  select * into t from public.support_tickets where conversation_id = new.conversation_id;
  if t.id is null or t.requester_id = new.sender_id then
    return new;
  end if;
  if t.audience = 'student' then
    perform set_config('campusos.app_audience', 'student', true);
    perform public.notify_user(
      t.requester_id,
      'CampusOS Support replied · #' || t.number,
      left(coalesce(new.body, ''), 140),
      '/inbox/' || t.conversation_id
    );
  else
    perform set_config('campusos.app_audience', 'business', true);
    perform public.notify_user(
      t.requester_id,
      'CampusOS Support replied · #' || t.number,
      left(coalesce(new.body, ''), 140),
      '/support/tickets/' || t.id
    );
  end if;
  perform set_config('campusos.app_audience', '', true);
  return new;
end;
$$;
revoke all on function public.notify_support_reply() from public, anon, authenticated;

-- 6. Replace deprecated '/billing' notification links with '/payouts', '/plan', '/dashboard'.
create or replace function public.decide_verification(p_request uuid, p_approve boolean, p_note text default null::text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v public.verification_requests;
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  select * into v from public.verification_requests where id = p_request and status = 'pending' for update;
  if v.id is null then raise exception 'Request not found'; end if;
  update public.verification_requests
    set status = case when p_approve then 'approved' else 'rejected' end, note = nullif(trim(p_note), ''), decided_by = auth.uid(), decided_at = now()
    where id = p_request;
  if p_approve then
    update public.business_profiles
      set verification_level = 'cac', cac_verified_at = now(), verification_label = 'CAC verified'
      where id = v.business_id;
  end if;
  perform public.notify_business_team(
    v.business_id,
    case when p_approve then 'Your business is now CAC verified' else 'Verification was not approved' end,
    coalesce(nullif(trim(p_note), ''), case when p_approve then 'A CAC verified badge now shows on your listings.' else 'Check the note and send your documents again.' end),
    '/plan'
  );
end;
$$;
revoke execute on function public.decide_verification(uuid, boolean, text) from public, anon;
grant execute on function public.decide_verification(uuid, boolean, text) to authenticated;

create or replace function public.endorsement_notify()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  school text;
begin
  select coalesce(short_name, name) into school from public.institutions where id = new.institution_id;
  perform public.notify_business_team(new.business_id, 'Endorsed by ' || coalesce(school, 'a school'), 'Students at that school now see a School-approved badge on your listings.', '/dashboard');
  return new;
end;
$$;
revoke all on function public.endorsement_notify() from public, anon, authenticated;

create or replace function public.notify_order_paid()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.notify_business_team(new.business_id,
    'Order paid · ₦' || to_char(new.amount, 'FM999,999,999,990.00'),
    'Added to your balance.', '/payouts');
  return new;
end;
$$;
revoke all on function public.notify_order_paid() from public, anon, authenticated;

create or replace function public.payout_begin(p_business uuid, p_user uuid)
returns payouts
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  biz public.business_profiles;
  bal numeric;
  minimum numeric := public.setting_num('payout_min', 5000);
  p public.payouts;
  ref text := 'pay_' || replace(gen_random_uuid()::text, '-', '');
begin
  select * into biz from public.business_profiles where id = p_business for update;
  if not found or biz.owner_user_id is distinct from p_user then
    raise exception 'Only the owner can withdraw';
  end if;
  if not exists (
    select 1 from public.business_payment_methods m
    where m.business_id = p_business and m.is_verified
  ) then
    raise exception 'Add and verify your bank account first';
  end if;
  if exists (select 1 from public.payouts where business_id = p_business and status in ('requested', 'processing')) then
    raise exception 'A withdrawal is already on its way';
  end if;
  bal := public._business_balance(p_business);
  if bal < minimum then
    raise exception 'You can withdraw once your balance reaches ₦%', minimum;
  end if;
  insert into public.payouts (business_id, requested_by, amount, reference)
  values (p_business, p_user, bal, ref)
  returning * into p;
  insert into public.business_entries (business_id, kind, amount, reference, note)
  values (p_business, 'payout', -bal, 'payout_' || p.id, 'Withdrawal');
  perform public.notify_business_team(p_business,
    'Withdrawal requested · ₦' || to_char(bal, 'FM999,999,999,990.00'),
    'We will tell you when it is sent or if it fails.', '/payouts');
  return p;
end;
$$;
revoke all on function public.payout_begin(uuid, uuid) from public, anon, authenticated;
grant execute on function public.payout_begin(uuid, uuid) to service_role;

create or replace function public.payout_begin_auto(p_business uuid)
returns payouts
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  biz public.business_profiles;
  bal numeric;
  minimum numeric := public.setting_num('auto_payout_min', 1000);
  p public.payouts;
  ref text := 'pay_' || replace(gen_random_uuid()::text, '-', '');
begin
  select * into biz from public.business_profiles where id = p_business and business_type = 'food_vendor' for update;
  if not found then
    raise exception 'Not a food business';
  end if;
  if not exists (select 1 from public.business_payment_methods m where m.business_id = p_business and m.is_verified) then
    raise exception 'No verified bank account';
  end if;
  if exists (select 1 from public.payouts where business_id = p_business and status in ('requested', 'processing')) then
    raise exception 'A withdrawal is already on its way';
  end if;
  bal := public._business_balance(p_business);
  if bal < minimum then
    raise exception 'Balance is below the automatic payout minimum';
  end if;
  insert into public.payouts (business_id, requested_by, amount, reference)
  values (p_business, biz.owner_user_id, bal, ref)
  returning * into p;
  insert into public.business_entries (business_id, kind, amount, reference, note)
  values (p_business, 'payout', -bal, 'payout_' || p.id, 'Daily payout');
  perform public.notify_business_team(p_business,
    'Daily payout started · ₦' || to_char(bal, 'FM999,999,999,990.00'),
    'It is on its way to your bank account.', '/payouts');
  return p;
end;
$$;
revoke all on function public.payout_begin_auto(uuid) from public, anon, authenticated;
grant execute on function public.payout_begin_auto(uuid) to service_role;

create or replace function public.payout_finish(p_reference text, p_status text, p_code text default null::text, p_reason text default null::text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  p public.payouts;
  amt text;
begin
  select * into p from public.payouts where reference = p_reference for update;
  if not found then
    return 'unknown';
  end if;
  if p.status in ('paid', 'failed') then
    return p.status;
  end if;
  amt := '₦' || to_char(p.amount, 'FM999,999,999,990.00');

  if p_status = 'processing' then
    update public.payouts set status = 'processing', transfer_code = coalesce(p_code, transfer_code), updated_at = now() where id = p.id;
    if p.status = 'requested' then
      if p.business_id is not null then
        perform public.notify_business_team(p.business_id, 'Withdrawal on its way · ' || amt, 'Being sent to your bank account.', '/payouts');
      else
        perform public.notify_user(p.user_id, 'Withdrawal on its way · ' || amt, 'Being sent to your bank account.', '/earnings');
      end if;
    end if;
    return 'processing';
  elsif p_status = 'paid' then
    update public.payouts set status = 'paid', transfer_code = coalesce(p_code, transfer_code), updated_at = now() where id = p.id;
    if p.business_id is not null then
      perform public.notify_business_team(p.business_id, 'Withdrawal sent · ' || amt, 'It has been sent to your bank account.', '/payouts');
    else
      perform public.notify_user(p.user_id, 'Withdrawal sent · ' || amt, 'It has been sent to your bank account.', '/earnings');
    end if;
    return 'paid';
  else
    update public.payouts set status = 'failed', failure_reason = left(coalesce(p_reason, 'Transfer failed'), 300), updated_at = now() where id = p.id;
    if p.business_id is not null then
      insert into public.business_entries (business_id, kind, amount, reference, note)
      values (p.business_id, 'payout_reversal', p.amount, 'payout_rev_' || p.id, 'Withdrawal failed, money returned')
      on conflict (reference) do nothing;
      perform public.notify_business_team(p.business_id, 'Withdrawal failed · ' || amt,
        coalesce(left(p_reason, 140), 'The transfer did not go through.') || ' Your balance was restored.', '/payouts');
    else
      insert into public.user_entries (user_id, kind, amount, ref_type, ref_id, reference, note)
      values (p.user_id, 'payout_reversal', p.amount, 'payout', p.id, 'upayout_rev_' || p.id, 'Withdrawal failed, money returned')
      on conflict (reference) do nothing;
      perform public.notify_user(p.user_id, 'Withdrawal failed · ' || amt,
        coalesce(left(p_reason, 140), 'The transfer did not go through.') || ' Your earnings were restored.', '/earnings');
    end if;
    return 'failed';
  end if;
end;
$$;
revoke all on function public.payout_finish(text, text, text, text) from public, anon, authenticated;
grant execute on function public.payout_finish(text, text, text, text) to service_role;
