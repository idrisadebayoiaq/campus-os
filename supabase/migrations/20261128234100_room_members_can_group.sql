-- Let the tutor decide whether students may start their own study groups inside the room.
create or replace function public.set_room_members_can_group(p_room uuid, p_on boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.rooms r where r.id = p_room and (public.can_manage_business(r.business_id) or public.is_staff())) then
    raise exception 'Only the tutor can change this';
  end if;
  update public.rooms set members_can_group = coalesce(p_on, false) where id = p_room;
end;
$$;

revoke all on function public.set_room_members_can_group(uuid, boolean) from public, anon;
grant execute on function public.set_room_members_can_group(uuid, boolean) to authenticated, service_role;
