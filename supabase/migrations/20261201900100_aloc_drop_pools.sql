-- Cursor paging is billed at 25 credits a page by ALOC, so the pool/cursor table is not used: the cache is
-- topped up with random draws instead (see the past-questions function).
drop table if exists public.aloc_pools;

