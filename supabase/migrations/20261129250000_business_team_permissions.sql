-- Business team roles, applied the same way in RLS, RPCs and the portal:
--   owner   : everything, including money out (balance, payouts, bank account), plan and team.
--   manager : runs the business day to day (listings, units, menu, viewings, tenancies,
--             maintenance, orders, chats, review replies, reports, insights) but not money out,
--             plan or team.
--   staff   : orders, chats/enquiries and viewings only.
-- can_operate_business() = any team member, can_manage_business() = owner or manager,
-- is_business_owner() = owner. Platform staff (is_staff()) pass all three.

create or replace function public.business_role(p_business uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_business is null or auth.uid() is null then null
    when exists (select 1 from public.business_profiles b where b.id = p_business and b.owner_user_id = auth.uid()) then 'owner'
    else (select m.role from public.business_members m where m.business_id = p_business and m.user_id = auth.uid())
  end;
$$;

create or replace function public.is_business_owner(p_business uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_business is not null and (
    exists (select 1 from public.business_profiles b where b.id = p_business and b.owner_user_id = auth.uid())
    or public.is_staff()
  );
$$;

grant execute on function public.business_role(uuid) to authenticated;
grant execute on function public.is_business_owner(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Team RPCs
-- ---------------------------------------------------------------------------

-- A member may leave a team; only the owner can remove other people or cancel invites.
create or replace function public.remove_business_member(p_business uuid, p_user uuid default null, p_email text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  if not public.is_business_owner(p_business) then
    if p_user is distinct from auth.uid() or p_email is not null then
      raise exception 'Only the owner can manage the team';
    end if;
  end if;
  if p_user is not null then
    delete from public.business_members where business_id = p_business and user_id = p_user;
  end if;
  if p_email is not null then
    delete from public.business_member_invites where business_id = p_business and email = lower(trim(p_email));
  end if;
end;
$$;

-- Notifications follow the same rules: money alerts go to the owner, management alerts to
-- owner + managers, and order / viewing / enquiry / chat alerts to the whole team.
create or replace function public.notify_business_team(p_business uuid, p_title text, p_body text, p_link text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
  need text := case
    when p_link ~ '^/(billing|payouts|plan|premium|earnings|team)' then 'owner'
    when p_link is null or p_link ~ '^/(listings/(orders|inspections|enquiries|market-orders)|inbox|dashboard|support)' then 'staff'
    else 'manager'
  end;
begin
  perform set_config('campusos.app_audience', 'business', true);
  for uid in
    select b.owner_user_id from public.business_profiles b where b.id = p_business
    union
    select m.user_id from public.business_members m
     where m.business_id = p_business
       and (need = 'staff' or (need = 'manager' and m.role = 'manager'))
  loop
    perform public.notify_user(uid, p_title, p_body, p_link);
  end loop;
  perform set_config('campusos.app_audience', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Money: owner only
-- ---------------------------------------------------------------------------

create or replace function public.business_balance(p_business uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_business_owner(p_business) then
    raise exception 'Only the owner can see the balance';
  end if;
  return public._business_balance(p_business);
end;
$$;

create or replace function public.business_pending(p_business uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case when public.is_business_owner(p_business) then
    coalesce((
      select sum(f.total - coalesce(f.commission, 0))
        from public.food_orders f
       where f.business_id = p_business and f.payment_method = 'wallet' and f.payment_status = 'paid'
         and f.status in ('placed', 'accepted', 'preparing', 'ready')
    ), 0)
    + coalesce((
      select sum(m.amount - round(m.amount * m.commission_pct / 100, 2))
        from public.market_orders m
       where m.seller_business_id = p_business
         and m.status in ('awaiting_seller', 'accepted', 'seller_confirmed', 'disputed')
    ), 0)
    + coalesce((
      select sum(rp.amount - round(rp.amount * public.setting_num('room_share_pct', 0) / 100, 2))
        from public.room_payments rp
       where rp.business_id = p_business and rp.status = 'pending'
    ), 0)
  else 0 end;
$$;

drop policy if exists "Managers read payouts" on public.payouts;
drop policy if exists "Owners read payouts" on public.payouts;
create policy "Owners read payouts" on public.payouts
  for select to authenticated
  using (public.is_business_owner(business_id));

drop policy if exists "Managers read entries" on public.business_entries;
drop policy if exists "Owners read entries" on public.business_entries;
create policy "Owners read entries" on public.business_entries
  for select to authenticated
  using (public.is_business_owner(business_id));

-- ---------------------------------------------------------------------------
-- Day-to-day management: owner + manager
-- ---------------------------------------------------------------------------

create or replace function public.business_reports(p_business uuid)
returns table(id uuid, entity_type text, entity_id uuid, reason text, details text, evidence_urls text[], status text, business_response text, business_responded_at timestamp with time zone, resolution text, resolved_at timestamp with time zone, created_at timestamp with time zone)
language sql
stable
security definer
set search_path = public
as $$
  select r.id, r.entity_type, r.entity_id, r.reason, r.details, r.evidence_urls, r.status,
         r.business_response, r.business_responded_at, r.resolution, r.resolved_at, r.created_at
  from public.reports r
  where r.business_id = p_business and public.can_manage_business(p_business)
  order by r.created_at desc;
$$;

create or replace function public.reply_to_review(p_review uuid, p_reply text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  biz uuid;
  who uuid;
begin
  select business_id, student_id into biz, who from public.business_reviews where id = p_review;
  if biz is null or not public.can_manage_business(biz) then
    raise exception 'Only the owner or a manager can reply to reviews';
  end if;
  update public.business_reviews
    set business_reply = nullif(trim(p_reply), ''),
        replied_at = case when nullif(trim(p_reply), '') is null then null else now() end,
        replied_by = auth.uid()
    where id = p_review;
  if nullif(trim(p_reply), '') is not null then
    perform public.notify_user(who, 'A business replied to your review', left(trim(p_reply), 120), null);
  end if;
end;
$$;

create or replace function public.set_tenancy_checklist(p_tenancy uuid, p_checklist jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.tenancies;
begin
  select * into t from public.tenancies where id = p_tenancy;
  if t.id is null or not (t.student_id = auth.uid() or public.can_manage_business(t.business_id)) then
    raise exception 'Not allowed';
  end if;
  if jsonb_typeof(p_checklist) <> 'array' or jsonb_array_length(p_checklist) > 20 then
    raise exception 'Invalid checklist';
  end if;
  update public.tenancies set checklist = p_checklist where id = p_tenancy;
end;
$$;

-- Viewings are staff work too: anyone on the team can move a viewing to another slot.
create or replace function public.reschedule_inspection(p_request uuid, p_slot uuid, p_note text default null)
returns public.inspection_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  req public.inspection_requests;
  slot public.inspection_slots;
  prop uuid;
  taken integer;
begin
  select r.* into req from public.inspection_requests r
  where r.id = p_request and public.can_operate_business(public.business_of_unit(r.unit_id));
  if not found then
    raise exception 'Request not found';
  end if;
  select * into slot from public.inspection_slots where id = p_slot;
  select property_id into prop from public.property_units where id = req.unit_id;
  if slot.id is null or slot.property_id is distinct from prop or slot.starts_at <= now() then
    raise exception 'Pick an upcoming time slot for this property';
  end if;
  select count(*) into taken from public.inspection_requests r
  where r.slot_id = slot.id and r.id <> req.id and r.status in ('requested', 'accepted', 'rescheduled');
  if taken >= slot.capacity then
    raise exception 'That time is full';
  end if;
  update public.inspection_requests
  set slot_id = slot.id,
      preferred_at = slot.starts_at,
      status = 'rescheduled',
      provider_note = coalesce(nullif(trim(p_note), ''), 'New time: ' || to_char(slot.starts_at at time zone 'Africa/Lagos', 'Dy DD Mon, HH24:MI'))
  where id = req.id
  returning * into req;
  return req;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS on listings: the whole team can read, owner + manager can change.
-- ---------------------------------------------------------------------------

drop policy if exists "Public read published properties" on public.properties;
drop policy if exists "Owners insert properties" on public.properties;
drop policy if exists "Owners update properties" on public.properties;
drop policy if exists "Owners delete properties" on public.properties;
drop policy if exists "Read properties" on public.properties;
drop policy if exists "Managers insert properties" on public.properties;
drop policy if exists "Managers update properties" on public.properties;

create policy "Read properties" on public.properties
  for select
  using (is_published = true or public.is_staff() or public.can_operate_business(business_id));

create policy "Managers insert properties" on public.properties
  for insert to authenticated
  with check (
    public.can_manage_business(business_id)
    and exists (select 1 from public.business_profiles b where b.id = business_id and b.setup_complete = true)
  );

create policy "Managers update properties" on public.properties
  for update to authenticated
  using (public.can_manage_business(business_id))
  with check (public.can_manage_business(business_id));

create policy "Owners delete properties" on public.properties
  for delete to authenticated
  using (public.is_business_owner(business_id));

drop policy if exists "Public read published units" on public.property_units;
drop policy if exists "Owners manage units" on public.property_units;
drop policy if exists "Read units" on public.property_units;
drop policy if exists "Managers manage units" on public.property_units;

create policy "Read units" on public.property_units
  for select
  using (
    (is_published = true and exists (select 1 from public.properties p where p.id = property_id and p.is_published = true))
    or public.is_staff()
    or exists (select 1 from public.properties p where p.id = property_id and public.can_operate_business(p.business_id))
  );

create policy "Managers manage units" on public.property_units
  for all to authenticated
  using (exists (select 1 from public.properties p where p.id = property_id and public.can_manage_business(p.business_id)))
  with check (exists (select 1 from public.properties p where p.id = property_id and public.can_manage_business(p.business_id)));

drop policy if exists "Owners manage listing media" on public.listing_media;
drop policy if exists "Managers manage listing media" on public.listing_media;
create policy "Managers manage listing media" on public.listing_media
  for all to authenticated
  using (
    public.is_staff()
    or exists (select 1 from public.properties p where p.id = listing_media.property_id and public.can_manage_business(p.business_id))
    or exists (select 1 from public.menu_items m where m.id = listing_media.menu_item_id and public.can_manage_business(m.business_id))
    or exists (
      select 1 from public.marketplace_listings l
      where l.id = listing_media.market_listing_id
        and (l.seller_user_id = auth.uid() or (l.business_id is not null and public.can_manage_business(l.business_id)))
    )
  )
  with check (
    public.is_staff()
    or exists (select 1 from public.properties p where p.id = listing_media.property_id and public.can_manage_business(p.business_id))
    or exists (select 1 from public.menu_items m where m.id = listing_media.menu_item_id and public.can_manage_business(m.business_id))
    or exists (
      select 1 from public.marketplace_listings l
      where l.id = listing_media.market_listing_id
        and (l.seller_user_id = auth.uid() or (l.business_id is not null and public.can_manage_business(l.business_id)))
    )
  );

drop policy if exists "Public read active marketplace" on public.marketplace_listings;
create policy "Public read active marketplace" on public.marketplace_listings
  for select
  using (
    status = 'active'::marketplace_item_status
    or seller_user_id = auth.uid()
    or public.is_staff()
    or (business_id is not null and public.can_operate_business(business_id))
  );

drop policy if exists "Sellers manage marketplace" on public.marketplace_listings;
create policy "Sellers manage marketplace" on public.marketplace_listings
  for all to authenticated
  using (
    seller_user_id = auth.uid()
    or public.is_staff()
    or (business_id is not null and public.can_manage_business(business_id))
  )
  with check (
    seller_user_id = auth.uid()
    or public.is_staff()
    or (business_id is not null and public.can_manage_business(business_id))
  );

-- Tenancies and rent receipts are management work, not staff work.
drop policy if exists "Parties read tenancies" on public.tenancies;
create policy "Parties read tenancies" on public.tenancies
  for select to authenticated
  using (student_id = auth.uid() or public.can_manage_business(business_id));

drop policy if exists "Parties read receipts" on public.rent_receipts;
create policy "Parties read receipts" on public.rent_receipts
  for select to authenticated
  using (exists (
    select 1 from public.tenancies t
    where t.id = rent_receipts.tenancy_id
      and (t.student_id = auth.uid() or public.can_manage_business(t.business_id))
  ));
