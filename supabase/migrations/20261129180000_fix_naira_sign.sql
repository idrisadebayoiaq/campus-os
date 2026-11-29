-- 20261129100000_wallet_transfers.sql was applied from a Windows-1252 file, so
-- the Naira sign in these functions' messages became '?'. Rewrite them in place.
do $$
declare
  f regprocedure;
  def text;
begin
  foreach f in array array[
    'public.notify_wallet_debit()'::regprocedure,
    'public.wallet_transfer(text,numeric,text,text)'::regprocedure,
    'public.my_transactions(text,timestamp with time zone,timestamp with time zone,integer,integer)'::regprocedure
  ] loop
    def := pg_get_functiondef(f);
    def := regexp_replace(def, '([ ''])\?''(\s*\|\|)', '\1₦''\2', 'g');
    execute def;
  end loop;
end $$;
