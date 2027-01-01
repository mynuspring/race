# Daily automatic figures

A scheduled Claude task runs once a day, reads the connected systems and writes to three tables in the
race report database (`supabase/migrations/0003_auto_figures.sql`). Hand-keyed rows are never changed. The
dashboard uses the automatic figure wherever one exists for that day and channel, and the keyed one otherwise.

| Figure | Source | Goes to |
|---|---|---|
| Chat sales and orders, new vs returning | NuSpring CRM (`orders`, `order_lines`), with channel and salesperson from the Shopify order | `sync_sales` |
| New enquiries | Strive, contacts who came in from ads | `sync_enquiries` |
| Ad spend, new messaging conversations started | Meta Ads | `sync_ads` |
| Website sales | WooCommerce, read by the `sync-website-sales` function | `run_website_sync` |
| Shopee, other partners, existing-customer enquiries | Not automated, keyed by hand | |

Every channel and ad account belongs to a project, Gut Health or Skin Health. Sales follow the product sold, enquiries follow the ad,
and ad spend follows the ad account. Skin names end in "(Skin)", except the ad account "NuSpring Skin Ads".

Each run covers the last 7 complete days in Malaysia time (not today), so late payments, refunds and edits
correct themselves. Pharmacy sales use a longer window (see section 1). Gut sales up to 24 Nov 2026 stay as imported from Excel: never sync a date before 2026-11-25.
If a source fails, skip that source and report it. Never write zeros or estimates in place of missing data.
Read only order references and totals from the CRM. Never copy names, phone numbers or health details.

## 1. Sales

Rules:
- Paid Shopify orders, dated by order time in Asia/Kuala_Lumpur, valued at `amount_paid`. Pharmacy sales are a separate step, below.
- Gut: at least one charged line that is not skin, snow, ovine, collagen or shipping. The whole order then counts as Gut, even with a skin product in it.
- Skin: any other order with a charged skin, snow, ovine or collagen line. Orders with neither are left out. No order counts twice.
- New customer: no earlier paid order of any kind in the CRM. Otherwise returning. The CRM decides this, not the Shopify tag.

From Shopify, get each order's `custom.sales_channel` and `custom.sales_person` metafields for the window
(quote the dates, page until `hasNextPage` is false):

```graphql
query { orders(first: 100, sortKey: CREATED_AT, query: "created_at:>='FROMT00:00:00+08:00' AND created_at:<'DAY_AFTER_TOT00:00:00+08:00'") {
  pageInfo { hasNextPage endCursor }
  nodes { name c: metafield(namespace: "custom", key: "sales_channel") { value } p: metafield(namespace: "custom", key: "sales_person") { value } } } }
```

In the CRM database, with the tags as `[["#1234","WhatsApp","Name"], ...]`:

```sql
with tags as (
  select t->>0 as ref, t->>1 as ch, t->>2 as person from jsonb_array_elements('TAGS'::jsonb) t
), o as (
  select o.*, (o.ordered_at at time zone 'Asia/Kuala_Lumpur')::date as d
  from orders o
  where o.source = 'shopify' and o.status = 'paid'
    and o.ordered_at >= 'FROM 00:00+08' and o.ordered_at < 'DAY_AFTER_TO 00:00+08'
), p as (
  select o.*,
    exists (select 1 from order_lines l where l.order_id = o.id and l.line_total > 0 and l.title !~* 'skin|snow|ovine|collagen|shipping') as gut,
    exists (select 1 from order_lines l where l.order_id = o.id and l.line_total > 0 and l.title ~* 'skin|snow|ovine|collagen') as skin
  from o
), c as (
  select o.d, o.amount_paid, coalesce(t.person, 'Not tagged') as person,
    case when o.gut then case t.ch when 'Facebook' then 'Facebook' when 'Leeping' then 'Lee Ping (KOL)' else 'WhatsApp (click-to-WA ads)' end
         when t.ch = 'Facebook' then 'Facebook (Skin)' else 'WhatsApp (Skin)' end as channel,
    not exists (select 1 from orders x where x.customer_id = o.customer_id and x.status = 'paid' and x.ordered_at < o.ordered_at) as is_new
  from p o left join tags t on t.ref = o.display_ref
  where o.gut or o.skin
)
select json_agg(r) from (
  select d, channel, person,
    coalesce(sum(amount_paid) filter (where is_new), 0) as new_sales,
    coalesce(sum(amount_paid) filter (where not is_new), 0) as repeat_sales,
    count(*) filter (where is_new) as new_orders,
    count(*) filter (where not is_new) as repeat_orders
  from c group by 1, 2, 3 order by 1, 2, 3) r;
```

Orders with no channel tag count under the project's WhatsApp, as "Not tagged". Then in the race report database:

```sql
select sync_sales('FROM', 'TO', array['Facebook', 'WhatsApp (click-to-WA ads)', 'Lee Ping (KOL)', 'Facebook (Skin)', 'WhatsApp (Skin)'], 'ROWS'::jsonb);
```

### Pharmacy (O2O) sales

Outlet sales are in the CRM as `source = 'pharmacy_import'`, loaded when someone uploads the outlet report, so they arrive in batches.
Sync them separately, up to the latest pharmacy order date in the CRM. Start from the first day of last month, or from the day after the
race report's pharmacy sales stop if that is earlier, but never before 2026-11-25. If the start is after the end, there is nothing new: skip.
One call covers at most 62 days, so split a longer range.
Never go past that date: later days are not zero, they are not uploaded yet. Report the date the figures reach.

Use the query above with `o.source = 'pharmacy_import'`, without the tags, with channel `Pharmacy (O2O)` and person `Pharmacy outlets`, keeping only `o.gut` rows. Report any pharmacy order that is skin only: it has no channel yet. Then:

```sql
select max((ordered_at at time zone 'Asia/Kuala_Lumpur')::date) from orders where source = 'pharmacy_import' and status = 'paid';  -- CRM
select sync_sales('FROM', 'LATEST', array['Pharmacy (O2O)'], 'ROWS'::jsonb);  -- race report
```

## 2. New enquiries

For each day, `get_conversions_report` with `view=ads`, `start_date = end_date = day`, `compare=false`:

- Facebook = `current.leads` for channel `fb_messenger-329081690297879` (`page_size=25`, all pages), minus the O2O leads.
- WhatsApp = `current.leads` summed over `wa_api-101548509553276`, `wa_api-1061197103745940` and `wa_api-1068212056375764`
  (`page_size=25`, all pages), minus the leads of ads that are recruitment (name contains 招聘) or skin
  (name contains ovine, collagen, skin, snow, 皮肤, 羊胎素 or 湿疹, or `source_id` ends in `0643`).
  Ad names can arrive garbled (UTF-8 read as Latin-1); decode them before matching, and judge new ads by what they advertise.
- Also take the O2O leads off WhatsApp.
- Facebook (Skin) = `current.leads` for channel `fb_messenger-590794247461600`, the Skin page. Every ad seen there so far is skin.
- WhatsApp (Skin) = the skin leads taken off WhatsApp above, on the same numbers. Recruitment leads are dropped. Every WhatsApp lead must
  land in exactly one of WhatsApp, WhatsApp (Skin), Pharmacy (O2O) or recruitment: check that they add up to the total.
  A dedicated Skin number is planned. Once Alwin confirms it, count all its ad leads here.
- Pharmacy (O2O) = leads, on Facebook and WhatsApp together, of ads with "O2O" in the name.

Do not use the inbox "new tickets" or "new contacts" counts: they jump by thousands on bulk sends.
Strive has no usable Facebook ad leads before 2026-12-01, and none for WhatsApp before 2026-12-09. Write nothing for those days.

```sql
select sync_enquiries('[{"d":"2026-12-30","channel":"Facebook","n":35},{"d":"2026-12-30","channel":"Facebook (Skin)","n":21},{"d":"2026-12-30","channel":"Pharmacy (O2O)","n":15}]'::jsonb);
```

## 3. Ad spend

"NuSpring Meta Ads" is the Meta account "NuSpring+ GUTWELL", id `319342754533708`. The team's own figures leave out the
partner-pharmacy (O2O) campaigns: account spend minus O2O campaigns matched the keyed spend for 1 to 22 Nov and 2 to 3 Dec 2026 to
within RM9 a day (0.1% in total). Leads do not match as closely: for 1 to 19 Nov this rule gives 903 against 739 keyed, and the
reason is not known.

With `ads_get_ad_entities`, `time_increment="1"`, fields `amount_spent` and
`actions:onsite_conversion.messaging_conversation_started_7d`:

1. `level=ad_account` for the window gives the daily account totals.
2. `level=campaign` with `amount_spent` above 0 gives every campaign per day. Follow `pagination.next_cursor` to the end.
   The campaign totals must add up to the account total for each day; if they do not, stop and report it.
3. Per day: "NuSpring Meta Ads" = account total minus campaigns with "O2O" or "HIRING" in the name.
   "Pharmacy (O2O) Ads" = the campaigns with "O2O" in the name. Leads = the same, for conversations started.

Large results are saved to a file; add them up with a script. A day with no spend is written as 0.

```sql
select sync_ads('[{"d":"2026-12-30","account":"NuSpring Meta Ads","spend":717.06,"leads":41},{"d":"2026-12-30","account":"Pharmacy (O2O) Ads","spend":98.30,"leads":17}]'::jsonb);
```

"Lee Ping Ads" is a separate Meta account that is not connected yet. Do not sync it; it stays keyed. Campaigns named Lee Ping inside
GUTWELL are part of "NuSpring Meta Ads".

"NuSpring Skin Ads" is the Meta account "NuSpring Skin", id `1053887763867073`. On 1 Jan 2027 Meta had not enabled it for this connection, so its
spend is keyed by hand. Each run, check `is_ads_mcp_enabled` in `ads_get_ad_accounts`. While it is false, write nothing for it, not even 0.
Once it is true, sync the daily account total minus "HIRING" campaigns, and report that it now works so the earlier days can be filled in.
Do not use the spend shown in Strive: it only covers ads that brought a lead that day.

## 4. Website sales

In the race report database, for the same 7 days:

```sql
select run_website_sync('FROM', 'TO', false);  -- returns an id; p_dry_run = true reports without writing
select status_code, error_msg, content from net._http_response where id = ID;  -- a few seconds later
```

Status 200 with `"written": true` is a success; anything else wrote nothing and must be reported. Rules: orders with a payment date that are
not cancelled, refunded or failed, dated by order time in Malaysia, total less refunds, split into `Website` and `Website (Skin)` by the rule in section 1. Both are written together; the response lists them as
`days.gut` and `days.skin`. The Gut side gave
exactly the keyed website sales for 1 to 24 Nov 2026 (RM5,432). The shop key is in the function's secrets `WOO_URL`, `WOO_KEY` and `WOO_SECRET`; never read or print them.
