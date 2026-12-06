-- ローカル検証用。個体や販売履歴を含む検証データを最後にロールバックする。
begin;
insert into public.inventory_members(email,display_name,role) values ('quantity-test@example.test','数量テスト','member');
select set_config('request.jwt.claims','{"email":"quantity-test@example.test"}',true);
insert into public.inventory_products(code,name,model,kind) values
  ('TEST-QTY-ONE','テスト品','同じ型番','individual'),('TEST-QTY-OTHER','別商品','同じ型番','individual');
insert into public.inventory_items(id,name,product_code,status) values
  ('TEST-QTY-A','テスト品','TEST-QTY-ONE','在庫'),('TEST-QTY-B','テスト品','TEST-QTY-ONE','在庫'),
  ('TEST-QTY-C','テスト品','TEST-QTY-ONE','出品中'),('TEST-QTY-D','テスト品','TEST-QTY-ONE','在庫'),
  ('TEST-QTY-E','予約済','TEST-QTY-ONE','販売予約'),('TEST-QTY-F','別商品','TEST-QTY-OTHER','在庫');
set local role authenticated;
do $test$
declare
  snapshot jsonb;
  changed integer;
  failed boolean;
begin
  perform public.inv_item_sell_channel('TEST-QTY-A','amazon',1200,null);
  perform public.inv_item_sell_channel('TEST-QTY-B','amazon',1200,null);
  snapshot := public.inv_sale_quantity_state('TEST-QTY-A');
  assert jsonb_array_length(snapshot->'pending')=2;
  assert snapshot->'available' = '["TEST-QTY-C","TEST-QTY-D"]'::jsonb;

  -- 別商品を混ぜると、正しい管理番号が含まれていても1件も変更しない。
  failed := false;
  begin
    perform public.inv_sale_quantity_apply('TEST-QTY-A',snapshot,true,array['TEST-QTY-C','TEST-QTY-F']);
  exception when raise_exception then failed := true; end;
  assert failed and (select status='出品中' from public.inventory_items where id='TEST-QTY-C');

  changed := public.inv_sale_quantity_apply('TEST-QTY-A',snapshot,true,array['TEST-QTY-C']);
  assert changed=1;
  assert (select status='売却済' and sold_channel='amazon' and sold_price=1200 and shipped_at is null
          from public.inventory_items where id='TEST-QTY-C');
  failed := false;
  begin
    perform public.inv_sale_quantity_apply('TEST-QTY-A',snapshot,true,array['TEST-QTY-D']);
  exception when raise_exception then failed := true; end;
  assert failed and (select status='在庫' from public.inventory_items where id='TEST-QTY-D');

  perform public.inv_item_ship('TEST-QTY-A',true,null);
  perform public.inv_item_ship('TEST-QTY-A',true,null);
  snapshot := public.inv_sale_quantity_state('TEST-QTY-B');
  assert jsonb_array_length(snapshot->'pending')=2 and jsonb_array_length(snapshot->'available')=1;
  assert (select count(*)=1 from public.inventory_transactions where ref_id='TEST-QTY-A' and action='発送完了');

  failed := false;
  begin
    perform public.inv_sale_quantity_apply('TEST-QTY-B',snapshot,false,array['TEST-QTY-A']);
  exception when raise_exception then failed := true; end;
  assert failed;
  perform public.inv_sale_quantity_apply('TEST-QTY-B',snapshot,false,array['TEST-QTY-C']);
  assert (select status='出品中' and sold_price is null from public.inventory_items where id='TEST-QTY-C');
  assert (select count(*)=1 from public.inventory_transactions where ref_id='TEST-QTY-C' and action='売却取消');

  perform set_config('request.jwt.claims','{"email":"read-only@example.test"}',true);
  failed := false;
  begin
    perform public.inv_sale_quantity_state('TEST-QTY-B');
  exception when raise_exception then failed := true; end;
  assert failed;
  failed := false;
  begin
    perform public.inv_sale_quantity_apply('TEST-QTY-B',snapshot,true,array['TEST-QTY-D']);
  exception when raise_exception then failed := true; end;
  assert failed;
end $test$;
rollback;
