-- Run after purchase-costs. Validate again at write time. Never modify stock.
begin;
create function public.inv_apply_purchase_refund(p_item text,p_sale bigint,p_total bigint,p_old bigint,
 p_channel text,p_order text,p_line text,p_unit text) returns void
 language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
 it public.inventory_items%rowtype;
 info jsonb;
 k text:=p_item||':'||p_sale;
 channels text[];
begin
 if public.inv_is_admin() is not true then raise exception 'admin only'; end if;
 channels:=case p_channel when 'amazon' then array['amazon','amazon.co.jp']
 when 'rakuten' then array['rakuten','楽天','楽天市場'] else array[]::text[] end;
 select * into strict it from public.inventory_items where id=p_item for update;
 if (it.status='売却済' and it.deleted_at is null and lower(trim(it.sold_channel))=any(channels)
   and p_total>p_old and p_old>=0 and p_total<it.sold_price and
   p_sale=(select id from public.inventory_transactions where ref_id=p_item and ref_kind='item'
    and action in ('売却','売却取消') order by occurred_at desc,id desc limit 1)
   and exists(select 1 from public.inventory_transactions where id=p_sale and action='売却')) is not true
 then raise exception 'sale mismatch'; end if;
 info:=to_jsonb(public.inv_item_sell_undo_info(p_item_id=>p_item));
 if (select count(*) from jsonb_array_elements(info->'orders') o
   where lower(trim(o->>'channel'))=any(channels) and o->>'order_number'=p_order
   and o->>'line_number'=p_line and o->>'unit_no'=p_unit)<>1 then raise exception 'order mismatch'; end if;
 insert into public.inventory_purchase_facts(fact_key,item_id,sale_id,partial_refund,available_on)
 select k,p_item,p_sale,p_total,(select available_on from public.inventory_purchase_facts
 where fact_key=p_item||':0' and stage='販売可能')
 where p_old=0 or exists(select 1 from public.inventory_purchase_facts where fact_key=k)
 on conflict(fact_key) do update set partial_refund=excluded.partial_refund
 where coalesce(inventory_purchase_facts.partial_refund,0)=p_old;
 if not found then raise exception 'refund changed'; end if;
end $$;
revoke all on function public.inv_apply_purchase_refund(text,bigint,bigint,bigint,text,text,text,text) from public,anon;
grant execute on function public.inv_apply_purchase_refund(text,bigint,bigint,bigint,text,text,text,text) to authenticated;
commit;
