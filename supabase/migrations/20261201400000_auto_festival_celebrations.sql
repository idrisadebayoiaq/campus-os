-- Automatic festival celebrations. Nobody sets anything up:
--   * everyone gets New Year (and New Year's Eve),
--   * names that read as Muslim get Ramadan, Eid al-Fitr, Eid al-Adha, Mawlid and the Islamic New Year,
--   * names that read as Christian get Christmas Eve, Christmas, Good Friday and Easter.
-- Religion is a HEURISTIC guess from the first/preferred name only (public.name_religion). It can be wrong,
-- so people can switch greetings off (notification_preferences.festival_greetings).
-- Moon-sighted dates can move by a day, so Muslim festivals show for 2 days (computed day + the next).
-- Festival dates below are computed (computus for Easter, tabular civil Hijri calendar) and are approximate.
--
-- Mechanics: public.festivals holds dated occurrences. The daily 07:30 Lagos job (and the app on open) writes
-- one per-user row into public.celebrations (kind 'festival', auto_key 'fest:<kind>:<yyyy-mm-dd>'), so the
-- existing celebration popup, "seen" tracking and push pipeline do the rest.

-- ---------------------------------------------------------------- celebrations: new kind / themes / columns

alter table public.celebrations add column if not exists headline text;
alter table public.celebrations add column if not exists emoji text;

alter table public.celebrations drop constraint if exists celebrations_kind_check;
alter table public.celebrations add constraint celebrations_kind_check
  check (kind in ('matriculation', 'graduation', 'birthday', 'convocation', 'custom', 'exam_day', 'results_day', 'admission', 'festival'));

alter table public.celebrations drop constraint if exists celebrations_theme_check;
alter table public.celebrations add constraint celebrations_theme_check
  check (theme in ('confetti', 'fireworks', 'gown', 'stars', 'crescent', 'christmas', 'easter'));

create unique index if not exists celebrations_festival_unique
  on public.celebrations (user_id, auto_key) where auto_key like 'fest:%';

alter table public.notification_preferences add column if not exists festival_greetings boolean not null default true;

-- ---------------------------------------------------------------- name -> religion heuristic

create table if not exists public.name_religion (
  name text primary key check (name = lower(name)),
  religion text not null check (religion in ('muslim', 'christian')),
  is_prefix boolean not null default false
);
alter table public.name_religion enable row level security;
revoke all on public.name_religion from public, anon, authenticated;

-- Muslim first names (Hausa, Yoruba and general Arabic names common in Nigeria).
insert into public.name_religion (name, religion)
select n, 'muslim' from unnest(string_to_array(
  'ahmad,ahmed,ali,aliyu,abdullah,abdullahi,abubakar,abu,aminu,amin,auwal,bashir,basit,bello,bilal,garba,hamza,hamisu,hassan,hasan,hussein,hussain,husseini,hakeem,hakim,idris,imran,ilyas,ibrahim,ismail,ismaila,isiaka,isyaku,isa,issa,jibril,kabir,kabiru,khalid,khalil,lawal,lawan,mansur,mansoor,mubarak,mubaraq,muhsin,mukhtar,murtala,musa,mustapha,mustafa,murtadha,nafiu,nasir,nasiru,nuhu,omar,umar,umaru,rabiu,rasheed,rashid,sadiq,sodiq,sadiku,saidu,saeed,saheed,sani,sanusi,shehu,salisu,salman,samad,sulaiman,suleiman,sulaimon,tariq,tijjani,usman,uthman,yahaya,yasir,yasin,yunusa,yunus,younus,yusuf,yusuff,zakir,zakariya,zakariyau,zubairu,zubair,zaid,zayd,' ||
  'taofeek,taofiq,kareem,karim,lateef,wasiu,wasiu,ganiyu,mutiu,sikiru,nurudeen,nurudin,rilwan,rilwanu,ridwan,abideen,fatai,faruq,fawaz,jimoh,jamiu,jelili,kazeem,kasali,kamoru,kamal,lukman,luqman,mukaila,mujeeb,muritala,muyideen,musibau,mufutau,qudus,quadri,qasim,rafiu,rahman,raheem,sabitiu,salaudeen,salami,salihu,saliu,shamsudeen,shuaib,tajudeen,wahab,wahid,waheed,wariz,yekini,yinusa,habeeb,hammed,hameed,hamid,hamidu,abdulrahman,abdulkareem,abdulmalik,' ||
  'aisha,aishat,ayesha,amina,aminat,aminah,asmau,asma,binta,bilkisu,bilkis,fatima,fatimah,fatimo,fatsuma,hadiza,hajara,halima,halimat,hauwa,hafsat,hafsah,jamila,jamilat,kubra,khadija,khadijah,khadijat,maryam,mariam,maimuna,nafisa,nafisat,rabia,rahma,rahmat,rakiya,ramatu,rashida,rashidat,rasheedat,rukayya,rukayat,rukayyah,ruqayyah,safiya,safiyat,sadiya,sadiyat,sadiat,saadatu,salamatu,salma,samira,samirah,sauda,shafaatu,sherifat,sharifat,sumayya,suwaiba,ummi,ummulkhairi,zainab,zaynab,zahra,zulaihat,zuwaira,zeenat,latifat,ganiyat,mutiat,kafayat,kabirat,sekinat,sakirat,shakirat,risikat,kudirat,monsurat,tawakalitu,basirat,habibat,fausat,layla,leila,amira,noor,nur', ',')) as n
on conflict (name) do nothing;

-- Christian first names (biblical, saints and common Nigerian Christian names).
insert into public.name_religion (name, religion)
select n, 'christian' from unnest(string_to_array(
  'john,peter,paul,mary,emmanuel,daniel,david,samuel,joseph,michael,matthew,mark,luke,james,andrew,philip,thomas,timothy,stephen,joshua,caleb,elijah,isaac,jacob,abraham,moses,gabriel,raphael,benjamin,jonathan,jeremiah,nathaniel,solomon,ezekiel,gideon,josiah,joel,jude,simon,barnabas,augustine,francis,vincent,anthony,patrick,bernard,cyprian,ignatius,innocent,sylvester,christopher,christian,godwin,godfrey,godspower,godsfavour,godstime,godsgift,godwill,' ||
  'grace,blessing,favour,favor,precious,gift,faith,mercy,miracle,testimony,goodness,glory,praise,gloria,esther,ruth,rebecca,rachel,deborah,elizabeth,christiana,christiana,angela,agnes,cecilia,juliet,josephine,theresa,teresa,veronica,rita,monica,margaret,catherine,roseline,rosemary,philomena,' ||
  'chioma,chinedu,ngozi,chukwuemeka,ifeanyi,emeka,ikenna,obinna,nneka,ebuka,nkechi,amaka,uche,onyeka,kelechi,ugo,ugochukwu,nnamdi,nwabueze,nonso,somto,somtochukwu,ezinne,adaeze,chidi,chika,chidinma,chinwe,chiamaka,chinonso,' ||
  'yohanna,istifanus,bulus,markus,temitope,oluwaseun,oluwatobi,oluwafemi,oluwatoyin,oluwadamilola', ',')) as n
on conflict (name) do nothing;

-- Prefixes that are strongly indicative ("Oluwa..." = God's, "Chukwu..." = God's, "Abdul..." = servant of ...).
insert into public.name_religion (name, religion, is_prefix) values
  ('oluwa', 'christian', true),
  ('chukwu', 'christian', true),
  ('chi', 'christian', true),
  ('abdu', 'muslim', true),
  ('abdel', 'muslim', true),
  ('mohamm', 'muslim', true),
  ('muhamm', 'muslim', true),
  ('mohamed', 'muslim', true),
  ('muhamed', 'muslim', true)
on conflict (name) do nothing;

-- 'muslim' | 'christian' | null. Looks at the first word of the name only; unknown or ambiguous -> null.
create or replace function public.guess_religion(p_name text)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_n text := regexp_replace(lower(split_part(btrim(coalesce(p_name, '')), ' ', 1)), '[^a-z]', '', 'g');
  v_rel text;
begin
  if char_length(v_n) < 2 then return null; end if;
  select r.religion into v_rel from public.name_religion r where r.name = v_n and not r.is_prefix;
  if v_rel is not null then return v_rel; end if;
  select r.religion into v_rel from public.name_religion r
   where r.is_prefix and v_n like r.name || '%' and char_length(v_n) > char_length(r.name)
   order by char_length(r.name) desc limit 1;
  return v_rel;
end;
$$;

-- Preferred name wins, then the first name.
create or replace function public._profile_religion(p_preferred text, p_first text)
returns text
language sql
stable
set search_path = public
as $$ select coalesce(public.guess_religion(p_preferred), public.guess_religion(p_first)); $$;

-- ---------------------------------------------------------------- calendar helpers

-- Western Easter Sunday (anonymous Gregorian computus).
create or replace function public._easter_sunday(p_year int)
returns date
language plpgsql
immutable
set search_path = public
as $$
declare
  a int := p_year % 19;
  b int := p_year / 100;
  c int := p_year % 100;
  d int := b / 4;
  e int := b % 4;
  f int := (b + 8) / 25;
  g int := (b - f + 1) / 3;
  h int := (19 * a + b - d - g + 15) % 30;
  i int := c / 4;
  k int := c % 4;
  l int := (32 + 2 * e + 2 * i - h - k) % 7;
  m int := (a + 11 * h + 22 * l) / 451;
begin
  return make_date(p_year, (h + l - 7 * m + 114) / 31, ((h + l - 7 * m + 114) % 31) + 1);
end;
$$;

-- Tabular (civil) Islamic calendar -> Gregorian. Can be 1-2 days off the sighted moon.
create or replace function public._hijri_to_date(p_year int, p_month int, p_day int)
returns date
language sql
immutable
set search_path = public
as $$
  select to_date((p_day + ceil(29.5 * (p_month - 1))::int + (p_year - 1) * 354
                  + floor((3 + 11 * p_year) / 30.0)::int + 1948439)::text, 'J');
$$;

-- ---------------------------------------------------------------- festivals

create table if not exists public.festivals (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  name text not null check (char_length(name) between 1 and 50),
  religion text not null check (religion in ('all', 'muslim', 'christian')),
  starts_on date not null,
  ends_on date not null,
  emoji text not null,
  theme text not null check (theme in ('confetti', 'fireworks', 'gown', 'stars', 'crescent', 'christmas', 'easter')),
  headline text not null check (char_length(headline) <= 100),     -- {name} becomes the first name
  message text not null check (char_length(message) <= 160),
  push boolean not null default true,                              -- also send the 07:30 push
  created_at timestamptz not null default now(),
  constraint festivals_window check (ends_on >= starts_on),
  constraint festivals_kind_day unique (kind, starts_on)
);
create index if not exists festivals_window_idx on public.festivals (starts_on, ends_on);
alter table public.festivals enable row level security;
revoke all on public.festivals from public, anon, authenticated;
grant select on public.festivals to authenticated;
drop policy if exists festivals_read on public.festivals;
create policy festivals_read on public.festivals for select to authenticated using (true);

-- Seed 2026-2040: fixed dates, Easter by computus, Islamic dates by the tabular calendar.
with defs (kind, name, religion, win, emoji, theme, headline, message, push) as (values
  ('new_year', 'New Year', 'all', 1, E'\U0001F386', 'fireworks', 'Happy New Year, {name}!', 'New year, new chapter. Wishing you a bright one on campus and beyond.', true),
  ('new_years_eve', 'New Year''s Eve', 'all', 1, E'\U0001F387', 'fireworks', 'Happy New Year''s Eve, {name}!', 'One more day to close out the year. Be proud of how far you have come.', false),
  ('christmas_eve', 'Christmas Eve', 'christian', 1, E'\U0001F384', 'christmas', 'Merry Christmas Eve, {name}!', 'Wishing you a warm and peaceful Christmas Eve.', false),
  ('christmas', 'Christmas', 'christian', 1, E'\U0001F384', 'christmas', 'Merry Christmas, {name}!', 'Wishing you joy, peace and time with the people you love.', true),
  ('good_friday', 'Good Friday', 'christian', 1, E'\U0001F54A', 'easter', 'Wishing you a peaceful Good Friday, {name}', 'Wishing you a quiet and peaceful day of reflection.', false),
  ('easter', 'Easter', 'christian', 1, E'\U0001F337', 'easter', 'Happy Easter, {name}!', 'Wishing you joy, peace and fresh beginnings.', true),
  ('ramadan_start', 'Ramadan', 'muslim', 2, E'\U0001F319', 'crescent', 'Ramadan Mubarak, {name}!', 'Wishing you a blessed month of peace, patience and reflection.', true),
  ('eid_al_fitr', 'Eid al-Fitr', 'muslim', 2, E'\U0001F319', 'crescent', 'Eid Mubarak, {name}!', 'Wishing you and your family joy, peace and blessings today.', true),
  ('eid_al_adha', 'Eid al-Adha (Eid-el-Kabir)', 'muslim', 2, E'\U0001F54C', 'crescent', 'Eid Mubarak, {name}!', 'Wishing you and your family joy, peace and blessings today.', true),
  ('mawlid', 'Mawlid an-Nabi (Maulud)', 'muslim', 2, E'\U0001F54C', 'crescent', 'Happy Mawlid, {name}!', 'Wishing you peace and blessings on this day.', true),
  ('islamic_new_year', 'Islamic New Year', 'muslim', 2, E'\U0001F319', 'crescent', 'Happy Islamic New Year, {name}!', 'Wishing you a new year of peace and blessings.', true)
),
dates (kind, d) as (
  select 'new_year', make_date(y, 1, 1) from generate_series(2026, 2041) y
  union all select 'new_years_eve', make_date(y, 12, 31) from generate_series(2026, 2040) y
  union all select 'christmas_eve', make_date(y, 12, 24) from generate_series(2026, 2040) y
  union all select 'christmas', make_date(y, 12, 25) from generate_series(2026, 2040) y
  union all select 'easter', public._easter_sunday(y) from generate_series(2026, 2040) y
  union all select 'good_friday', public._easter_sunday(y) - 2 from generate_series(2026, 2040) y
  union all select 'ramadan_start', public._hijri_to_date(hy, 9, 1) from generate_series(1446, 1463) hy
  union all select 'eid_al_fitr', public._hijri_to_date(hy, 10, 1) from generate_series(1446, 1463) hy
  union all select 'eid_al_adha', public._hijri_to_date(hy, 12, 10) from generate_series(1446, 1463) hy
  union all select 'mawlid', public._hijri_to_date(hy, 3, 12) from generate_series(1446, 1463) hy
  union all select 'islamic_new_year', public._hijri_to_date(hy, 1, 1) from generate_series(1446, 1463) hy
)
insert into public.festivals (kind, name, religion, starts_on, ends_on, emoji, theme, headline, message, push)
select f.kind, f.name, f.religion, d.d, d.d + (f.win - 1), f.emoji, f.theme, f.headline, f.message, f.push
from defs f join dates d on d.kind = f.kind
where d.d between date '2026-01-01' and date '2040-12-31'
on conflict (kind, starts_on) do nothing;

-- ---------------------------------------------------------------- off switch

create or replace function public.set_festival_greetings(p_on boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Sign in first.'; end if;
  insert into public.notification_preferences (user_id, festival_greetings)
  values (v_me, coalesce(p_on, true))
  on conflict (user_id) do update set festival_greetings = excluded.festival_greetings, updated_at = now();
  if not coalesce(p_on, true) then
    -- Nothing left to show today.
    delete from public.celebrations where user_id = v_me and kind = 'festival' and event_date >= public._lagos_today();
  end if;
end;
$$;

-- ---------------------------------------------------------------- materialise per-user rows

-- Writes today's festival rows (everyone: all; religion-matched: muslim/christian). p_user null = all students.
-- p_for_push true only from the daily job: the first day of a push-enabled festival is left un-notified so the
-- batch push picks it up; every other row is marked notified so it never pushes.
create or replace function public._materialize_festivals(p_user uuid, p_today date, p_for_push boolean)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  insert into public.celebrations (user_id, kind, title, message, theme, event_date, yearly, created_by, created_by_role,
                                   auto_key, headline, emoji, notified_on)
  select p.id, 'festival',
         left(case when f.kind = 'new_year' then f.name || ' ' || extract(year from p_today)::int else f.name end, 60),
         f.message, f.theme, p_today, false, p.id, 'self',
         'fest:' || f.kind || ':' || to_char(p_today, 'YYYY-MM-DD'), f.headline, f.emoji,
         case when p_for_push and f.push and p_today = f.starts_on then null else p_today end
  from public.profiles p
  join public.festivals f on p_today between f.starts_on and f.ends_on
  left join public.notification_preferences np on np.user_id = p.id
  where (p_user is null or p.id = p_user)
    and coalesce(p.account_type, 'student') = 'student'
    and coalesce(np.festival_greetings, true)
    and (f.religion = 'all' or f.religion = public._profile_religion(p.preferred_name, p.first_name))
  on conflict (user_id, auto_key) where auto_key like 'fest:%' do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- One notification per festival row that is due today (set based).
create or replace function public._festival_push(p_today date)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  with due as (
    update public.celebrations c set notified_on = p_today
     where c.kind = 'festival' and c.event_date = p_today and c.notified_on is distinct from p_today
    returning c.id, c.user_id, c.headline, c.emoji, c.message, c.title
  )
  insert into public.notifications (user_id, title, body, link, category, group_key, app_audience)
  select d.user_id,
         left(coalesce(d.emoji || ' ', '') ||
              replace(coalesce(d.headline, d.title), '{name}',
                      coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), 'friend')), 100),
         left(coalesce(nullif(trim(d.message), ''), d.title), 160),
         '/celebrations', 'celebration', 'celebration-' || d.id::text, 'student'
  from due d
  left join public.profiles p on p.id = d.user_id
  where d.user_id is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- What the app calls on open: makes sure today's rows exist for me, returns the festivals that apply.
create or replace function public.my_festivals_today()
returns table (celebration_id uuid, festival_kind text, festival_name text, festival_emoji text,
               festival_theme text, festival_headline text, festival_message text)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_name text;
begin
  if v_me is null then return; end if;
  perform public._materialize_festivals(v_me, public._lagos_today(), false);
  select coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), 'Friend')
    into v_name from public.profiles p where p.id = v_me;
  return query
    select c.id, split_part(c.auto_key, ':', 2), c.title, c.emoji, c.theme,
           replace(c.headline, '{name}', coalesce(v_name, 'Friend')), c.message
      from public.celebrations c
     where c.user_id = v_me and c.kind = 'festival' and c.event_date = public._lagos_today()
     order by c.created_at;
end;
$$;

-- ---------------------------------------------------------------- daily job (07:30 Lagos) now also does festivals

create or replace function public.celebration_daily_push()
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  c public.celebrations;
  v_today date := public._lagos_today();
  v_total integer := 0;
begin
  delete from public.celebrations where kind = 'festival' and event_date < v_today - 3;
  perform public._materialize_festivals(null, v_today, true);
  v_total := public._festival_push(v_today);
  for c in
    select * from public.celebrations
    where kind <> 'festival'
      and (notified_on is distinct from v_today)
      and public._celebration_on(celebrations, v_today) = v_today
  loop
    v_total := v_total + public._celebration_push(c.id);
  end loop;
  return v_total;
end;
$$;

-- ---------------------------------------------------------------- app-facing lists

-- Same as before plus the festival headline/emoji, and hides festival rows the user switched off.
drop function if exists public.todays_celebrations();
create function public.todays_celebrations()
returns table (
  id uuid, kind text, title text, message text, theme text, event_date date,
  from_school boolean, school_name text, first_name text, avatar_url text, years integer,
  headline text, emoji text
)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.kind, c.title, c.message, c.theme, c.event_date,
         c.user_id is null as from_school,
         coalesce(i.short_name, i.name) as school_name,
         coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), 'Friend') as first_name,
         p.avatar_url,
         (extract(year from public._lagos_today()) - extract(year from c.event_date))::integer as years,
         replace(c.headline, '{name}', coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), 'Friend')) as headline,
         c.emoji
  from public.celebrations c
  left join public.institutions i on i.id = c.institution_id
  left join public.profiles p on p.id = auth.uid()
  where auth.uid() is not null
    and public._celebration_on(c, public._lagos_today()) = public._lagos_today()
    and public._celebration_applies(c, auth.uid())
    and (c.kind <> 'festival'
         or coalesce((select np.festival_greetings from public.notification_preferences np where np.user_id = auth.uid()), true))
    and not exists (
      select 1 from public.celebration_seen s
      where s.user_id = auth.uid() and s.celebration_id = c.id and s.seen_on = public._lagos_today()
    )
  order by c.created_at
  limit 5;
$$;

-- "Coming up" is for the user's own days; automatic festival rows are not listed there.
create or replace function public.my_celebrations()
returns table (
  id uuid, kind text, title text, message text, theme text, event_date date,
  mine boolean, from_school boolean, school_name text, days_until integer
)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.kind, c.title, c.message, c.theme, c.event_date,
         c.user_id is not null as mine,
         c.user_id is null as from_school,
         i.short_name as school_name,
         (public._celebration_on(c, public._lagos_today()) - public._lagos_today())::integer as days_until
  from public.celebrations c
  left join public.institutions i on i.id = c.institution_id
  where auth.uid() is not null
    and c.kind <> 'festival'
    and public._celebration_applies(c, auth.uid())
    and (c.user_id is not null or c.yearly or c.event_date >= public._lagos_today() - 7)
  order by (public._celebration_on(c, public._lagos_today()) < public._lagos_today()), 10, c.created_at desc
  limit 100;
$$;

-- ---------------------------------------------------------------- grants

revoke execute on function
  public.guess_religion(text),
  public._profile_religion(text, text),
  public._easter_sunday(int),
  public._hijri_to_date(int, int, int),
  public._materialize_festivals(uuid, date, boolean),
  public._festival_push(date),
  public.celebration_daily_push()
from public, anon, authenticated;
grant execute on function public.celebration_daily_push() to service_role;

revoke execute on function
  public.set_festival_greetings(boolean),
  public.my_festivals_today(),
  public.todays_celebrations(),
  public.my_celebrations()
from public, anon;
grant execute on function
  public.set_festival_greetings(boolean),
  public.my_festivals_today(),
  public.todays_celebrations(),
  public.my_celebrations()
to authenticated;
