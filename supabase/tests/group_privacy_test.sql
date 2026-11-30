-- Rolled-back test for the group privacy RPCs. Run via execute_sql; it always ends with
-- `raise exception 'RESULT ...'` so nothing is persisted.
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  d uuid := gen_random_uuid(); e uuid := gen_random_uuid();
  g uuid; out text[] := '{}'; r text; n int; j jsonb; rq uuid; st text; err text;
  u uuid;
begin
  foreach u in array array[a, b, c, d, e] loop
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            u || '@t.test', jsonb_build_object('first_name', 'U' || left(u::text, 4), 'account_type', 'student'), now(), now());
  end loop;
  -- levels: a=200, b=200, c=100, d=exam_prep (no level), e=no student profile level
  insert into public.student_profiles (user_id, academic_level, kind) values (a, '200', 'enrolled')
    on conflict (user_id) do update set academic_level = '200', kind = 'enrolled';
  insert into public.student_profiles (user_id, academic_level, kind) values (b, '200 Level', 'enrolled')
    on conflict (user_id) do update set academic_level = '200 Level', kind = 'enrolled';
  insert into public.student_profiles (user_id, academic_level, kind) values (c, '100', 'enrolled')
    on conflict (user_id) do update set academic_level = '100', kind = 'enrolled';
  delete from public.student_profiles where user_id = d;
  insert into public.student_profiles (user_id, academic_level, kind) values (d, null, 'exam_prep');

  -- group made by a (default private/request/any)
  insert into public.conversations (kind, subject, created_by) values ('group', 'Test group', a) returning id into g;
  insert into public.conversation_participants (conversation_id, user_id, role) values (g, a, 'admin');

  perform pg_temp.as_user(e);
  select count(*) into n from public.discover_groups(null, 50) x where x.id = g;
  out := out || ('1 private hidden from discover: ' || (n = 0));
  begin perform public.join_group(g, null); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('2 join private: ' || err);

  perform pg_temp.as_user(a);
  perform public.set_group_privacy(g, 'public', 'request', array['200']);

  perform pg_temp.as_user(e);
  select x.my_status into st from public.discover_groups('test', 50) x where x.id = g;
  out := out || ('3 no-level status: ' || coalesce(st, 'NOT FOUND'));
  begin perform public.join_group(g, null); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('4 no-level join: ' || err);

  perform pg_temp.as_user(d);
  begin perform public.join_group(g, null); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('5 exam_prep join: ' || err);

  perform pg_temp.as_user(c);
  select x.my_status into st from public.discover_groups(null, 50) x where x.id = g;
  out := out || ('6 100-level status: ' || st);
  begin perform public.join_group(g, null); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('7 100-level join: ' || err);

  perform pg_temp.as_user(b);
  select x.my_status into st from public.discover_groups(null, 50) x where x.id = g;
  out := out || ('8 200-level status: ' || st);
  r := public.join_group(g, 'hi, same course');
  out := out || ('9 200-level join -> ' || r);
  r := public.join_group(g, null);
  out := out || ('10 repeat join -> ' || r);
  select x.my_status into st from public.discover_groups(null, 50) x where x.id = g;
  out := out || ('11 status after: ' || st);
  begin perform public.group_join_requests_for(g); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('12 member non-admin list requests: ' || err);

  reset role;
  select count(*) into n from public.notifications where user_id = a and title = 'Join request';
  out := out || ('13 admin notified: ' || n);

  perform pg_temp.as_user(a);
  select count(*) into n from public.group_join_requests_for(g);
  out := out || ('14 admin sees requests: ' || n);
  j := public.group_info(g);
  out := out || ('15 group_info: vis=' || (j->>'visibility') || ' mode=' || (j->>'join_mode') || ' levels=' || (j->>'allowed_levels') || ' pending=' || (j->>'pending_requests'));
  select r2.id into rq from public.group_join_requests_for(g) r2 limit 1;
  perform public.respond_group_join(rq, true);
  out := out || ('16 approved; b member: ' || exists (select 1 from public.conversation_participants where conversation_id = g and user_id = b));
  begin perform public.respond_group_join(rq, true); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('17 double respond: ' || err);

  reset role;
  select count(*) into n from public.notifications where user_id = b and title = 'Request approved';
  out := out || ('18 requester notified: ' || n);
  select count(*) into n from public.messages where conversation_id = g and message_type = 'system' and body like '% joined';
  out := out || ('19 system joined msgs: ' || n);

  -- member b: cannot flip privacy directly or via RPC, cannot make self admin
  perform pg_temp.as_user(b);
  begin update public.conversations set visibility = 'private' where id = g; err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('20 member direct update visibility: ' || err);
  begin perform public.set_group_privacy(g, 'private', null, null); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('21 member set_group_privacy: ' || err);
  begin update public.conversation_participants set role = 'admin' where conversation_id = g and user_id = b; err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('22 member self-promote: ' || err);

  -- direct self-insert into a conversation is blocked for groups
  perform pg_temp.as_user(c);
  begin insert into public.conversation_participants (conversation_id, user_id, role) values (g, c, 'member'); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('23 direct self-insert into group: ' || err);

  -- admin add bypasses level
  perform pg_temp.as_user(a);
  n := public.group_add_members(g, array[c]);
  out := out || ('24 admin added 100-level c: ' || n);

  -- open mode + any level: exam prep joins directly
  perform public.set_group_privacy(g, null, 'open', array[]::text[]);
  perform pg_temp.as_user(d);
  select x.my_status into st from public.discover_groups(null, 50) x where x.id = g;
  out := out || ('25 open status: ' || st);
  r := public.join_group(g, null);
  out := out || ('26 open join -> ' || r);

  -- request flow decline + cancel
  perform pg_temp.as_user(a);
  perform public.set_group_privacy(g, null, 'request', null);
  perform pg_temp.as_user(e);
  r := public.join_group(g, null);
  perform public.cancel_group_join(g);
  select x.my_status into st from public.discover_groups(null, 50) x where x.id = g;
  out := out || ('27 e request then cancel -> ' || r || ' / ' || st);
  r := public.join_group(g, 'again');
  perform pg_temp.as_user(a);
  select r2.id into rq from public.group_join_requests_for(g) r2 limit 1;
  perform public.respond_group_join(rq, false);
  reset role;
  select count(*) into n from public.notifications where user_id = e and title = 'Request declined';
  out := out || ('28 declined; e notified: ' || n || '; e member: ' ||
    exists (select 1 from public.conversation_participants where conversation_id = g and user_id = e));

  -- private again cancels pending and hides
  perform pg_temp.as_user(e);
  r := public.join_group(g, null);
  perform pg_temp.as_user(a);
  perform public.set_group_privacy(g, 'private', null, null);
  reset role;
  select count(*) into n from public.group_join_requests where conversation_id = g and status = 'pending';
  out := out || ('29 pending after private: ' || n);
  perform pg_temp.as_user(e);
  select count(*) into n from public.discover_groups(null, 50) x where x.id = g;
  out := out || ('30 hidden again: ' || (n = 0));
  select count(*) into n from public.conversations where id = g;
  out := out || ('31 e cannot select conversation via RLS: ' || (n = 0));

  -- bad input
  perform pg_temp.as_user(a);
  begin perform public.set_group_privacy(g, 'secret', null, null); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('32 bad visibility: ' || err);
  begin perform public.set_group_privacy(g, null, null, array['999']); err := 'NO ERROR'; exception when others then err := sqlerrm; end;
  out := out || ('33 bad level: ' || err);

  raise exception 'RESULT %', array_to_string(out, E'\n');
end $$;
