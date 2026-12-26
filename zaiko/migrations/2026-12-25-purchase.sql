-- Supplemental records only. Sale id 0 denotes the unsold item.
begin;
create table public.inventory_purchase_facts (
  fact_key text primary key,
  item_id text not null references public.inventory_items(id),
  sale_id bigint not null check (sale_id >= 0),
  available_on date,
  stage text check(stage in ('検品中','出品待ち','FBA納品中','販売可能','未確認')),
  extra numeric(12,0) check(extra >= 0),
  model text, spec text,
  check (fact_key = item_id || ':' || sale_id::text)
);
alter table public.inventory_purchase_facts enable row level security;
revoke all on public.inventory_purchase_facts from public, anon, authenticated;
grant select, insert, update on public.inventory_purchase_facts to authenticated;
create policy purchase_admin on public.inventory_purchase_facts
  for all to authenticated using (public.inv_is_admin())
  with check (public.inv_is_admin() and (sale_id = 0 or exists (
    select 1 from public.inventory_transactions t where t.id = sale_id
    and t.ref_kind='item' and t.ref_id=item_id and t.action='売却'
  )));
commit;
