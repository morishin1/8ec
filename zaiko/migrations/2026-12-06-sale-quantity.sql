-- 販売・発送から同一商品コード・販売先の未発送数を訂正する。
-- 個体の販売・販売取消・履歴は既存の処理を通す。
create or replace function public.inv_sale_quantity_state(p_source_id text)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  src public.inventory_items;
  pending jsonb;
  available jsonb;
begin
  if not public.inv_can_edit() then raise exception '販売数を変更する権限がありません'; end if;
  select i.* into src from public.inventory_items i
   where i.id = p_source_id and (to_jsonb(i)->>'deleted_at') is null and status = '売却済';
  if not found or src.product_code is null then
    raise exception 'この販売は変更されています。販売一覧を更新してください';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'version', i.updated_at,
      'undoable', coalesce(u.info->>'back' in ('在庫','出品中'), false)
        and jsonb_array_length(coalesce(u.info->'orders','[]'::jsonb)) = 0
        and not exists (select 1 from public.inventory_contract_fulfillments f
                         where f.item_id = i.id and f.status <> '解除'))
      order by i.id collate "C"), '[]'::jsonb)
    into pending
    from public.inventory_items i
    cross join lateral public.inv_item_sell_undo_info(i.id) u(info)
   where i.product_code = src.product_code and i.sold_channel is not distinct from src.sold_channel
     and (to_jsonb(i)->>'deleted_at') is null and i.status = '売却済' and i.shipped_at is null;

  select coalesce(jsonb_agg(i.id order by i.id collate "C"), '[]'::jsonb)
    into available from public.inventory_items i
   where i.product_code = src.product_code and (to_jsonb(i)->>'deleted_at') is null and i.status in ('在庫','出品中')
     and not exists (select 1 from public.inventory_contract_fulfillments f
                      where f.item_id = i.id and f.status <> '解除')
     and not exists (select 1 from public.inventory_sale_orders o
                      where o.item_id = i.id and o.status <> 'キャンセル');

  return jsonb_build_object('source', src.id, 'code', src.product_code, 'channel', src.sold_channel,
    'price', src.sold_price, 'pending', pending, 'available', available);
end $$;

create or replace function public.inv_sale_quantity_apply(
  p_source_id text, p_expected jsonb, p_add boolean, p_item_ids text[]
) returns integer language plpgsql security invoker set search_path = public as $$
declare
  code text;
  snapshot jsonb;
  eligible text[];
  target text;
  n integer := cardinality(p_item_ids);
  price numeric;
  channel text;
begin
  if not public.inv_can_edit() then raise exception '販売数を変更する権限がありません'; end if;
  if p_add is null or coalesce(n,0) = 0
     or n <> (select count(distinct id) from unnest(p_item_ids) a(id)) then
    raise exception '変更する管理番号を選び直してください';
  end if;
  select i.product_code into code from public.inventory_items i
   where i.id = p_source_id and (to_jsonb(i)->>'deleted_at') is null;
  if code is null or code is distinct from (p_expected->>'code') then
    raise exception '対象商品が変わりました。最新の在庫を確認してください';
  end if;
  -- 並行する数量変更・個体の売却・発送と同じ行ロックで調停する。
  perform 1 from public.inventory_items i where i.product_code = code and (to_jsonb(i)->>'deleted_at') is null
    order by i.id collate "C" for update;
  snapshot := public.inv_sale_quantity_state(p_source_id);
  if snapshot is distinct from p_expected then
    raise exception '販売数または販売条件が変わりました。最新の内容で選び直してください';
  end if;
  if p_add then
    price := (snapshot->>'price')::numeric;
    channel := snapshot->>'channel';
    if price is null or price < 1 or price >= 100000000 or nullif(btrim(channel),'') is null then
      raise exception '基準にする販売の販売先と実売価格を登録してください';
    end if;
    select array(select jsonb_array_elements_text(snapshot->'available')) into eligible;
  else
    select array(select entry->>'id' from jsonb_array_elements(snapshot->'pending') entry
                  where (entry->>'undoable')::boolean) into eligible;
  end if;
  if not (p_item_ids <@ eligible) then
    raise exception '対象の在庫または発送状態が変わりました。管理番号を選び直してください';
  end if;
  foreach target in array p_item_ids loop
    if not p_add then
      perform public.inv_item_sell_undo(target, '販売数の訂正');
    elsif channel = any(public.inv_sell_channels()) then
      perform public.inv_item_sell_channel(target, channel, price, '同商品の追加販売');
    else
      -- 旧データの販売先（例「Amazon」「楽天」）も基準となった販売と同じ値で記録する。
      perform public.inv_item_sell(target, channel, price::text, '同商品の追加販売');
    end if;
  end loop;
  return n;
end $$;

revoke all on function public.inv_sale_quantity_state(text),
  public.inv_sale_quantity_apply(text,jsonb,boolean,text[]) from public, anon, service_role;
grant execute on function public.inv_sale_quantity_state(text),
  public.inv_sale_quantity_apply(text,jsonb,boolean,text[]) to authenticated;
