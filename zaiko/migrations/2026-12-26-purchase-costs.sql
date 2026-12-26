-- Apply after 2026-12-25-purchase.sql. Existing totals remain valid.
begin;
alter table public.inventory_purchase_facts
  add column channel_fee numeric(12,0) check(channel_fee>=0),
  add column shipping numeric(12,0) check(shipping>=0),
  add column fba_fee numeric(12,0) check(fba_fee>=0),
  add column other_fee numeric(12,0) check(other_fee>=0),
  add column partial_refund numeric(12,0) check(partial_refund>=0),
  add constraint purchase_cost_total check (
    num_nonnulls(channel_fee,shipping,fba_fee,other_fee)=0 or
    (sale_id>0 and num_nonnulls(channel_fee,shipping,fba_fee,other_fee)=4
      and extra is not null and extra=channel_fee+shipping+fba_fee+other_fee)
  );
commit;
