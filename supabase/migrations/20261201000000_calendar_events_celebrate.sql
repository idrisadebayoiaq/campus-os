-- Events a student adds on the Calendar screen now also trigger the celebration popup (and the 07:30 push)
-- on the day they start. The celebration row is kept in step with the event (edit date/title, delete).
create or replace function public.sync_calendar_event_celebration()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    delete from public.celebrations where auto_key = 'cal:' || old.id::text;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.user_id is not null and new.source = 'personal' then
    insert into public.celebrations (user_id, kind, title, theme, event_date, yearly, created_by, created_by_role, auto_key)
    values (new.user_id, 'custom', left(new.title, 60), 'stars', new.starts_at, false, new.user_id, 'self', 'cal:' || new.id::text);
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function public.sync_calendar_event_celebration() from public, anon, authenticated;

drop trigger if exists calendar_event_celebration on public.academic_calendar_events;
create trigger calendar_event_celebration
after insert or update of title, starts_at, user_id, source or delete on public.academic_calendar_events
for each row execute function public.sync_calendar_event_celebration();

-- Existing personal events.
insert into public.celebrations (user_id, kind, title, theme, event_date, yearly, created_by, created_by_role, auto_key)
select e.user_id, 'custom', left(e.title, 60), 'stars', e.starts_at, false, e.user_id, 'self', 'cal:' || e.id::text
from public.academic_calendar_events e
where e.user_id is not null and e.source = 'personal'
  and not exists (select 1 from public.celebrations c where c.auto_key = 'cal:' || e.id::text);
