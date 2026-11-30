-- WhatsApp-style chat pushes: stacked per-conversation notification with Reply / Mark as read.
--
-- 1. device_push_tokens.rich_chat: set by NEW app builds only (the ones that registered the
--    background notification task). push-dispatch sends the data-only "rich" payload to those
--    phones and the classic notification payload to everyone else.
-- 2. platform_settings.push_chat_rich: server-side kill switch (true = rich for capable phones,
--    false = everyone gets the classic payload again, instantly, no app rebuild).
-- 3. Reading a chat on one device clears its tray notification on the user's other rich devices.

alter table public.device_push_tokens
  add column if not exists rich_chat boolean not null default false;

-- Replace the 4-arg version: two overloads with defaults would make PostgREST calls ambiguous.
drop function if exists public.register_push_token(text, text, text, text);

create or replace function public.register_push_token(
  p_token text,
  p_platform text default 'android',
  p_device text default null,
  p_app_id text default 'com.campusos.app',
  p_rich_chat boolean default false
)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(trim(p_token), '') = '' then
    return;
  end if;
  delete from public.device_push_tokens where token = p_token and user_id <> auth.uid();
  insert into public.device_push_tokens (user_id, token, platform, device_name, app_id, last_seen_at, rich_chat)
  values (
    auth.uid(), p_token, coalesce(p_platform, 'android'), p_device,
    coalesce(nullif(trim(p_app_id), ''), 'com.campusos.app'), now(), coalesce(p_rich_chat, false)
  )
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        app_id = excluded.app_id,
        device_name = coalesce(excluded.device_name, device_push_tokens.device_name),
        rich_chat = excluded.rich_chat,
        last_seen_at = now();
end;
$$;

revoke all on function public.register_push_token(text, text, text, text, boolean) from public, anon;
grant execute on function public.register_push_token(text, text, text, text, boolean) to authenticated;

insert into public.platform_settings (key, value, description)
values (
  'push_chat_rich',
  'true'::jsonb,
  'Chat pushes: true = WhatsApp-style stacked notification with Reply / Mark as read for phones that support it; false = classic notification for everyone.'
)
on conflict (key) do nothing;

-- Tell the user's other rich devices that a conversation was read, so its notification goes away.
create or replace function public.dispatch_push_read(p_conversation uuid, p_user uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform net.http_post(
    url := 'https://dwdqeapwesrjsvenbwvk.supabase.co/functions/v1/push-dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-token', (select value from public.internal_secrets where key = 'push_token')
    ),
    body := jsonb_build_object('kind', 'read', 'conversation_id', p_conversation, 'user_id', p_user),
    timeout_milliseconds := 10000
  );
exception when others then
  -- Push is best effort; never block the update.
  null;
end;
$$;

revoke all on function public.dispatch_push_read(uuid, uuid) from public, anon, authenticated;

create or replace function public.participants_read_push()
returns trigger
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if new.last_read_at is null or new.last_read_at is not distinct from old.last_read_at then
    return new;
  end if;
  if not public.setting_bool('push_chat_rich', true) then
    return new;
  end if;
  if not exists (
    select 1 from public.device_push_tokens t
     where t.user_id = new.user_id and t.rich_chat
  ) then
    return new;
  end if;
  -- Only when a backlog was read: a message older than 2 s that this user had not read yet.
  -- (A chat that is open marks each live message read within milliseconds; those are skipped.)
  if exists (
    select 1 from public.messages m
     where m.conversation_id = new.conversation_id
       and m.sender_id is distinct from new.user_id
       and m.message_type <> 'system'
       and m.created_at > coalesce(old.last_read_at, '-infinity'::timestamptz)
       and m.created_at <= new.last_read_at
       and m.created_at < now() - interval '2 seconds'
  ) then
    perform public.dispatch_push_read(new.conversation_id, new.user_id);
  end if;
  return new;
end;
$$;

revoke all on function public.participants_read_push() from public, anon, authenticated;

drop trigger if exists participants_read_push on public.conversation_participants;
create trigger participants_read_push
  after update of last_read_at on public.conversation_participants
  for each row execute function public.participants_read_push();
