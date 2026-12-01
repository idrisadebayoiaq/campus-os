-- Chat privacy lockdown.
-- Private chats (direct, group, class, room, business) can only be read by the people in them
-- (and by the business team for business chats). Admins, moderators and support agents can only
-- read SUPPORT conversations. These RESTRICTIVE policies are ANDed with every other policy, so a
-- permissive policy added later can never open private chats to staff by accident.

drop policy if exists messages_private_lockdown on public.messages;
create policy messages_private_lockdown on public.messages
  as restrictive for select to authenticated
  using (
    public.is_conversation_participant(conversation_id)
    or public.can_operate_business(public.business_of_conversation(conversation_id))
    or (public.is_support_agent() and public.is_support_conversation(conversation_id))
  );

drop policy if exists conversations_private_lockdown on public.conversations;
create policy conversations_private_lockdown on public.conversations
  as restrictive for select to authenticated
  using (
    public.is_conversation_participant(id)
    or created_by = auth.uid()
    or (business_id is not null and public.can_operate_business(business_id))
    or (kind = 'support' and public.is_support_agent())
  );

-- Regression guard: staff must never gain read access to private chats through RLS.
create or replace function public.chat_privacy_selfcheck()
returns table (policy_name text, ok boolean)
language sql stable security definer set search_path = public as $$
  select 'messages_private_lockdown'::text,
         exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'messages'
                 and policyname = 'messages_private_lockdown' and permissive = 'RESTRICTIVE')
  union all
  select 'conversations_private_lockdown'::text,
         exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'conversations'
                 and policyname = 'conversations_private_lockdown' and permissive = 'RESTRICTIVE');
$$;
revoke all on function public.chat_privacy_selfcheck() from public, anon, authenticated;
