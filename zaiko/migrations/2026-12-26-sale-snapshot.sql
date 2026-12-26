-- After purchase facts. Keep historical observations separate from editable corrections.
begin;
create table public.inventory_sale_specs (
 sale_id bigint primary key,
 item_id text not null,
 model text, spec text, captured_at timestamptz not null default now()
);
alter table public.inventory_sale_specs enable row level security;
revoke all on public.inventory_sale_specs from public,anon,authenticated;
grant select on public.inventory_sale_specs to authenticated;
create policy sale_specs_read on public.inventory_sale_specs for select to authenticated using(public.inv_is_admin());
create function public.inv_capture_sale_spec() returns trigger
language plpgsql security definer set search_path = pg_catalog,public as $$
begin
 insert into public.inventory_sale_specs(sale_id,item_id,model,spec)
 select new.id,i.id,coalesce(nullif(trim(p.model),''),i.model),
 case when nullif(trim(to_jsonb(p)->>'cpu'),'') is not null and nullif(trim(to_jsonb(p)->>'memory_size'),'') is not null
 and nullif(trim(to_jsonb(p)->>'storage_capacity'),'') is not null
 then concat_ws('/',to_jsonb(p)->>'cpu',to_jsonb(p)->>'memory_size',to_jsonb(p)->>'storage_capacity') else p.spec end
 from public.inventory_items i left join public.inventory_products p on p.code=i.product_code
 where i.id=new.ref_id on conflict (sale_id) do nothing;
 return new;
end $$;
revoke all on function public.inv_capture_sale_spec() from public,anon,authenticated;
create trigger inventory_capture_sale_spec after insert on public.inventory_transactions
 for each row when (new.ref_kind='item' and new.action='売却')
 execute function public.inv_capture_sale_spec();
commit;
