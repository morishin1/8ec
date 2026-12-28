-- ============================================================
-- Amazonの注文を在庫につなぐ
--   画面で読み込んだ Amazon の注文（注文レポート／注文確定メール）を
--   inventory_sale_orders（channel='amazon'）へ入れ、在庫を 在庫 → 販売予約 にする。
--   楽天の inv_sale_orders_apply は変えない。
--
--   SKU の照合は完全一致だけ（推測しない）。順番は
--     1. 管理番号（inventory_items.id）……その1台を確保する。別の個体では代用しない
--     2. Amazon出品の商品コード（external_item_code）
--     3. 商品コード（P-00437 など）
--   SKU末尾の「(3)」は台数の表記なので外して照合する。
--
--   明細番号には SKU を使う。メールと注文レポートの両方から同じ注文を入れても二重に減らない。
--   未割当・在庫なしの行は、次の取込でもう一度照合する。
--   何度流しても同じ結果になる。
-- ============================================================
begin;

create or replace function public.inv_amazon_sku_norm(p_sku text)
returns text language sql immutable set search_path = public, pg_catalog as $$
  select nullif(btrim(regexp_replace(coalesce(p_sku,''), '\s*[(（][0-9]+[)）]\s*$', '')), '')
$$;

-- 読むだけ。SKU が何に当たるかと、いま確保できる台数を返す
create or replace function public.inv_amazon_sku_resolve(p_skus text[])
returns table(sku text, kind text, product_code text, item_id text, available integer)
language plpgsql stable security definer set search_path = public, pg_catalog as $$
#variable_conflict use_column
declare
  s text;
  k text;
  it public.inventory_items;
  v_code text;
begin
  if not public.inv_can_edit() then
    raise exception '操作する権限がありません（閲覧のみ）';
  end if;
  foreach s in array coalesce(p_skus, '{}'::text[]) loop
    k := public.inv_amazon_sku_norm(s);
    sku := s; kind := null; product_code := null; item_id := null; available := 0;
    select * into it from public.inventory_items i where i.id = k;
    if found then
      kind := 'item'; item_id := it.id; product_code := it.product_code;
      available := case when it.status = '在庫' then 1 else 0 end;
    else
      v_code := public.inv_listing_product('amazon', k, null);
      if v_code is null then
        select p.code into v_code from public.inventory_products p where p.code = k;
      end if;
      if v_code is not null then
        kind := 'product'; product_code := v_code;
        select count(*) into available from public.inventory_items i
         where i.product_code = v_code and i.status = '在庫';
      end if;
    end if;
    return next;
  end loop;
end $$;

create or replace function public.inv_amazon_orders_apply(p_orders jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  o jsonb;
  v_order text; v_line text; v_sku text;
  v_qty integer; v_unit integer;
  v_price numeric; v_at timestamptz;
  v_cancelled boolean;
  m record;
  v_row public.inventory_sale_orders;
  v_item public.inventory_items;
  v_status text; v_note text;
  v_reserved integer := 0; v_already integer := 0; v_cancelledn integer := 0;
  v_problems jsonb := '[]'::jsonb;
begin
  if not public.inv_can_edit() then
    raise exception '操作する権限がありません（閲覧のみ）';
  end if;
  if p_orders is null or jsonb_typeof(p_orders) <> 'array' then
    raise exception '受注データがありません';
  end if;

  for o in select value from jsonb_array_elements(p_orders) loop
    v_order := nullif(btrim(coalesce(o->>'order_number','')), '');
    v_sku   := nullif(btrim(coalesce(o->>'sku','')), '');
    v_line  := public.inv_amazon_sku_norm(v_sku);
    if v_order is null or v_line is null then continue; end if;
    v_qty       := greatest(coalesce((o->>'qty')::integer, 1), 1);
    v_price     := (o->>'price')::numeric;
    v_at        := (o->>'ordered_at')::timestamptz;
    v_cancelled := coalesce((o->>'cancelled')::boolean, false);

    for v_unit in 1..v_qty loop
      perform pg_advisory_xact_lock(hashtextextended(
        'amazon/' || v_order || '/' || v_line || '/' || v_unit::text, 0));
      select * into v_row from public.inventory_sale_orders
       where channel = 'amazon' and order_number = v_order
         and line_number = v_line and unit_no = v_unit
       for update;

      if v_row.id is not null then
        if v_cancelled and v_row.status <> 'キャンセル' then
          if v_row.item_id is not null then
            select * into v_item from public.inventory_items where id = v_row.item_id for update;
            if v_item.status = '販売予約' then
              perform public.inv_item_op(v_row.item_id, '予約解除', null,
                       'amazon 注文 ' || v_order || ' のキャンセル');
            end if;
          end if;
          update public.inventory_sale_orders set status = 'キャンセル' where id = v_row.id;
          v_cancelledn := v_cancelledn + 1;
          continue;
        end if;
        if v_row.status not in ('未割当','在庫なし') then
          v_already := v_already + 1;
          continue;
        end if;
      end if;

      select * into m from public.inv_amazon_sku_resolve(array[v_sku]);
      v_item := null; v_status := null; v_note := null;

      if v_cancelled then
        v_status := 'キャンセル';
      elsif m.kind is null then
        v_status := '未割当'; v_note := 'SKUに当たる管理番号・商品コードがありません';
      else
        if m.kind = 'item' and v_unit = 1 then
          -- SKUが管理番号そのもの。その1台だけを確保する
          update public.inventory_items set status = '販売予約'
           where id = m.item_id and status = '在庫'
          returning * into v_item;
          if v_item.id is null then
            v_note := 'この管理番号は「在庫」ではありません（手作業で反映済みの可能性があります）';
          else
            insert into public.inventory_transactions (actor, ref_kind, ref_id, label, action, before_value, after_value)
            values (public.inv_actor(), 'item', v_item.id, v_item.name, '販売予約', '在庫',
                    'amazon（注文番号: ' || v_order || '）');
            insert into public.inventory_channels (product_code, item_id, channel, state, sku, note, updated_at)
            values (v_item.product_code, v_item.id, 'amazon', '受注確定', v_order, 'amazon 注文 ' || v_order, now())
            on conflict (item_id, channel) where item_id is not null
            do update set state = excluded.state, sku = excluded.sku, note = excluded.note, updated_at = now();
          end if;
        elsif m.kind = 'item' then
          v_note := '管理番号のSKUは1台分だけ確保します。2台目以降は手で確認してください';
        elsif m.product_code is not null then
          begin
            v_item := public.inv_sale_reserve(m.product_code, 'amazon',
                        v_order || '-' || v_unit, 'amazon 注文 ' || v_order);
          exception when others then
            v_item := null; v_note := sqlerrm;
          end;
        end if;
        if v_item.id is null then
          v_status := '在庫なし'; v_note := coalesce(v_note, '確保できる在庫がありませんでした');
        else
          v_status := '受注'; v_reserved := v_reserved + 1;
        end if;
      end if;

      if v_row.id is null then
        insert into public.inventory_sale_orders
          (channel, order_number, line_number, unit_no, item_code, product_code, item_id,
           price, ordered_at, status, note, raw)
        values ('amazon', v_order, v_line, v_unit, v_sku, m.product_code, v_item.id,
                v_price, v_at, v_status, v_note, o)
        returning * into v_row;
      else
        update public.inventory_sale_orders
           set product_code = m.product_code, item_id = v_item.id, status = v_status, note = v_note
         where id = v_row.id
        returning * into v_row;
      end if;

      if v_status in ('未割当','在庫なし') then
        v_problems := v_problems || jsonb_build_object('id', v_row.id, 'order_number', v_order,
          'sku', v_sku, 'status', v_status, 'note', v_note);
      end if;
    end loop;
  end loop;

  return jsonb_build_object('reserved', v_reserved, 'already', v_already,
    'cancelled', v_cancelledn, 'problems', v_problems);
end $$;

revoke all on function public.inv_amazon_sku_norm(text) from public, anon;
revoke all on function public.inv_amazon_sku_resolve(text[]) from public, anon;
revoke all on function public.inv_amazon_orders_apply(jsonb) from public, anon;
grant execute on function public.inv_amazon_sku_norm(text) to authenticated;
grant execute on function public.inv_amazon_sku_resolve(text[]) to authenticated;
grant execute on function public.inv_amazon_orders_apply(jsonb) to authenticated;

commit;
