-- social_profile() creates the social profile row on first view (ensure_social_profile), so it and the
-- people lists built on it can't be STABLE: PostgREST runs stable functions in a read-only transaction
-- ("cannot execute INSERT in a read-only transaction").
alter function public.social_profile(uuid) volatile;
alter function public.search_people(text, uuid, text, text, integer, integer) volatile;
alter function public.suggest_people(integer) volatile;
