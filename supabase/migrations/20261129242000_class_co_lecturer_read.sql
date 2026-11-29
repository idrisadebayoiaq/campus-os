-- Co-lecturers and TAs can run a class (can_manage_class) but could not read the class row, so the
-- portal class page 404'd for them.
drop policy if exists "classes read" on public.class_offerings;
create policy "classes read" on public.class_offerings for select to authenticated
  using (lecturer_user_id = auth.uid() or public.is_staff() or public.is_school_admin_for(institution_id)
         or public.is_enrolled_in_class(id) or public.can_manage_class(id));
