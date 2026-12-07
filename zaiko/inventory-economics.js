/* 内部画面専用。価格順は選択販路、それ以外では一覧の楽天→Amazonの順。 */
function listSalePrice(row) {
  if (row.kind === 'qty') return Number(row.m.unit_price) > 0 ? Number(row.m.unit_price) : null;
  const channel = chanTab();
  if (SELL_KEYS.includes(channel)) return chPrice(row.i, channel);
  return chPrice(row.i, 'rakuten') ?? chPrice(row.i, 'amazon');
}

function inventorySortControl() {
  const modes = [['new','新着順'],['old','古い順']];
  if (canAdmin()) modes.push(['high','価格の高い順'],['low','価格の安い順']);
  modes.push(['id','管理番号順']);
  return '<label title="販売先指定時はその販路の価格。通常は楽天、未設定ならAmazon。数量品は一覧の単価。">並び替え <select id="f-sort" class="input" style="width:auto" onchange="setSort(this.value)">' +
    modes.map(([key,label]) => '<option value="'+key+'"'+(ui.sort===key?' selected':'')+'>'+label+'</option>').join('')+'</select></label>';
}

function minimumSalePrice(cost, st) {
  if (![cost, st.fee_rate, st.fixed_cost, st.shipping_cost].every(x => Number.isFinite(x) && x >= 0) || st.fee_rate >= 1 || cost <= 0) return null;
  const estimate = (cost + st.fixed_cost + st.shipping_cost) / (1 - st.fee_rate);
  const floor = Math.floor(estimate);
  if (!Number.isSafeInteger(floor+1)) return null;
  return profitAt(floor, cost, st).profit >= 0 ? floor : floor+1;
}

function itemEconomics(i) {
  if (!canAdmin()) return '';
  const channels = SELL_KEYS.includes(chanTab()) ? [chanTab()] : ['rakuten','amazon'];
  const summary = channels.map(ch => {
    const s = chanSetting(ch) || {};
    const f = effectiveFee(ch);
    const shipping = shipFor({shipSize:prod(i.product_code)?.shipping_size},ch);
    const st = {fee_rate:f.rate, fixed_cost:s.fixed_cost == null ? null : Number(s.fixed_cost), shipping_cost:shipping.cost};
    const cost = i.price > 0 && i.purchase_fee != null ? costOf(i) : null;
    const floor = minimumSalePrice(cost, st);
    const price = chPrice(i,ch);
    const gain = floor != null && price != null ? profitAt(price,cost,st).profit : null;
    return '<div><strong>'+esc(chanLabel(ch))+'</strong>　'+(floor == null ? '算出不可（費用未設定）' : yen(floor))+
      (gain == null ? '' : '<div class="'+(gain<0?'minus':'')+'">'+(gain<0?'赤字見込み ':'想定利益 ')+yen(Math.round(gain))+'</div>')+
      (floor == null ? '' : '<div class="meta">仕入原価 '+yen(cost)+'・固定費 '+yen(st.fixed_cost)+'・送料 '+yen(st.shipping_cost)+'・手数料 '+esc(pctOf(f.rate))+'%（'+esc(f.how)+'）</div>')+'</div>';
  }).join('');
  return '<details onclick="event.stopPropagation()"><summary>損益分岐価格</summary>'+summary+'<small>登録費用による試算。この価格を下回ると赤字になります。</small></details>';
}
