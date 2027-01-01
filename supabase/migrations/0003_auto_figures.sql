-- Figures pulled automatically from the CRM/Shopify (sales), Strive (enquiries) and Meta (ad spend).
-- Kept apart from the hand-keyed tables: nothing keyed is overwritten, and the app prefers the
-- automatic figure wherever one exists for that day and channel / ad account.
-- Only the daily sync writes here (no insert/update policies, functions are not callable by app users).

create table public.auto_sales_daily (
  entry_date date not null,
  channel_id bigint not null references public.channels (id),
  sales_person text not null default '', -- '' = zero marker row: this day has been synced
  new_sales numeric(12,2) not null default 0 check (new_sales >= 0),
  repeat_sales numeric(12,2) not null default 0 check (repeat_sales >= 0),
  new_orders int not null default 0 check (new_orders >= 0),
  repeat_orders int not null default 0 check (repeat_orders >= 0),
  synced_at timestamptz not null default now(),
  primary key (entry_date, channel_id, sales_person)
);

create table public.auto_enquiries_daily (
  entry_date date not null,
  channel_id bigint not null references public.channels (id),
  new_enquiries int not null check (new_enquiries >= 0),
  synced_at timestamptz not null default now(),
  primary key (entry_date, channel_id)
);

create table public.auto_ads_daily (
  entry_date date not null,
  ad_account_id bigint not null references public.ad_accounts (id),
  spend numeric(12,2) not null check (spend >= 0),
  platform_leads int check (platform_leads >= 0),
  synced_at timestamptz not null default now(),
  primary key (entry_date, ad_account_id)
);

alter table public.auto_sales_daily enable row level security;
alter table public.auto_enquiries_daily enable row level security;
alter table public.auto_ads_daily enable row level security;
create policy "approved read" on public.auto_sales_daily for select to authenticated using ((select public.is_approved()));
create policy "approved read" on public.auto_enquiries_daily for select to authenticated using ((select public.is_approved()));
create policy "approved read" on public.auto_ads_daily for select to authenticated using ((select public.is_approved()));

-- Replace every automatic sales figure in the range, so edited or refunded orders correct themselves.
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
  delete from public.auto_sales_daily where entry_date between p_from and p_to;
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

-- p_rows: [{"d","channel","n"}]
create or replace function public.sync_enquiries(p_rows jsonb) returns int
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  insert into public.auto_enquiries_daily (entry_date, channel_id, new_enquiries)
    select r.d, (select id from public.channels where name = r.channel), r.n
    from jsonb_to_recordset(p_rows) as r(d date, channel text, n int)
  on conflict (entry_date, channel_id) do update set new_enquiries = excluded.new_enquiries, synced_at = now();
  get diagnostics n = row_count;
  return n;
end $$;

-- p_rows: [{"d","account","spend","leads"}]
create or replace function public.sync_ads(p_rows jsonb) returns int
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  insert into public.auto_ads_daily (entry_date, ad_account_id, spend, platform_leads)
    select r.d, (select id from public.ad_accounts where name = r.account), r.spend, r.leads
    from jsonb_to_recordset(p_rows) as r(d date, account text, spend numeric, leads int)
  on conflict (entry_date, ad_account_id) do update
    set spend = excluded.spend, platform_leads = excluded.platform_leads, synced_at = now();
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.sync_sales(date, date, text[], jsonb), public.sync_enquiries(jsonb), public.sync_ads(jsonb) from public, anon, authenticated;
