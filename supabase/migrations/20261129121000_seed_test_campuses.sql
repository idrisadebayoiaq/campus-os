-- Test content for the team pilot: 10 schools (starting with Redeemer's University, Ede),
-- each with 10 houses, a restaurant, a barber and other campus businesses, all with photos.
-- Owned by the pilot provider account so orders can be handled in the Portal.
-- Safe to re-run: every row uses a fixed id and "on conflict do nothing".

do $$
declare
  owner uuid := '1fc1b893-af9f-41df-ba3c-45808cbf5644';
  u text := 'https://images.unsplash.com/photo-';
  big text := '?auto=format&fit=crop&w=900&q=70';
  small text := '?auto=format&fit=crop&w=300&q=70';
  hours jsonb := '{"mon":{"open":"08:00","close":"21:00"},"tue":{"open":"08:00","close":"21:00"},"wed":{"open":"08:00","close":"21:00"},"thu":{"open":"08:00","close":"21:00"},"fri":{"open":"08:00","close":"21:00"},"sat":{"open":"09:00","close":"21:00"},"sun":{"open":"12:00","close":"20:00"}}';
  house_imgs text[] := array[
    '1560448204-e02f11c3d0e2','1502672260266-1c1ef2d93688','1522708323590-d24dbb6b0267',
    '1505691938895-1758d7feb511','1493809842364-78817add7ffb','1484154218962-a197022b5858',
    '1554995207-c18c203602cb','1586023492125-27b2c045efd7','1524758631624-e2822e304c36',
    '1631049307264-da0ec9d70304','1595526114035-0d45ed16cfbf','1616594039964-ae9021a400a0',
    '1598928506311-c55ded91a20c','1568605114967-8130f3a36994','1570129477492-45c003edd2be'];
  house_names text[] := array['Royal Gate Self-Contain','Green Court Rooms','Scholars Lodge','Campus Hostel Block','Palm View Apartments','Unity Students Villa','Peace Haven Rooms','Grace Court Hostel','Cedar Heights Self-Con','Sunrise Mini Flats'];
  house_desc text[] := array[
    'Tiled self-contain with prepaid meter, borehole water and a fenced, gated compound.',
    'Single rooms with a shared kitchen, steady water and a night guard.',
    'Furnished flat shared by students, with a living room and fast Wi-Fi.',
    'Clean hostel spaces with 24-hour security, a study room and a generator.',
    'Spacious rooms with wardrobes, POP ceilings and tiled bathrooms.',
    'Quiet compound for students only, with solar backup and CCTV.',
    'Affordable rooms close to the gate. Water runs every day.',
    'Hostel with reading room, laundry area and a caretaker on site.',
    'Newly built self-contain with kitchenette and private toilet.',
    'Mini flats (room and parlour) for students who want more space.'];
  unit_types text[] := array['self_contained','room','shared_apartment','hostel_bed'];
  restaurant_names text[] := array['Mama Put Express','Chop Life Kitchen','Iya Basira Buka','Amala Spot','Sizzlers Grill','Campus Bites','Jollof Republic','Suya Hub & Grill','Item 7 Kitchen','The Food Court'];
  barber_names text[] := array['Kings Cut Barbershop','Fade Masters','Sharp Lines Barbers','Clean Cut Studio','Royal Touch Barbers','Gentleman''s Den','Blade Runner Cuts','Fresh Fade Lounge','Prime Cut Barbershop','Classic Kutz'];
  laundry_names text[] := array['Sparkle Laundry','Fresh Fold Laundry','Clean Wave Laundry','Spin & Fold','Bubbles Laundry Hub','Neat Freak Laundry','Crisp Linen Laundry','Wash Masters','Pure Rinse Laundry','Easy Wash Express'];
  print_names text[] := array['Swift Print Hub','Copy Corner','Print Point','Ink & Paper','Campus Copy Centre','Quick Bind Prints','Paperworks','Page One Prints','Smart Print Plus','The Print Shed'];
  salon_names text[] := array['Glamour Beauty Salon','Crown Hair Studio','Queens Beauty Lounge','Braids & Beyond','Silk Touch Salon','Bella Hair Place','Radiant Beauty Bar','Halo Hair Studio','Divine Touch Salon','Gloss Beauty Salon'];
  tailor_names text[] := array['Stitch Perfect Tailoring','Agbada House','Needle & Thread','Fine Cut Fashion','Classic Stitches','Royal Fabrics Tailor','Sew Smart Studio','Elegance Tailoring','Trendy Threads','Master Tailor Hub'];
  gadget_names text[] := array['Gadget Zone','Phone Doctor','Tech Corner','iFix Hub','Gizmo Store','Volt Gadgets','Smart Plug Store','Byte Shop','Charge Point','Device Hub'];
  mart_names text[] := array['Campus Mini Mart','Daily Needs Store','Fresh Basket Mart','Provision Point','Quick Shop','Corner Mart','Student Supplies','Value Mart','Snack Box Store','Everyday Mart'];
  s record;
  b record;
  it record;
  a text;
  aid uuid;
  bid uuid;
  pid uuid;
  ut text;
  rent numeric;
  i int;
  k int;
begin
  for s in
    select * from (values
      (1, '14433e38-0d7c-4d89-b042-75b3ea4c071c'::uuid, 'run', 'Redeemer''s University', 'Ede', 7.7413385, 4.517568, array['Redeemer''s Gate','Oke-Gada','Ologun','Sekona Road'], 1.0),
      (2, '8b4cbc21-1c72-4050-820d-a3f961017534'::uuid, 'au', 'Adeleke University', 'Ede', 7.7413385, 4.517568, array['Adeleke Gate','Oja Timi','Abere Road','Agip'], 1.0),
      (3, '33d21fe6-2047-4437-ab1a-001f001677ad'::uuid, 'uniosun', 'Osun State University', 'Osogbo', 7.7642801, 4.5453828, array['Ilesa Garage','Oke-Baale','Campus Gate','Ota-Efun'], 0.9),
      (4, '6fa6039c-47fd-4fee-b47a-99b74f9bc75a'::uuid, 'oau', 'Obafemi Awolowo University', 'Ile-Ife', 7.482824, 4.5604451, array['Asherifa','Mayfair','Lagere','Damico'], 1.0),
      (5, '7e77b1eb-c433-44a4-a936-dd03449e445a'::uuid, 'bowen', 'Bowen University', 'Iwo', 7.6466197, 4.1662539, array['Bowen Gate','Oke-Afo','Oluponna Road','Feesu'], 1.0),
      (6, '3894eee5-8031-4454-b9d8-786f7621c79c'::uuid, 'ui', 'University of Ibadan', 'Ibadan', 7.3077565, 3.8732233, array['Agbowo','Bodija','Orogun','Sango'], 1.2),
      (7, '78a2a821-7afd-4687-9947-a213ff394328'::uuid, 'unilag', 'University of Lagos', 'Akoka', 6.5215316, 3.3847379, array['Akoka','Yaba','Bariga','Onike'], 1.8),
      (8, 'b618bf36-e2f0-46e4-b167-c59aca2e3805'::uuid, 'unilorin', 'University of Ilorin', 'Ilorin', 8.4786244, 4.5211081, array['Tanke','Oke-Odo','Fate','Stadium Road'], 0.9),
      (9, '214ad5af-5a04-4c63-9ce8-7446abfda51e'::uuid, 'lautech', 'LAUTECH', 'Ogbomoso', 8.1295348, 4.2488472, array['Under G','Adenike','Stadium','Takie'], 0.85),
      (10, 'ad66e230-43da-4480-977b-6032e93e69d1'::uuid, 'futa', 'FUTA', 'Akure', 7.2466148, 5.2178086, array['South Gate','North Gate','Apatapiti','Ibule'], 0.9)
    ) v(n, campus, slug, school, town, lat, lng, areas, factor)
  loop
    foreach a in array s.areas loop
      insert into public.campus_areas (campus_id, name) values (s.campus, a)
      on conflict (campus_id, name) do nothing;
    end loop;

    -- Housing provider with 10 houses
    bid := md5('seed-housing-' || s.campus)::uuid;
    insert into public.business_profiles (
      id, owner_user_id, business_type, slug, display_name, bio, logo_url, cover_url, campus_id,
      setup_complete, setup_step, is_active, verification_label, verification_level,
      discovery_tags, address_text, lat, lng, policies_accepted_at)
    values (
      bid, owner, 'housing_provider', 'seed-' || s.slug || '-homes', s.town || ' Student Homes',
      'Verified student rooms around ' || s.school || '. Inspections every day.',
      u || house_imgs[1 + s.n % 15] || small, u || house_imgs[1 + (s.n + 4) % 15] || big, s.campus,
      true, 'done', true, 'provider_checked', 'identity',
      array['hostel','self-contain','students'], s.areas[1] || ', ' || s.town, s.lat, s.lng, now())
    on conflict (id) do nothing;

    for i in 1..10 loop
      pid := md5('seed-prop-' || s.campus || '-' || i)::uuid;
      a := s.areas[1 + (i - 1) % array_length(s.areas, 1)];
      select id into aid from public.campus_areas where campus_id = s.campus and name = a;
      insert into public.properties (
        id, business_id, campus_id, area_id, title, description, address_public, address_private,
        lat, lng, verification_label, is_published, availability_checked_at)
      values (
        pid, bid, s.campus, aid, house_names[i] || ', ' || a, house_desc[i], a || ', ' || s.town,
        (10 + i * 7) || ' ' || a || ' Street, ' || s.town,
        s.lat + ((i % 5) - 2) * 0.004, s.lng + ((i / 5) - 1) * 0.005, 'provider_checked', true, now())
      on conflict (id) do nothing;

      for k in 0..2 loop
        insert into public.listing_media (id, property_id, url, sort_order, kind, is_cover)
        values (md5('seed-media-' || pid || '-' || k)::uuid, pid, u || house_imgs[1 + (i * 3 + k + s.n) % 15] || big, k, 'image', k = 0)
        on conflict (id) do nothing;
      end loop;

      for k in 0..(case when i % 3 = 0 then 1 else 0 end) loop
        ut := unit_types[1 + (i + k - 1) % 4];
        rent := round(s.factor * case ut when 'self_contained' then 250000 when 'room' then 150000 when 'shared_apartment' then 130000 else 90000 end
                      * (1 + (i % 4) * 0.08) / 5000) * 5000;
        insert into public.property_units (
          id, property_id, unit_type, title, capacity, furnished, amenities, rent_base,
          fee_agent, fee_agreement, fee_caution, fee_service, rent_period, currency, status, is_published)
        values (
          md5('seed-unit-' || pid || '-' || k)::uuid, pid, ut,
          case ut when 'self_contained' then 'Self-contain' when 'room' then 'Single room' when 'shared_apartment' then 'Shared flat (2 per room)' else 'Hostel bed space' end,
          case ut when 'shared_apartment' then 2 when 'hostel_bed' then 4 else 1 end,
          i % 2 = 0,
          case ut
            when 'self_contained' then array['prepaid meter','borehole water','tiled floor','wardrobe']
            when 'room' then array['shared kitchen','water','security']
            when 'shared_apartment' then array['furnished','Wi-Fi','kitchen','water']
            else array['24h security','study room','generator'] end,
          rent, round(rent * 0.1 / 1000) * 1000, 15000, 30000, 10000, 'year', 'NGN', 'available', true)
        on conflict (id) do nothing;
      end loop;
    end loop;

    -- Restaurant
    bid := md5('seed-food-' || s.campus)::uuid;
    insert into public.business_profiles (
      id, owner_user_id, business_type, slug, display_name, bio, logo_url, cover_url, campus_id, hours,
      setup_complete, setup_step, is_active, verification_label, verification_level, discovery_tags,
      address_text, lat, lng, accepting_orders, policies_accepted_at)
    values (
      bid, owner, 'food_vendor', 'seed-' || s.slug || '-food', restaurant_names[s.n],
      'Hot Nigerian meals, grills and quick bites for ' || s.school || ' students. Delivery to hostels.',
      u || (array['1504674900247-0877df9cc836','1544025162-d76694265947','1512058564366-18510be2db19','1532550907401-a500c9a57435','1626082927389-6cd097cdc6ec'])[1 + s.n % 5] || small,
      u || (array['1414235077428-338989a2e8c0','1559339352-11d035aa65de','1555396273-367ea4eb4db5','1517248135467-4c7edcad34c4'])[1 + s.n % 4] || big,
      s.campus, hours, true, 'done', true, 'provider_checked', 'identity',
      array['restaurant','food','jollof','grills','delivery'], 'Main Gate, ' || s.town, s.lat + 0.002, s.lng + 0.002, true, now())
    on conflict (id) do nothing;

    for it in
      select * from (values
        (1, 'Jollof Rice & Chicken', 'Rice', 2500, '1512058564366-18510be2db19', 15),
        (2, 'Ofada Rice & Ayamase', 'Rice', 3000, '1565557623262-b51c2513a641', 15),
        (3, 'Grilled Chicken', 'Grills', 3500, '1532550907401-a500c9a57435', 20),
        (4, 'Peppered Fried Chicken (2 pcs)', 'Grills', 2800, '1626082927389-6cd097cdc6ec', 15),
        (5, 'Asun Ribs Platter', 'Grills', 4500, '1544025162-d76694265947', 25),
        (6, 'Steak & Chips', 'Grills', 5500, '1600891964092-4316c288032e', 25),
        (7, 'Spicy Noodles & Egg', 'Quick bites', 1500, '1612929633738-8fe44f7ec841', 10),
        (8, 'Classic Smash Burger', 'Quick bites', 3000, '1568901346375-23c9450c58cd', 15),
        (9, 'Pepperoni Pizza (medium)', 'Quick bites', 6000, '1513104890138-7c749659a591', 25),
        (10, 'Chicken & Veg Rice Bowl', 'Healthy', 3200, '1546069901-ba9599a7e63c', 15),
        (11, 'Fresh Fruit Platter', 'Healthy', 2000, '1606787366850-de6330128bfc', 5),
        (12, 'Iced Coffee', 'Drinks', 1500, '1495474472287-4d71bcdd2085', 5)
      ) v(k, name, cat, price, img, prep)
    loop
      insert into public.menu_items (id, business_id, name, description, category, price, prep_minutes, image_url, in_stock, is_published, sort_order)
      values (md5('seed-menu-' || bid || '-' || it.k)::uuid, bid, it.name, null, it.cat,
              round(it.price * greatest(s.factor, 1) / 100) * 100, it.prep, u || it.img || big, true, true, it.k)
      on conflict (id) do nothing;
    end loop;

    insert into public.delivery_zones (id, business_id, label, radius_km, fee, min_order, is_active) values
      (md5('seed-zone-' || bid || '-1')::uuid, bid, 'Campus & hostels', 1.5, 300, 1500, true),
      (md5('seed-zone-' || bid || '-2')::uuid, bid, 'Off-campus (' || s.areas[2] || ', ' || s.areas[3] || ')', 4, 700, 3000, true)
    on conflict (id) do nothing;

    -- Service businesses and stores, each with listings
    for b in
      select * from (values
        ('barber', 'campus_service', barber_names[s.n], 'Clean cuts, fades and shaves. Walk in or book a home service.',
         array['barber','haircut','fade','shave'], '1503951914875-452162b0f3f1', '1585747860715-2ba37e788b70'),
        ('laundry', 'campus_service', laundry_names[s.n], 'Wash, dry, iron and fold. Free pickup from hostels close to campus.',
         array['laundry','wash','ironing','dry clean'], '1517677208171-0bc6725a3e60', '1545173168-9f1947eebb7f'),
        ('print', 'campus_service', print_names[s.n], 'Printing, photocopy, binding and typing for assignments and projects.',
         array['print','photocopy','binding','typing'], '1517336714731-489689fd1ca8', '1593642632559-0c6d3fc62b89'),
        ('salon', 'campus_service', salon_names[s.n], 'Braids, wigs, wash and set, and nails by trained stylists.',
         array['salon','hair','braids','stylist'], '1527799820374-dcf8d9d4a388', '1560066984-138dadb4c035'),
        ('tailor', 'campus_service', tailor_names[s.n], 'Native wear, corporate outfits and quick alterations.',
         array['tailor','sew','fashion','alteration'], '1556905055-8f358a7a47b2', '1489987707025-afc232f7ea0f'),
        ('gadgets', 'marketplace_seller', gadget_names[s.n], 'Phones, laptops, accessories and repairs with warranty.',
         array['phone','laptop','gadgets','repair'], '1511707171634-5f897ff02aa9', '1498049794561-7780e7231661'),
        ('mart', 'marketplace_seller', mart_names[s.n], 'Provisions, snacks, fruits and room essentials at student prices.',
         array['provisions','snacks','groceries','essentials'], '1606787366850-de6330128bfc', '1604908176997-125f25cc6f3d')
      ) v(key, btype, name, bio, tags, logo, cover)
    loop
      bid := md5('seed-' || b.key || '-' || s.campus)::uuid;
      insert into public.business_profiles (
        id, owner_user_id, business_type, slug, display_name, bio, logo_url, cover_url, campus_id, hours,
        setup_complete, setup_step, is_active, verification_label, verification_level, discovery_tags,
        address_text, lat, lng, accepting_orders, policies_accepted_at)
      values (
        bid, owner, b.btype::business_type, 'seed-' || s.slug || '-' || b.key, b.name, b.bio,
        u || b.logo || small, u || b.cover || big, s.campus, hours, true, 'done', true, 'provider_checked', 'identity',
        b.tags, s.areas[1 + s.n % 4] || ', ' || s.town, s.lat - 0.002, s.lng + 0.003, true, now())
      on conflict (id) do nothing;

      for it in
        select * from (values
          ('barber', 1, 'Low cut', 'service', 'services', 1500, '1622286342621-4bd786c2447c', null),
          ('barber', 2, 'Skin fade', 'service', 'services', 2500, '1599351431202-1e0f0137899a', null),
          ('barber', 3, 'Beard trim and shape-up', 'service', 'services', 1000, '1621605815971-fbc98d665033', null),
          ('barber', 4, 'Haircut and dye', 'service', 'services', 3500, '1503951914875-452162b0f3f1', null),
          ('barber', 5, 'Home service haircut', 'service', 'services', 4000, '1585747860715-2ba37e788b70', null),
          ('laundry', 1, 'Wash and fold (one bag)', 'service', 'services', 2500, '1517677208171-0bc6725a3e60', null),
          ('laundry', 2, 'Ironing (10 pieces)', 'service', 'services', 1500, '1545173168-9f1947eebb7f', null),
          ('laundry', 3, 'Duvet and bedsheet wash', 'service', 'services', 3500, '1610557892470-55d9e80c0bce', null),
          ('laundry', 4, 'Room cleaning', 'service', 'services', 5000, '1581578731548-c64695cc6952', null),
          ('print', 1, 'Black and white printing (per page)', 'service', 'print', 50, '1593642632559-0c6d3fc62b89', null),
          ('print', 2, 'Spiral binding', 'service', 'print', 800, '1544947950-fa07a98d237f', null),
          ('print', 3, 'Assignment typing (per page)', 'service', 'print', 300, '1517336714731-489689fd1ca8', null),
          ('print', 4, 'Final year project formatting', 'service', 'print', 5000, '1524758631624-e2822e304c36', null),
          ('salon', 1, 'Knotless braids', 'service', 'services', 8000, '1560066984-138dadb4c035', null),
          ('salon', 2, 'Wash and set', 'service', 'services', 3000, '1527799820374-dcf8d9d4a388', null),
          ('salon', 3, 'Wig installation', 'service', 'services', 5000, '1560066984-138dadb4c035', null),
          ('tailor', 1, 'Native wear sewing', 'service', 'fashion', 12000, '1489987707025-afc232f7ea0f', null),
          ('tailor', 2, 'Trouser alteration', 'service', 'fashion', 1500, '1556905055-8f358a7a47b2', null),
          ('tailor', 3, 'Convocation outfit', 'service', 'fashion', 15000, '1489987707025-afc232f7ea0f', null),
          ('gadgets', 1, 'Wireless earbuds', 'goods', 'electronics', 15000, '1498049794561-7780e7231661', 'new'),
          ('gadgets', 2, 'Used laptop (Core i5, 8GB)', 'goods', 'electronics', 220000, '1517336714731-489689fd1ca8', 'used'),
          ('gadgets', 3, 'Smartphone (64GB)', 'goods', 'electronics', 95000, '1511707171634-5f897ff02aa9', 'used'),
          ('gadgets', 4, 'Phone screen repair', 'service', 'services', 25000, '1511707171634-5f897ff02aa9', null),
          ('mart', 1, 'Fruit pack', 'goods', 'other', 3000, '1606787366850-de6330128bfc', 'new'),
          ('mart', 2, 'Noodles (carton of 40)', 'goods', 'other', 9500, '1612929633738-8fe44f7ec841', 'new'),
          ('mart', 3, 'Provisions starter pack', 'goods', 'other', 12000, '1604908176997-125f25cc6f3d', 'new')
        ) v(key, k, title, kind, cat, price, img, cond)
        where v.key = b.key
      loop
        insert into public.marketplace_listings (
          id, business_id, seller_user_id, campus_id, kind, title, description, price, category,
          condition, image_url, status, is_commercial, expires_at)
        values (
          md5('seed-listing-' || bid || '-' || it.k)::uuid, bid, owner, s.campus, it.kind, it.title,
          b.bio, round(it.price * greatest(s.factor, 1) / 50) * 50, it.cat, it.cond, u || it.img || big,
          'active', true, now() + interval '365 days')
        on conflict (id) do nothing;
      end loop;
    end loop;
  end loop;
end $$;
