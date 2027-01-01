-- Lets the database start the sync-website-sales function, which reads WooCommerce and calls sync_sales for Website.
create extension if not exists pg_net;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'website_sync_token')
  where not exists (select 1 from vault.secrets where name = 'website_sync_token');

create or replace function public.check_website_sync_token(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'website_sync_token' and decrypted_secret = p_token);
$$;

-- Returns a request id; the answer appears in net._http_response shortly after.
-- p_dry_run = true reads WooCommerce and reports the daily totals without writing anything.
create or replace function public.run_website_sync(p_from date, p_to date, p_dry_run boolean default true) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://cvpuilfcxilbkoogjtdd.supabase.co/functions/v1/sync-website-sales',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-token',
      (select decrypted_secret from vault.decrypted_secrets where name = 'website_sync_token')),
    body := jsonb_build_object('from', p_from, 'to', p_to, 'dry_run', p_dry_run),
    timeout_milliseconds := 60000);
$$;

revoke execute on function public.check_website_sync_token(text), public.run_website_sync(date, date, boolean) from public, anon, authenticated;
grant execute on function public.check_website_sync_token(text) to service_role;
