-- listing_media is shared by properties, menu items and marketplace listings, so property_id can't be required.
alter table public.listing_media alter column property_id drop not null;
alter table public.listing_media drop constraint if exists listing_media_one_parent;
alter table public.listing_media add constraint listing_media_one_parent
  check (num_nonnulls(property_id, menu_item_id, market_listing_id) = 1);
create index if not exists listing_media_market_idx on public.listing_media (market_listing_id) where market_listing_id is not null;
