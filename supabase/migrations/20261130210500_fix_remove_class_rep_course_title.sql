CREATE OR REPLACE FUNCTION public.remove_class_rep(p_class uuid, p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cls public.class_offerings%rowtype;
begin
  select * into cls from public.class_offerings where id = p_class;
  if not found then raise exception 'Class not found'; end if;
  if not (public.can_manage_class(p_class) or public.is_school_admin_for(cls.institution_id) or p_user = auth.uid()) then
    raise exception 'Not allowed';
  end if;
  update public.class_staff set status = 'ended'
   where class_id = p_class and user_id = p_user and role in ('class_rep', 'assistant_rep') and status in ('invited', 'active');
  if found and p_user is distinct from auth.uid() then
    perform public._push(
      p_user,
      'Class rep role ended',
      coalesce(nullif(cls.course_code, '') || ' · ', '') || coalesce(cls.course_title, 'Class'),
      '/roles',
      'school'
    );
  end if;
end;
$function$;
