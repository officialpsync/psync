-- One versioned product or program catalog per gym. An empty array is a saved empty catalog.
create table public.marketing_catalogs (
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('products', 'programs')),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  version integer not null default 1 check (version > 0),
  primary key (org_id, kind)
);

alter table public.marketing_catalogs enable row level security;
revoke all on public.marketing_catalogs from public, anon, authenticated;
grant select, insert on public.marketing_catalogs to authenticated;
grant update (items, version) on public.marketing_catalogs to authenticated;

-- Match the Marketing route's leads permission, including individual staff overrides.
create policy "Marketing staff manage their gym catalogs" on public.marketing_catalogs
for all to authenticated using (
  exists (
    select 1 from public.user_roles r
    where r.user_id = (select auth.uid()) and r.org_id = marketing_catalogs.org_id
    and (
      coalesce(r.staff_role::text, r.role::text, 'owner') = 'owner'
      or case when jsonb_typeof(to_jsonb(r.permissions)->'leads') = 'boolean'
        then (to_jsonb(r.permissions)->>'leads')::boolean
        else coalesce(r.staff_role::text, r.role::text) in ('manager', 'receptionist') end
    )
  )
);

alter publication supabase_realtime add table public.marketing_catalogs;
