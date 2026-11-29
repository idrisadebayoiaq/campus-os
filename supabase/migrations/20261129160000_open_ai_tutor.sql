-- One round-trip for the AI tutor screen: finds (or repairs/creates) the student's tutor
-- chat and returns its recent messages and settings, so the screen opens without a chain
-- of client queries.

create or replace function public.open_ai_tutor(p_limit int default 60)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.ai_companion_profiles;
  v_conv uuid;
  v_cleared timestamptz;
begin
  if v_uid is null then
    raise exception 'Sign in to use the AI tutor.';
  end if;

  select * into v_profile from public.ai_companion_profiles where user_id = v_uid;

  if v_profile.id is not null
     and exists (select 1 from public.conversations c where c.id = v_profile.conversation_id and c.kind = 'ai') then
    v_conv := v_profile.conversation_id;
  else
    insert into public.conversations (kind, subject, created_by)
    values ('ai', 'CampusOS Tutor', v_uid)
    returning id into v_conv;
    if v_profile.id is null then
      insert into public.ai_companion_profiles (user_id, conversation_id)
      values (v_uid, v_conv)
      on conflict (user_id) do update set conversation_id = excluded.conversation_id, updated_at = now()
      returning * into v_profile;
    else
      update public.ai_companion_profiles
        set conversation_id = v_conv, updated_at = now()
        where id = v_profile.id
        returning * into v_profile;
    end if;
  end if;

  insert into public.conversation_participants (conversation_id, user_id, role, last_read_at)
  values (v_conv, v_uid, 'member', now())
  on conflict (conversation_id, user_id)
    do update set archived = false, last_read_at = now()
  returning cleared_at into v_cleared;

  return jsonb_build_object(
    'conversation_id', v_conv,
    'display_name', v_profile.display_name,
    'avatar_url', v_profile.avatar_url,
    'reply_mode', v_profile.reply_mode,
    'speech_rate', v_profile.speech_rate,
    'messages', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.created_at)
      from (
        select id, conversation_id, body, sender_id, created_at, message_type, media_url
        from public.messages
        where conversation_id = v_conv
          and deleted_at is null
          and message_type <> 'system'
          and (v_cleared is null or created_at > v_cleared)
        order by created_at desc
        limit greatest(1, least(coalesce(p_limit, 60), 200))
      ) m
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.open_ai_tutor(int) from public, anon;
grant execute on function public.open_ai_tutor(int) to authenticated;
