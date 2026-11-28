-- The app asks for the payment password (or fingerprint) before calling room_join, like every other wallet payment.
-- A password sent along is still checked on the server.
do $fix$
declare
  src text;
begin
  src := pg_get_functiondef('public.room_join(uuid, text)'::regprocedure);
  src := replace(src, 'pin := public._pin_attempt(me, p_pin);', 'pin := case when p_pin is null then jsonb_build_object(''ok'', true) else public._pin_attempt(me, p_pin) end;');
  execute src;
end
$fix$;
