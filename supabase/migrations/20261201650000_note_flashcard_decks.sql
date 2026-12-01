-- AI flashcards generated from a study note are also saved as a real deck in
-- Flashcards: one deck per (user, note), cards deduped by normalised front text.

alter table public.flashcard_decks
  add column if not exists note_id uuid references public.study_notes(id) on delete set null,
  add column if not exists source text not null default 'manual';

alter table public.flashcard_decks drop constraint if exists flashcard_decks_source_check;
alter table public.flashcard_decks
  add constraint flashcard_decks_source_check check (source in ('manual', 'note'));

create unique index if not exists flashcard_decks_user_note_key
  on public.flashcard_decks (user_id, note_id) where note_id is not null;
create index if not exists flashcard_decks_user_created_idx on public.flashcard_decks (user_id, created_at desc);
create index if not exists flashcards_deck_idx on public.flashcards (deck_id);
create index if not exists flashcards_user_created_idx on public.flashcards (user_id, created_at desc);

-- Cards may only be added to the caller's own decks.
drop policy if exists "Users manage own flashcards" on public.flashcards;
create policy "Users manage own flashcards" on public.flashcards
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.flashcard_decks d where d.id = deck_id and d.user_id = (select auth.uid()))
  );

create or replace function public.flashcard_norm(p text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select btrim(regexp_replace(lower(coalesce(p, '')), '[^[:alnum:]]+', ' ', 'g'))
$$;

-- Service role only (campus-ai and the backfill below).
create or replace function public.save_note_flashcards(p_user uuid, p_note uuid, p_cards jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_note_title text;
  v_note_text text;
  v_deck uuid;
  v_deck_title text;
  v_created boolean := false;
  v_existing int;
  v_added int := 0;
begin
  if p_user is null or p_note is null then
    raise exception 'Missing user or note';
  end if;

  select n.title, n.text_content into v_note_title, v_note_text
  from study_notes n where n.id = p_note and n.user_id = p_user;
  if not found then
    raise exception 'Note not found' using errcode = 'P0002';
  end if;

  select d.id, d.title into v_deck, v_deck_title
  from flashcard_decks d where d.user_id = p_user and d.note_id = p_note;

  if v_deck is null then
    v_deck_title := left(coalesce(
      nullif(btrim(v_note_title), ''),
      nullif(btrim(split_part(btrim(coalesce(v_note_text, '')), E'\n', 1)), ''),
      'Note flashcards'), 80);
    insert into flashcard_decks (user_id, title, note_id, source)
    values (p_user, v_deck_title, p_note, 'note')
    on conflict (user_id, note_id) where note_id is not null do nothing
    returning id into v_deck;
    if v_deck is null then
      select d.id, d.title into v_deck, v_deck_title
      from flashcard_decks d where d.user_id = p_user and d.note_id = p_note;
    else
      v_created := true;
    end if;
  end if;

  select count(*) into v_existing from flashcards f where f.deck_id = v_deck;

  with incoming as (
    select left(btrim(t.e ->> 'front'), 500) as front, left(btrim(t.e ->> 'back'), 2000) as back, t.ord
    from jsonb_array_elements(case when jsonb_typeof(p_cards) = 'array' then p_cards else '[]'::jsonb end)
      with ordinality as t(e, ord)
    where jsonb_typeof(t.e) = 'object'
  ), clean as (
    select distinct on (public.flashcard_norm(i.front)) i.front, i.back, i.ord
    from incoming i
    where coalesce(i.front, '') <> '' and coalesce(i.back, '') <> '' and public.flashcard_norm(i.front) <> ''
    order by public.flashcard_norm(i.front), i.ord
  ), fresh as (
    select c.front, c.back, c.ord
    from clean c
    where not exists (
      select 1 from flashcards f
      where f.deck_id = v_deck and public.flashcard_norm(f.front) = public.flashcard_norm(c.front)
    )
    order by c.ord
    limit greatest(0, 500 - v_existing)
  ), ins as (
    -- First card gets the newest timestamp so the deck lists cards in AI order.
    insert into flashcards (deck_id, user_id, front, back, due_at, created_at)
    select v_deck, p_user, fr.front, fr.back, now(), now() - make_interval(secs => fr.ord / 1000.0)
    from fresh fr
    returning 1
  )
  select count(*) into v_added from ins;

  return jsonb_build_object(
    'deck_id', v_deck,
    'title', v_deck_title,
    'created', v_created,
    'added', v_added,
    'total', v_existing + v_added
  );
end;
$$;

revoke all on function public.save_note_flashcards(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_note_flashcards(uuid, uuid, jsonb) to service_role;

-- The deck linked to a flashcards output's note, or null.
create or replace function public.get_output_flashcard_deck(p_output uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'deck_id', d.id,
    'title', d.title,
    'total', (select count(*) from flashcards f where f.deck_id = d.id)
  )
  from study_note_outputs o
  join flashcard_decks d on d.user_id = o.user_id and d.note_id = o.note_id
  where o.id = p_output and o.user_id = (select auth.uid())
$$;

-- Copy a flashcards output into the caller's deck for its note (idempotent).
create or replace function public.save_output_flashcards(p_output uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_out record;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select o.note_id, o.content into v_out
  from study_note_outputs o
  where o.id = p_output and o.user_id = v_uid and o.kind = 'flashcards';
  if not found then
    raise exception 'Flashcards not found' using errcode = 'P0002';
  end if;
  return public.save_note_flashcards(v_uid, v_out.note_id, v_out.content -> 'cards');
end;
$$;

revoke all on function public.get_output_flashcard_deck(uuid) from public, anon;
revoke all on function public.save_output_flashcards(uuid) from public, anon;
grant execute on function public.get_output_flashcard_deck(uuid) to authenticated;
grant execute on function public.save_output_flashcards(uuid) to authenticated;

-- Backfill decks for flashcards generated before this change. No triggers exist
-- on flashcard_decks/flashcards, so this creates no notifications.
do $$
declare
  r record;
  v_res jsonb;
begin
  for r in
    select o.user_id, o.note_id, min(o.created_at) as first_at,
           jsonb_agg(t.card order by o.created_at, t.ord) as cards
    from study_note_outputs o
    join study_notes n on n.id = o.note_id and n.user_id = o.user_id
    join profiles p on p.id = o.user_id
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(o.content -> 'cards') = 'array' then o.content -> 'cards' else '[]'::jsonb end
    ) with ordinality as t(card, ord)
    where o.kind = 'flashcards'
      and not exists (select 1 from flashcard_decks d where d.user_id = o.user_id and d.note_id = o.note_id)
    group by o.user_id, o.note_id
  loop
    v_res := public.save_note_flashcards(r.user_id, r.note_id, r.cards);
    if (v_res ->> 'created')::boolean then
      update flashcard_decks set created_at = r.first_at where id = (v_res ->> 'deck_id')::uuid;
    end if;
  end loop;
end;
$$;
