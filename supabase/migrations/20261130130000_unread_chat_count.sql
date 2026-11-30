-- Unread message total for the Chat tab badge (muted, archived and standalone AI/support chats excluded).
create or replace function public.my_unread_message_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(count(*), 0)::integer
  from public.conversation_participants cp
  join public.conversations c on c.id = cp.conversation_id
  join public.messages m on m.conversation_id = cp.conversation_id
  where cp.user_id = auth.uid()
    and coalesce(cp.archived, false) = false
    and coalesce(cp.muted, false) = false
    and c.kind not in ('ai', 'support', 'assistant')
    and m.deleted_at is null
    and m.sender_id is distinct from auth.uid()
    and coalesce(m.message_type, 'text') <> 'system'
    and m.created_at > greatest(
      coalesce(cp.last_read_at, '-infinity'::timestamptz),
      coalesce(cp.cleared_at, '-infinity'::timestamptz)
    );
$$;

revoke all on function public.my_unread_message_count() from public, anon;
grant execute on function public.my_unread_message_count() to authenticated;
