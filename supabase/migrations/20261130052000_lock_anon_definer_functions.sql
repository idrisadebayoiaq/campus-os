-- Signed-out visitors could call these SECURITY DEFINER functions through the API.
-- Every caller in the apps is signed in, so execute goes to authenticated only.
-- Left open on purpose: public share pages (public_post/profile/room), signup's
-- school_email_domain_allowed, public business stats, and the boolean helpers that
-- RLS policies call (those must stay executable by every role that reads the tables).
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.prosecdef
       and p.proname in (
         'admin_dashboard_stats', 'admin_list_users', 'admin_register_school_authority', 'admin_set_user_role',
         'auto_enroll_student_for_school', 'join_class_by_code', 'lookup_user_id_by_email',
         'publish_class_announcement', 'push_assignment_to_student_tasks', 'reset_transfer_pin',
         'review_lecturer_application', 'set_transfer_pin', 'submit_lecturer_application',
         'sync_class_timetable_to_students', 'unregister_push_token', 'verify_transfer_pin')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;

  -- Trigger functions are never called directly; firing a trigger doesn't check EXECUTE.
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.prosecdef
       and p.prorettype = 'trigger'::regtype
       and has_function_privilege('anon', p.oid, 'EXECUTE')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
