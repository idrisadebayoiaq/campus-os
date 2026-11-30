-- Scope labels came out as "Use Of English" / "Agricultural And Environmental Science".
-- Keep initcap but lower the joining words (the first word stays capitalised).
create or replace function public.study_feed_scope_label(p_key text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_key like 'examgoal:%' then upper(replace(substr(p_key, 10), '_', '-'))
    else (
      select upper(left(t, 1)) || substr(t, 2)
      from (
        select btrim(
          replace(replace(replace(replace(replace(replace(replace(replace(
            ' ' || initcap(substr(p_key, strpos(p_key, ':') + 1)) || ' ',
            ' Of ', ' of '), ' And ', ' and '), ' In ', ' in '), ' The ', ' the '),
            ' For ', ' for '), ' To ', ' to '), ' On ', ' on '), ' At ', ' at ')
        ) as t
      ) s
    )
  end;
$$;
