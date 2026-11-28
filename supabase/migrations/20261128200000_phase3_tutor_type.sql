-- Phase 3 (part 1): tutors are a business type. Kept in its own migration because a new enum
-- value cannot be used in the same transaction that adds it.
alter type public.business_type add value if not exists 'tutor';
