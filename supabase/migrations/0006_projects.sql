-- Projects (Gut Health, Skin Health) sit above channels, ad accounts and targets. Everything that exists today is Gut.
-- Safe to run before the app that uses it is live: every new column defaults to 'gut'.
create table public.projects (
  key text primary key check (key ~ '^[a-z0-9-]+$' and key <> 'all'),
  name text not null,
  sort_order int not null default 0
);
insert into public.projects (key, name, sort_order) values ('gut', 'Gut Health', 1), ('skin', 'Skin Health', 2);

grant select, insert, update, delete on public.projects to authenticated;
grant all on public.projects to service_role;
alter table public.projects enable row level security;
create policy "approved read" on public.projects for select to authenticated using ((select public.is_approved()));
create policy "admin write" on public.projects for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

alter table public.channels add column project text not null default 'gut' references public.projects (key);
alter table public.ad_accounts add column project text not null default 'gut' references public.projects (key);

-- One target per month and project
alter table public.monthly_targets add column project text not null default 'gut' references public.projects (key);
alter table public.monthly_targets drop constraint monthly_targets_pkey, add primary key (month, project);
