-- Hourly study-feed generation. The function checks x-feed-token against this secret.
create extension if not exists pg_cron;
create extension if not exists pg_net;

insert into public.internal_secrets (key, value)
values ('study_feed_token', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (key) do nothing;

select cron.schedule(
  'study-feed-hourly',
  '0 * * * *',
  $cron$
  select net.http_post(
    url := 'https://dwdqeapwesrjsvenbwvk.supabase.co/functions/v1/study-feed',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-feed-token', (select value from public.internal_secrets where key = 'study_feed_token')
    ),
    body := '{"action":"generate"}'::jsonb,
    timeout_milliseconds := 30000
  );
  $cron$
);
