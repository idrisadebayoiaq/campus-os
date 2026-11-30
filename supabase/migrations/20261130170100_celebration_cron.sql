-- 07:30 Africa/Lagos (06:30 UTC): push every celebration that lands today.
create extension if not exists pg_cron;

select cron.unschedule('celebration-daily-push')
where exists (select 1 from cron.job where jobname = 'celebration-daily-push');

select cron.schedule('celebration-daily-push', '30 6 * * *', $cron$ select public.celebration_daily_push(); $cron$);
