-- Cover pictures for rooms. Public to read (they are shown in the app), tutors write under their business id.
insert into storage.buckets (id, name, public, file_size_limit)
values ('room-covers', 'room-covers', true, 5242880)
on conflict (id) do nothing;

drop policy if exists "room covers write" on storage.objects;
create policy "room covers write" on storage.objects for insert to authenticated
  with check (bucket_id = 'room-covers'
    and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then public.can_manage_business(((storage.foldername(name))[1])::uuid)
             else false end);

drop policy if exists "room covers delete" on storage.objects;
create policy "room covers delete" on storage.objects for delete to authenticated
  using (bucket_id = 'room-covers'
    and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then public.can_manage_business(((storage.foldername(name))[1])::uuid)
             else false end);
