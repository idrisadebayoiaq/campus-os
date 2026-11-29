-- Managers and staff see student first names on orders, viewings, tenancies and
-- repair requests, not just the business owner.
create or replace function public.student_first_names(p_ids uuid[])
returns table(id uuid, first_name text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select p.id, coalesce(nullif(p.preferred_name, ''), nullif(p.first_name, ''), split_part(p.full_name, ' ', 1))
  from public.profiles p
  where p.id = any (p_ids)
    and (
      public.is_staff()
      or exists (select 1 from public.business_profiles b where b.owner_user_id = auth.uid())
      or exists (select 1 from public.business_members m where m.user_id = auth.uid())
    );
$function$;
