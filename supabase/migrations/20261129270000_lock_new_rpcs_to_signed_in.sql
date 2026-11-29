-- New RPCs are for signed-in people only. Functions are executable by everyone
-- (including signed-out visitors) unless that is revoked, so do it for this batch.

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'group_info', 'groups_in_common', 'group_update', 'group_add_members', 'group_set_admin',
         'group_remove_member', 'leave_group', 'conversation_live_call',
         'raise_maintenance_request', 'update_maintenance_request', 'cancel_maintenance_request',
         'submit_tenancy_review', 'class_join_requests', 'respond_class_join', 'is_call_participant'
       )
  loop
    execute format('revoke all on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated, service_role', r.sig);
  end loop;

  -- Trigger functions run from their triggers; nobody needs to call them directly.
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('trg_call_invite', 'trg_call_missed', 'trg_call_missed_person')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
  end loop;
end $$;
