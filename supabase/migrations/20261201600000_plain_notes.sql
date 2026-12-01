-- Plain notes ("Mine") next to AI and file notes: free text like a phone notes app, with pins,
-- colour labels and search. The body lives in text_content, so the AI study tools read it as-is.
-- Writes stay behind owner-checked RPCs: students never get direct INSERT/UPDATE on study_notes,
-- because campus-ai opens source_bucket/source_path with the service role.

alter table public.study_notes
  add column if not exists pinned boolean not null default false,
  add column if not exists color text;

alter table public.study_notes drop constraint if exists study_notes_source_kind_check;
alter table public.study_notes add constraint study_notes_source_kind_check
  check (source_kind in ('text', 'pdf', 'image', 'room_file', 'plain'));

-- Plain notes may be untitled (the list shows the first line instead).
alter table public.study_notes drop constraint if exists study_notes_title_check;
alter table public.study_notes add constraint study_notes_title_check
  check (char_length(title) <= 120 and (source_kind = 'plain' or char_length(title) >= 1));

alter table public.study_notes drop constraint if exists study_notes_color_check;
alter table public.study_notes add constraint study_notes_color_check
  check (color is null or color in ('violet', 'blue', 'green', 'amber', 'rose', 'slate'));

create index if not exists study_notes_user_recent_idx
  on public.study_notes (user_id, pinned desc, updated_at desc);

-- Create (p_note null) or update one of the caller's plain notes. Saving costs no AI credits.
create or replace function public.save_plain_note(p_note uuid default null, p_title text default '', p_body text default '')
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_title text := left(btrim(coalesce(p_title, '')), 120);
  v_body text := left(coalesce(p_body, ''), 100000);
  v_row public.study_notes;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if p_note is null then
    if v_title = '' and btrim(v_body) = '' then raise exception 'Write something first'; end if;
    if (select count(*) from public.study_notes where user_id = me and source_kind = 'plain') >= 1000 then
      raise exception 'You have 1000 notes. Delete some to add more.';
    end if;
    insert into public.study_notes (user_id, title, source_kind, text_content, extracted, char_count)
    values (me, v_title, 'plain', v_body, true, char_length(v_body))
    returning * into v_row;
  else
    update public.study_notes
       set title = v_title, text_content = v_body, char_count = char_length(v_body), updated_at = now()
     where id = p_note and user_id = me and source_kind = 'plain'
    returning * into v_row;
    if not found then raise exception 'Note not found'; end if;
  end if;
  return jsonb_build_object('id', v_row.id, 'updated_at', v_row.updated_at, 'char_count', v_row.char_count);
end;
$$;

create or replace function public.set_study_note_pinned(p_note uuid, p_pinned boolean)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.study_notes set pinned = coalesce(p_pinned, false)
   where id = p_note and user_id = auth.uid();
$$;

create or replace function public.set_study_note_color(p_note uuid, p_color text)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_color text := nullif(btrim(coalesce(p_color, '')), '');
begin
  if v_color is not null and v_color not in ('violet', 'blue', 'green', 'amber', 'rose', 'slate') then
    raise exception 'Unknown colour';
  end if;
  update public.study_notes set color = v_color where id = p_note and user_id = auth.uid();
end;
$$;

-- The list gains pins, colours, a preview and search (title and body). Pinned first, then latest edit.
drop function if exists public.list_study_notes();
create or replace function public.list_study_notes(p_query text default null)
returns table (
  id uuid, title text, source_kind text, extracted boolean, char_count integer, created_at timestamptz,
  outputs jsonb, updated_at timestamptz, pinned boolean, color text, preview text, from_feed boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with q as (
    select nullif(btrim(coalesce(p_query, '')), '') as raw
  ), pat as (
    select case when raw is null then null
                else '%' || replace(replace(replace(left(raw, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%' end as p
      from q
  )
  select n.id, n.title, n.source_kind, n.extracted, n.char_count, n.created_at,
         coalesce((select jsonb_object_agg(o.kind, o.cnt) from (
            select x.kind, count(*) cnt from public.study_note_outputs x where x.note_id = n.id group by x.kind) o), '{}'::jsonb),
         n.updated_at, n.pinned, n.color,
         left(btrim(regexp_replace(left(n.text_content, 400), '\s+', ' ', 'g')), 160),
         exists (select 1 from public.study_feed_saves s where s.note_id = n.id and s.user_id = n.user_id)
    from public.study_notes n, pat
   where n.user_id = auth.uid()
     and (pat.p is null or n.title ilike pat.p or n.text_content ilike pat.p)
   order by n.pinned desc, n.updated_at desc;
$$;

-- Plain notes return their full body for the editor; other notes keep the 600-character preview.
create or replace function public.get_study_note(p_note uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  n public.study_notes;
begin
  select * into n from public.study_notes where id = p_note and user_id = auth.uid();
  if not found then raise exception 'Note not found'; end if;
  return jsonb_build_object(
    'id', n.id, 'title', n.title, 'source_kind', n.source_kind, 'extracted', n.extracted, 'char_count', n.char_count,
    'created_at', n.created_at, 'updated_at', n.updated_at, 'pinned', n.pinned, 'color', n.color,
    'text_preview', left(n.text_content, 600),
    'body', case when n.source_kind = 'plain' then n.text_content end,
    'feed_item_id', (select s.item_id from public.study_feed_saves s where s.note_id = n.id and s.user_id = n.user_id limit 1),
    'outputs', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'content', o.content, 'created_at', o.created_at)
                                          order by o.created_at desc)
                           from public.study_note_outputs o where o.note_id = n.id), '[]'::jsonb));
end;
$$;

-- campus-ai charges credits before calling the model; it gives them back when the call fails.
create or replace function public.ai_refund(p_user uuid, p_feature text, p_cost integer default 1)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.ai_usage
     set uses = greatest(uses - greatest(coalesce(p_cost, 0), 0), 0)
   where user_id = p_user
     and day = (now() at time zone 'Africa/Lagos')::date
     and feature in ('all', coalesce(p_feature, 'misc'));
$$;

revoke all on function public.save_plain_note(uuid, text, text) from public, anon;
revoke all on function public.set_study_note_pinned(uuid, boolean) from public, anon;
revoke all on function public.set_study_note_color(uuid, text) from public, anon;
revoke all on function public.list_study_notes(text) from public, anon;
revoke all on function public.get_study_note(uuid) from public, anon;
revoke all on function public.ai_refund(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.save_plain_note(uuid, text, text) to authenticated;
grant execute on function public.set_study_note_pinned(uuid, boolean) to authenticated;
grant execute on function public.set_study_note_color(uuid, text) to authenticated;
grant execute on function public.list_study_notes(text) to authenticated;
grant execute on function public.get_study_note(uuid) to authenticated;
grant execute on function public.ai_refund(uuid, text, integer) to service_role;
