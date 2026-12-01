-- Private chat text encrypted at rest (server-side, NOT end-to-end).
--
-- messages.body of private chats (every conversation kind except 'support', 'ai' and 'assistant',
-- and never message_type 'assistant') is stored as 'enc1:' || base64(iv || aes256-cbc ciphertext ||
-- hmac-sha256) when the platform_settings switch chat_encrypt is true. The key lives in
-- public.internal_secrets (service role only) and is generated here, inside the database.
-- Participants read plain text through the security_invoker view public.messages_readable (or the
-- chat_decrypt() RPC), so RLS (including messages_private_lockdown) still decides who sees a row.
--
-- Rollout: chat_encrypt starts FALSE, so nothing changes until it is turned on. Old app builds read
-- messages.body directly and would show ciphertext, so only turn it on once every client reads
-- messages_readable. Then run chat_encrypt_backfill() to encrypt older rows. To turn it off: set the
-- switch to false and run chat_encrypt_rollback().

insert into public.platform_settings (key, value, description)
values (
  'chat_encrypt',
  'false'::jsonb,
  'Private chats: true = new message text is stored encrypted (support and AI chats stay plain text); false = stored as plain text. Only turn on once every app build reads messages_readable.'
)
on conflict (key) do nothing;

insert into public.internal_secrets (key, value)
select 'chat_encryption_key', encode(extensions.gen_random_bytes(32), 'hex')
on conflict (key) do nothing;

-- Internal: encrypt one body. Owner-only (called by the trigger and the backfill).
create or replace function public._chat_encrypt(p_plain text)
returns text
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_key bytea;
  v_iv bytea;
  v_ct bytea;
begin
  if p_plain is null then
    return null;
  end if;
  select decode(s.value, 'hex') into v_key from public.internal_secrets s where s.key = 'chat_encryption_key';
  if v_key is null or length(v_key) <> 32 then
    raise exception 'Chat encryption key missing';
  end if;
  v_iv := extensions.gen_random_bytes(16);
  v_ct := extensions.encrypt_iv(
    convert_to(p_plain, 'UTF8'),
    extensions.hmac('enc'::bytea, v_key, 'sha256'),
    v_iv,
    'aes-cbc/pad:pkcs'
  );
  return 'enc1:' || replace(
    encode(v_iv || v_ct || extensions.hmac(v_iv || v_ct, extensions.hmac('mac'::bytea, v_key, 'sha256'), 'sha256'), 'base64'),
    E'\n',
    ''
  );
end;
$$;

-- Internal: decrypt one body; null when it is not valid ciphertext for our key. Owner-only.
create or replace function public._chat_try_decrypt(p_body text)
returns text
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_key bytea;
  v_raw bytea;
  v_len integer;
  v_iv bytea;
  v_ct bytea;
begin
  if p_body is null
     or p_body !~ '^enc1:([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' then
    return null;
  end if;
  select decode(s.value, 'hex') into v_key from public.internal_secrets s where s.key = 'chat_encryption_key';
  if v_key is null then
    return null;
  end if;
  v_raw := decode(substr(p_body, 6), 'base64');
  v_len := length(v_raw);
  if v_len < 64 or (v_len - 48) % 16 <> 0 then
    return null;
  end if;
  v_iv := substring(v_raw from 1 for 16);
  v_ct := substring(v_raw from 17 for v_len - 48);
  if extensions.hmac(v_iv || v_ct, extensions.hmac('mac'::bytea, v_key, 'sha256'), 'sha256')
     <> substring(v_raw from v_len - 31 for 32) then
    return null;
  end if;
  return convert_from(
    extensions.decrypt_iv(v_ct, extensions.hmac('enc'::bytea, v_key, 'sha256'), v_iv, 'aes-cbc/pad:pkcs'),
    'UTF8'
  );
exception when others then
  return null;
end;
$$;

revoke all on function public._chat_encrypt(text) from public, anon, authenticated, service_role;
revoke all on function public._chat_try_decrypt(text) from public, anon, authenticated, service_role;

-- Public decrypt helper. Callers only ever hold ciphertext they were allowed to read through RLS.
create or replace function public.chat_decrypt(p_body text)
returns text
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if p_body is null or left(p_body, 5) <> 'enc1:' then
    return p_body;
  end if;
  if auth.uid() is null
     and coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     and session_user = 'authenticator' then
    raise exception 'Sign in first';
  end if;
  return coalesce(public._chat_try_decrypt(p_body), '[unreadable message]');
end;
$$;

revoke all on function public.chat_decrypt(text) from public, anon;
grant execute on function public.chat_decrypt(text) to authenticated, service_role;

-- Every writer (send_message, edit_message, direct inserts, edge functions) goes through this.
create or replace function public.messages_encrypt_body()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_kind text;
begin
  if current_setting('app.chat_crypto', true) = '1' then
    return new;
  end if;
  if new.body is null or new.body = '' or new.message_type = 'assistant' then
    return new;
  end if;
  if not public.setting_bool('chat_encrypt', false) then
    return new;
  end if;
  if left(new.body, 5) = 'enc1:' and public._chat_try_decrypt(new.body) is not null then
    return new;
  end if;
  select c.kind into v_kind from public.conversations c where c.id = new.conversation_id;
  if v_kind is null or v_kind in ('support', 'ai', 'assistant') then
    return new;
  end if;
  new.body := public._chat_encrypt(new.body);
  return new;
end;
$$;

revoke all on function public.messages_encrypt_body() from public, anon, authenticated, service_role;

drop trigger if exists messages_encrypt_body on public.messages;
create trigger messages_encrypt_body
  before insert or update of body on public.messages
  for each row execute function public.messages_encrypt_body();

-- Same columns as messages, body readable. security_invoker keeps the caller's RLS.
create or replace view public.messages_readable
with (security_invoker = true)
as
select
  m.id,
  m.conversation_id,
  m.sender_id,
  public.chat_decrypt(m.body) as body,
  m.created_at,
  m.edited_at,
  m.deleted_at,
  m.message_type,
  m.media_url,
  m.media_duration_ms,
  m.client_id,
  m.reply_to_id,
  m.forwarded
from public.messages m;

revoke all on public.messages_readable from public, anon, authenticated, service_role;
grant select on public.messages_readable to authenticated, service_role;

-- Encrypt older plain-text rows in scope. Returns how many are left. No pushes, notifications or
-- timestamp changes: messages has only AFTER INSERT side-effect triggers, and edited_at is untouched.
create or replace function public.chat_encrypt_backfill(p_batch integer default 500)
returns bigint
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_left bigint;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' and session_user = 'authenticator' then
    raise exception 'Not allowed';
  end if;
  if not public.setting_bool('chat_encrypt', false) then
    raise exception 'Turn chat_encrypt on first';
  end if;
  perform set_config('app.chat_crypto', '1', true);
  with todo as (
    select m.id
      from public.messages m
      join public.conversations c on c.id = m.conversation_id
     where c.kind not in ('support', 'ai', 'assistant')
       and m.message_type <> 'assistant'
       and coalesce(m.body, '') <> ''
       and (left(m.body, 5) <> 'enc1:' or public._chat_try_decrypt(m.body) is null)
     order by m.created_at
     limit greatest(1, least(coalesce(p_batch, 500), 5000))
     for update of m skip locked
  )
  update public.messages m
     set body = public._chat_encrypt(m.body)
    from todo
   where m.id = todo.id;
  perform set_config('app.chat_crypto', '0', true);

  select count(*) into v_left
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
   where c.kind not in ('support', 'ai', 'assistant')
     and m.message_type <> 'assistant'
     and coalesce(m.body, '') <> ''
     and (left(m.body, 5) <> 'enc1:' or public._chat_try_decrypt(m.body) is null);
  return v_left;
end;
$$;

-- Decrypt rows back to plain text (after turning chat_encrypt off). Returns how many are left.
create or replace function public.chat_encrypt_rollback(p_batch integer default 500)
returns bigint
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_left bigint;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' and session_user = 'authenticator' then
    raise exception 'Not allowed';
  end if;
  if public.setting_bool('chat_encrypt', false) then
    raise exception 'Turn chat_encrypt off first';
  end if;
  perform set_config('app.chat_crypto', '1', true);
  with todo as (
    select m.id, public._chat_try_decrypt(m.body) as plain
      from public.messages m
     where left(m.body, 5) = 'enc1:'
       and public._chat_try_decrypt(m.body) is not null
     order by m.created_at
     limit greatest(1, least(coalesce(p_batch, 500), 5000))
     for update of m skip locked
  )
  update public.messages m
     set body = todo.plain
    from todo
   where m.id = todo.id;
  perform set_config('app.chat_crypto', '0', true);

  select count(*) into v_left
    from public.messages m
   where left(m.body, 5) = 'enc1:'
     and public._chat_try_decrypt(m.body) is not null;
  return v_left;
end;
$$;

revoke all on function public.chat_encrypt_backfill(integer) from public, anon, authenticated;
revoke all on function public.chat_encrypt_rollback(integer) from public, anon, authenticated;
grant execute on function public.chat_encrypt_backfill(integer) to service_role;
grant execute on function public.chat_encrypt_rollback(integer) to service_role;

-- send_message / edit_message hand the caller back the plain text they wrote, never ciphertext.
create or replace function public.send_message(p_conversation uuid, p_type text default 'text'::text, p_body text default ''::text, p_attachments jsonb default '[]'::jsonb, p_reply_to uuid default null::uuid, p_client_id uuid default null::uuid, p_forwarded boolean default false)
returns messages
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  m public.messages;
  att jsonb;
  att_kind text;
  v_body text := left(coalesce(p_body, ''), 4000);
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not public.is_conversation_participant(p_conversation) then raise exception 'You are not in this chat'; end if;
  if not public.can_send_in(p_conversation) then raise exception 'Only admins can send messages here'; end if;
  if p_type not in ('text', 'image', 'video', 'audio', 'file', 'location', 'contact') then
    raise exception 'Unsupported message type';
  end if;
  if jsonb_typeof(coalesce(p_attachments, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) > 10 then
    raise exception 'Too many attachments';
  end if;
  if p_type = 'text' and length(trim(v_body)) = 0 then raise exception 'Write a message first'; end if;
  if p_type in ('image', 'video', 'audio', 'file') and jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) = 0 then
    raise exception 'Attach a file first';
  end if;
  if p_reply_to is not null and not exists (
    select 1 from public.messages r where r.id = p_reply_to and r.conversation_id = p_conversation
  ) then raise exception 'The message you replied to is gone'; end if;

  insert into public.messages (conversation_id, sender_id, body, message_type, reply_to_id, forwarded, client_id)
  values (p_conversation, me, v_body, p_type, p_reply_to, coalesce(p_forwarded, false), p_client_id)
  returning * into m;

  for att in select value from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) loop
    att_kind := att ->> 'kind';
    if att_kind is null or att_kind not in ('image', 'video', 'audio', 'file') then
      raise exception 'Unknown attachment type';
    end if;
    if (att ->> 'path') is null or (att ->> 'path') not like (p_conversation::text || '/%') then
      raise exception 'Attachment is not in this chat';
    end if;
    if coalesce((att ->> 'size_bytes')::bigint, 0) > (case when att_kind = 'file' then 26214400 else 52428800 end) then
      raise exception 'That file is too large';
    end if;
    insert into public.message_attachments (message_id, conversation_id, kind, path, name, mime, size_bytes, width, height, duration_ms)
    values (m.id, p_conversation, att_kind, att ->> 'path', left(att ->> 'name', 200), left(att ->> 'mime', 100),
            (att ->> 'size_bytes')::bigint, (att ->> 'width')::int, (att ->> 'height')::int, (att ->> 'duration_ms')::int);
  end loop;
  m.body := v_body;
  return m;
end;
$function$;

create or replace function public.edit_message(p_message uuid, p_body text)
returns messages
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  m public.messages;
  v_body text := left(coalesce(p_body, ''), 4000);
begin
  select * into m from public.messages where id = p_message;
  if m.id is null or m.deleted_at is not null then raise exception 'Message not found'; end if;
  if m.sender_id is distinct from auth.uid() then raise exception 'You can only edit your own messages'; end if;
  if m.message_type not in ('text', 'image', 'video', 'file') then raise exception 'This message cannot be edited'; end if;
  if now() - m.created_at > interval '15 minutes' then raise exception 'You can edit a message for 15 minutes after sending it'; end if;
  if m.message_type = 'text' and length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Write a message first'; end if;
  update public.messages set body = v_body, edited_at = now() where id = p_message returning * into m;
  m.body := v_body;
  return m;
end;
$function$;

-- The "same message sent twice in 5 seconds" guard compares plain text, not ciphertext.
create or replace function public.start_business_chat(p_business uuid, p_kind text default 'order'::text, p_subject text default null::text, p_message text default null::text, p_unit uuid default null::uuid, p_listing uuid default null::uuid, p_food_order uuid default null::uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  biz public.business_profiles;
  conv_id uuid;
  enq_id uuid;
  enq_status text;
  subj text;
  msg text := nullif(left(trim(coalesce(p_message, '')), 2000), '');
  chat_kind text := coalesce(nullif(trim(p_kind), ''), 'order');
  is_new_enquiry boolean := false;
begin
  if me is null then
    raise exception 'Sign in first';
  end if;
  if chat_kind not in ('listing', 'order') then
    raise exception 'Invalid chat kind';
  end if;

  select * into biz from public.business_profiles where id = p_business and is_active;
  if not found then
    raise exception 'Business not found';
  end if;
  if me = biz.owner_user_id
     or exists (select 1 from public.business_members m where m.business_id = p_business and m.user_id = me) then
    raise exception 'Use the business portal inbox to reply to customers';
  end if;

  if p_unit is not null and public.business_of_unit(p_unit) is distinct from p_business then
    raise exception 'Room does not belong to this business';
  end if;
  if p_listing is not null and not exists (
    select 1 from public.marketplace_listings l where l.id = p_listing and l.business_id = p_business
  ) then
    raise exception 'Listing does not belong to this business';
  end if;
  if p_food_order is not null and not exists (
    select 1 from public.food_orders o where o.id = p_food_order and o.business_id = p_business and o.student_id = me
  ) then
    raise exception 'Order not found';
  end if;

  subj := coalesce(nullif(left(trim(coalesce(p_subject, '')), 140), ''), biz.display_name);

  if p_unit is not null then
    select c.id, e.id, e.status
      into conv_id, enq_id, enq_status
      from public.conversations c
      join public.listing_enquiries e on e.id = c.listing_enquiry_id
     where c.business_id = p_business
       and c.created_by = me
       and e.unit_id = p_unit
     order by (e.status = 'open') desc, c.updated_at desc
     limit 1;
  elsif p_listing is not null then
    select c.id, e.id, e.status
      into conv_id, enq_id, enq_status
      from public.conversations c
      join public.listing_enquiries e on e.id = c.listing_enquiry_id
     where c.business_id = p_business
       and c.created_by = me
       and e.marketplace_listing_id = p_listing
     order by (e.status = 'open') desc, c.updated_at desc
     limit 1;
  elsif p_food_order is not null then
    select c.id into conv_id
      from public.conversations c
     where c.business_id = p_business
       and c.created_by = me
       and c.food_order_id = p_food_order
     order by c.updated_at desc
     limit 1;
  else
    select c.id into conv_id
      from public.conversations c
     where c.business_id = p_business
       and c.created_by = me
       and c.kind = chat_kind
       and c.listing_enquiry_id is null
       and c.food_order_id is null
     order by c.updated_at desc
     limit 1;
  end if;

  if (p_unit is not null or p_listing is not null or chat_kind = 'listing') then
    if enq_id is null or enq_status = 'resolved' then
      insert into public.listing_enquiries (
        unit_id, marketplace_listing_id, business_id, student_id, subject, message, status
      )
      values (
        p_unit, p_listing, p_business, me, subj, coalesce(msg, subj), 'open'
      )
      returning id into enq_id;
      is_new_enquiry := true;
    end if;
  end if;

  if conv_id is null then
    insert into public.conversations (
      kind, subject, business_id, listing_enquiry_id, food_order_id, created_by, send_policy
    )
    values (
      chat_kind, subj, p_business, enq_id, p_food_order, me, 'all'
    )
    returning id into conv_id;
  elsif enq_id is not null then
    update public.conversations
       set listing_enquiry_id = enq_id,
           subject = coalesce(nullif(subject, ''), subj),
           updated_at = now()
     where id = conv_id
       and listing_enquiry_id is distinct from enq_id;
  end if;

  insert into public.conversation_participants (conversation_id, user_id, role, archived)
  values (conv_id, me, 'member', false)
  on conflict (conversation_id, user_id) do update set archived = false;

  insert into public.conversation_participants (conversation_id, user_id, role)
  values (conv_id, biz.owner_user_id, 'owner_business')
  on conflict (conversation_id, user_id) do nothing;

  insert into public.conversation_participants (conversation_id, user_id, role)
  select conv_id, m.user_id, 'owner_business'
    from public.business_members m
   where m.business_id = p_business
  on conflict (conversation_id, user_id) do nothing;

  if msg is not null and not exists (
    select 1 from public.messages m
     where m.conversation_id = conv_id
       and m.sender_id = me
       and m.created_at >= now() - interval '5 seconds'
       and public.chat_decrypt(m.body) = msg
  ) then
    insert into public.messages (conversation_id, sender_id, message_type, body)
    values (conv_id, me, 'text', msg);
  end if;

  update public.conversations set updated_at = now() where id = conv_id;

  if is_new_enquiry then
    perform public.notify_business_team(
      p_business,
      'New enquiry',
      left(subj, 120),
      '/listings/enquiries'
    );
  end if;

  return conv_id;
end;
$function$;
