-- Partner pharmacies (O2O) as their own channel and ad account, so they count in the totals and can be compared separately.
insert into public.ad_accounts (name, sort_order) values ('Pharmacy (O2O) Ads', 3) on conflict (name) do nothing;
insert into public.channels (name, kind, owned, ad_account_id, sort_order)
  values ('Pharmacy (O2O)', 'chat', false, (select id from public.ad_accounts where name = 'Pharmacy (O2O) Ads'), 7)
  on conflict (name) do nothing;

-- Pharmacy sales reach the CRM later than the others, so each group of channels is synced over its own date range.
-- Replace the automatic sales figures of p_channels in the range, so edited or refunded orders correct themselves.
-- p_channels: the channels that are automated; any other channel stays hand-keyed.
-- p_rows: [{"d","channel","person","new_sales","repeat_sales","new_orders","repeat_orders"}]
create or replace function public.sync_sales(p_from date, p_to date, p_channels text[], p_rows jsonb) returns int
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  if (select count(*) from public.channels where name = any (p_channels)) <> cardinality(p_channels) then
    raise exception 'Unknown channel in p_channels';
  end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'Bad range % to %', p_from, p_to; end if;
  if exists (select 1 from jsonb_to_recordset(p_rows) as r(d date, channel text)
             left join public.channels c on c.name = r.channel and c.name = any (p_channels)
             where c.id is null or r.d is null or r.d not between p_from and p_to) then
    raise exception 'Unknown channel or date outside the range';
  end if;
  delete from public.auto_sales_daily a using public.channels c
    where a.channel_id = c.id and c.name = any (p_channels) and a.entry_date between p_from and p_to;
  insert into public.auto_sales_daily (entry_date, channel_id)
    select g::date, c.id from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g
    cross join public.channels c where c.name = any (p_channels);
  insert into public.auto_sales_daily (entry_date, channel_id, sales_person, new_sales, repeat_sales, new_orders, repeat_orders)
    select r.d, c.id, coalesce(nullif(r.person, ''), 'Not tagged'), sum(r.new_sales), sum(r.repeat_sales), sum(r.new_orders), sum(r.repeat_orders)
    from jsonb_to_recordset(p_rows) as r(d date, channel text, person text, new_sales numeric, repeat_sales numeric, new_orders int, repeat_orders int)
    join public.channels c on c.name = r.channel
    group by 1, 2, 3;
  get diagnostics n = row_count;
  return n;
end $$;
