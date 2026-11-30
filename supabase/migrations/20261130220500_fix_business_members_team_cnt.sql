-- Fix team_size query in business_public_profile (business_members has no status column).

create or replace function public.business_public_profile(p_business uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  b public.business_profiles%rowtype;
  is_operator boolean;
  v_campus_id uuid;
  v_campus_name text;
  v_campus_city text;
  v_campus_state text;
  v_inst_name text;
  v_inst_short text;
  v_avg_rating numeric;
  v_review_count int := 0;
  v_reply_median numeric;
  v_reply_sample int := 0;
  replied_cnt int := 0;
  team_cnt int := 1;
  menu_cnt int := 0;
  specials_cnt int := 0;
  props_cnt int := 0;
  units_cnt int := 0;
  listings_cnt int := 0;
  rooms_cnt int := 0;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into b from public.business_profiles where id = p_business;
  if not found then return null; end if;

  is_operator := public.can_operate_business(b.id) or public.is_staff();
  if not b.is_active and not is_operator then return null; end if;
  if public.is_blocked_between(me, b.owner_user_id) and not is_operator then return null; end if;

  select c.id, c.name, c.city, c.state, i.name, i.short_name
    into v_campus_id, v_campus_name, v_campus_city, v_campus_state, v_inst_name, v_inst_short
    from public.campuses c
    join public.institutions i on i.id = c.institution_id
   where c.id = b.campus_id;

  select avg_rating, review_count into v_avg_rating, v_review_count
    from public.business_rating_stats(array[b.id]) limit 1;
  select median_minutes, sample into v_reply_median, v_reply_sample
    from public.business_reply_stats(array[b.id]) limit 1;
  select count(*)::int into replied_cnt
    from public.business_reviews br
   where br.business_id = b.id and not br.is_hidden and nullif(trim(br.business_reply), '') is not null;

  select 1 + count(distinct bm.user_id)::int into team_cnt
    from public.business_members bm
   where bm.business_id = b.id and bm.user_id <> b.owner_user_id;

  if b.business_type = 'food_vendor' then
    select count(*)::int into menu_cnt from public.menu_items m where m.business_id = b.id and m.is_published;
    select count(*)::int into specials_cnt from public.promotions pr
     where pr.business_id = b.id and pr.kind = 'special' and pr.is_active
       and pr.starts_at <= now() and pr.ends_at > now();
  elsif b.business_type = 'housing_provider' then
    select count(*)::int into props_cnt from public.properties p where p.business_id = b.id and p.is_published;
    select count(*)::int into units_cnt
      from public.property_units u
      join public.properties p on p.id = u.property_id
     where p.business_id = b.id and p.is_published and u.is_published and u.status = 'available';
  elsif b.business_type = 'tutor' then
    select count(*)::int into rooms_cnt from public.rooms r
     where r.business_id = b.id and r.status in ('published', 'paused');
  else
    select count(*)::int into listings_cnt from public.marketplace_listings ml
     where ml.business_id = b.id and ml.status = 'active'
       and (ml.expires_at is null or ml.expires_at > now());
  end if;

  return jsonb_build_object(
    'id', b.id,
    'slug', b.slug,
    'display_name', b.display_name,
    'business_type', b.business_type::text,
    'bio', b.bio,
    'logo_url', b.logo_url,
    'cover_url', b.cover_url,
    'campus', case when v_campus_id is not null then jsonb_build_object(
      'id', v_campus_id,
      'name', v_campus_name,
      'city', v_campus_city,
      'state', v_campus_state,
      'institution_name', v_inst_name,
      'institution_short_name', v_inst_short
    ) else null end,
    'service_zones', to_jsonb(coalesce(b.service_zones, '{}'::text[])),
    'discovery_tags', to_jsonb(coalesce(b.discovery_tags, '{}'::text[])),
    'address_text', b.address_text,
    'lat', b.lat,
    'lng', b.lng,
    'hours', coalesce(b.hours, '{}'::jsonb),
    'open_now', public.business_open_now(b.id),
    'accepting_orders', b.accepting_orders,
    'phone', case when b.show_phone_public or is_operator then b.phone else null end,
    'whatsapp', case when b.show_whatsapp_public or is_operator then b.whatsapp else null end,
    'email', case when b.show_email_public or is_operator then b.email else null end,
    'show_phone_public', b.show_phone_public,
    'show_whatsapp_public', b.show_whatsapp_public,
    'show_email_public', b.show_email_public,
    'website_url', public._clean_url(b.website_url),
    'social_links', coalesce(b.social_links, '{}'::jsonb),
    'years_operating', b.years_operating,
    'pickup_available', b.pickup_available,
    'delivery_note', b.delivery_note,
    'delivery_zones', case when b.business_type = 'food_vendor' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', dz.id, 'label', dz.label, 'radius_km', dz.radius_km, 'fee', dz.fee, 'min_order', dz.min_order
      ) order by dz.radius_km, dz.fee)
      from public.delivery_zones dz
      where dz.business_id = b.id and dz.is_active
    ), '[]'::jsonb) else '[]'::jsonb end,
    'payment_methods', jsonb_build_object(
      'accepts_card_wallet', public.business_accepts_cards(b.id),
      'cash_on_delivery', (b.business_type = 'food_vendor'),
      'pay_in_escrow', (b.business_type in ('food_vendor', 'marketplace_seller', 'campus_service', 'tutor'))
    ),
    'verification', jsonb_build_object(
      'level', b.verification_level,
      'label', b.verification_label,
      'cac_verified', (b.cac_verified_at is not null),
      'tutor_level', case when b.business_type = 'tutor' then b.tutor_level else null end,
      'endorsed', exists (select 1 from public.school_endorsements se where se.business_id = b.id),
      'endorsements', coalesce((
        select jsonb_agg(jsonb_build_object('school', coalesce(i.short_name, i.name), 'note', se.note))
          from public.school_endorsements se
          join public.institutions i on i.id = se.institution_id
         where se.business_id = b.id
      ), '[]'::jsonb),
      'has_plan', exists (
        select 1 from public.subscription_plans sp
         where sp.business_id = b.id and sp.status = 'active' and (sp.ends_at is null or sp.ends_at > now())
      ),
      'plan_code', (
        select sp.plan_code from public.subscription_plans sp
         where sp.business_id = b.id and sp.status = 'active' and (sp.ends_at is null or sp.ends_at > now())
         order by sp.created_at desc
         limit 1
      )
    ),
    'stats', jsonb_build_object(
      'rating_avg', v_avg_rating,
      'review_count', coalesce(v_review_count, 0),
      'reviews_replied_count', replied_cnt,
      'reply_median_minutes', v_reply_median,
      'reply_sample', coalesce(v_reply_sample, 0),
      'team_size', greatest(1, coalesce(team_cnt, 1)),
      'member_since', b.created_at,
      'menu_count', menu_cnt,
      'specials_count', specials_cnt,
      'properties_count', props_cnt,
      'units_count', units_cnt,
      'listings_count', listings_cnt,
      'rooms_count', rooms_cnt
    ),
    'gallery', coalesce((
      select jsonb_agg(jsonb_build_object('url', g.url, 'kind', g.kind, 'caption', g.caption)
        order by g.is_cover desc, g.sort_order, g.created_at desc)
        from (
          select distinct on (lm.url) lm.url, lm.kind, lm.caption, lm.is_cover, lm.sort_order, lm.created_at
            from public.listing_media lm
            left join public.properties p on p.id = lm.property_id
            left join public.property_units u on u.id = lm.unit_id
            left join public.properties pu on pu.id = u.property_id
            left join public.menu_items mi on mi.id = lm.menu_item_id
            left join public.marketplace_listings ml on ml.id = lm.market_listing_id
           where (p.business_id = b.id and p.is_published)
              or (pu.business_id = b.id and pu.is_published and u.is_published)
              or (mi.business_id = b.id and mi.is_published)
              or (ml.business_id = b.id and ml.status = 'active')
           order by lm.url, lm.is_cover desc, lm.sort_order, lm.created_at desc
           limit 12
        ) g
    ), '[]'::jsonb),
    'tutor_rooms', case when b.business_type = 'tutor' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'slug', r.slug,
        'title', r.title,
        'summary', r.summary,
        'category', r.category,
        'subject', r.subject,
        'billing', r.billing,
        'price', r.price,
        'member_count', r.member_count,
        'capacity', r.capacity,
        'rating_avg', r.rating_avg,
        'rating_count', r.rating_count,
        'cover_url', r.cover_url,
        'status', r.status
      ) order by (r.featured_until is not null and r.featured_until > now()) desc, r.member_count desc, r.created_at desc)
        from (
          select * from public.rooms
           where business_id = b.id and status in ('published', 'paused')
           order by (featured_until is not null and featured_until > now()) desc, member_count desc, created_at desc
           limit 12
        ) r
    ), '[]'::jsonb) else '[]'::jsonb end,
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', br.id,
        'rating', br.rating,
        'comment', br.comment,
        'business_reply', br.business_reply,
        'replied_at', br.replied_at,
        'created_at', br.created_at
      ) order by br.created_at desc)
        from (
          select id, rating, comment, business_reply, replied_at, created_at
            from public.business_reviews
           where business_id = b.id and not is_hidden
           order by created_at desc
           limit 5
        ) br
    ), '[]'::jsonb),
    'setup_complete', b.setup_complete,
    'is_operator', is_operator
  );
end;
$$;
