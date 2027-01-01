-- Skin Health channels and ad account. Run only once the app with the project switch is live:
-- an older version of the app would add these figures to the Gut totals.
insert into public.ad_accounts (name, project, sort_order) values ('NuSpring Skin Ads', 'skin', 11) on conflict (name) do nothing;
insert into public.channels (name, kind, owned, project, ad_account_id, sort_order)
  select v.name, v.kind, true, 'skin', case when v.kind = 'chat' then a.id end, v.sort_order
  from (values ('Facebook (Skin)', 'chat', 11), ('WhatsApp (Skin)', 'chat', 12), ('Website (Skin)', 'marketplace', 13)) v (name, kind, sort_order)
  cross join public.ad_accounts a where a.name = 'NuSpring Skin Ads'
  on conflict (name) do nothing;
