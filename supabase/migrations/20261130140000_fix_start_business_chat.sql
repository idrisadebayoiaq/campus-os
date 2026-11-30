-- start_business_chat failed with 42702 ("column reference kind is ambiguous"): the local variable `kind`
-- clashed with conversations.kind. Renamed to chat_kind. Behaviour is otherwise unchanged.
create or replace function public.start_business_chat(
  p_business uuid,
  p_kind text default 'order',
  p_subject text default null,
  p_message text default null,
  p_unit uuid default null,
  p_listing uuid default null,
  p_food_order uuid default null
)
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
       and m.body = msg
       and m.created_at >= now() - interval '5 seconds'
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

revoke all on function public.start_business_chat(uuid, text, text, text, uuid, uuid, uuid) from public, anon;
grant execute on function public.start_business_chat(uuid, text, text, text, uuid, uuid, uuid) to authenticated;
