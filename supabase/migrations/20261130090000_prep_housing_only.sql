-- Exam-prep students only get housing (near their target school) until they're admitted.
-- Marketplace buying, selling and item enquiries are blocked on the server too. Food is already blocked.

create or replace function public.block_marketplace_for_exam_prep()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  who uuid;
begin
  if tg_table_name = 'market_orders' then
    who := new.buyer_id;
  elsif tg_table_name = 'marketplace_listings' then
    if new.business_id is not null then
      return new;
    end if;
    who := new.seller_user_id;
  elsif tg_table_name = 'listing_enquiries' then
    if new.marketplace_listing_id is null then
      return new;
    end if;
    who := new.student_id;
  end if;

  if who is not null and public.student_kind(who) = 'exam_prep' then
    raise exception 'The marketplace opens once you are admitted. Housing near your target school is available now.';
  end if;
  return new;
end;
$$;

revoke execute on function public.block_marketplace_for_exam_prep() from public, anon, authenticated;

drop trigger if exists block_marketplace_for_exam_prep on public.market_orders;
create trigger block_marketplace_for_exam_prep
  before insert on public.market_orders
  for each row execute function public.block_marketplace_for_exam_prep();

drop trigger if exists block_marketplace_for_exam_prep on public.marketplace_listings;
create trigger block_marketplace_for_exam_prep
  before insert on public.marketplace_listings
  for each row execute function public.block_marketplace_for_exam_prep();

drop trigger if exists block_marketplace_for_exam_prep on public.listing_enquiries;
create trigger block_marketplace_for_exam_prep
  before insert on public.listing_enquiries
  for each row execute function public.block_marketplace_for_exam_prep();
