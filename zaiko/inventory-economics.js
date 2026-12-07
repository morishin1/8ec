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

let salesReviewCodes = [];
let salesReviewRequest = 0;
function salesReviewButton(code) {
  if (!canAdmin() || (arguments.length && !code)) return '';
  return '<button class="btn sm ghost" data-code="'+esc(code || '')+'" onclick="openSalesReview(this.dataset.code)">販売実績を分析</button>';
}
async function openSalesReview(code) {
  if (!canAdmin()) return;
  const selected = [...selCodes(), ...selItemRows().map(i => i.product_code)].filter(Boolean);
  const targets = code ? [code] : selected.length ? selected :
    (ui.listMode === 'model' ? listFiltered().map(p=>p.code) : unitsFiltered().map(r=>r.m?.code));
  salesReviewCodes = [...new Set(targets.filter(Boolean))];
  const request = ++salesReviewRequest;
  openModal('販売実績を分析', '<p id="sales-review-loading">自社の成約履歴を確認しています…</p>', [['閉じる','closeModal()']]);
  if (!ui.loaded && !await loadAll()) {
    if (request === salesReviewRequest && $('sales-review-loading')) $('modalBody').textContent = '在庫の取得に失敗しました。閉じて再試行してください。';
    return;
  }
  await loadSoldAt();
  if (request !== salesReviewRequest || !$('sales-review-loading') || !$('modal').classList.contains('on') || !canAdmin()) return;
  if (db.soldErr) {
    $('modalBody').textContent = '販売履歴の取得に失敗しました。閉じて再試行してください。';
    return;
  }
  $('modalBody').innerHTML = '<p>対象 '+salesReviewCodes.length+'商品　出典：自社の売却記録</p>'+
    '<label>集計期間 <select class="input" style="width:auto" onchange="paintSalesReview(Number(this.value))">'+
    [7,30,90,180,365].map(n=>'<option value="'+n+'"'+(n===90?' selected':'')+'>'+n+'日</option>').join('')+
    '</select></label><div id="sales-review-data"></div>';
  paintSalesReview(90);
}
function salesGroupsFor(codes, days, now) {
  const wanted = new Set(codes), groups = new Map();
  const start = now-days*86400000;
  for (const it of db.items) {
    if (!wanted.has(it.product_code) || it.deleted_at || it.status!=='売却済' || !(it.sold_price>0)) continue;
    const date = db.soldAt?.[it.id], time = Date.parse(date);
    if (!Number.isFinite(time) || time<start || time>now) continue;
    const key = JSON.stringify([it.product_code,it.sold_channel]);
    if (!groups.has(key)) groups.set(key,{code:it.product_code,channel:it.sold_channel,rows:[]});
    groups.get(key).rows.push({id:it.id,date,price:Number(it.sold_price),time});
  }
  return [...groups.values()].map(g=>{
    g.rows.sort((a,b)=>b.time-a.time || a.id.localeCompare(b.id));
    const prices=g.rows.map(r=>r.price).sort((a,b)=>a-b), mid=Math.floor(prices.length/2);
    return {...g,median:(prices[mid]+prices[Math.floor((prices.length-1)/2)])/2};
  });
}
function paintSalesReview(days) {
  if (!canAdmin()) return;
  const groups=salesGroupsFor(salesReviewCodes,days,Date.now());
  const box=$('sales-review-data');
  if (!box) return;
  box.innerHTML=groups.length ? groups.map(g=>{
    const name=prod(g.code)?.model || g.code;
    return '<details><summary>'+esc(name)+'　'+esc(chanLabel(g.channel)||'販売先不明')+'　成約 '+g.rows.length+
      '件・中央値 '+esc(yen(g.median))+'</summary><table class="t"><thead><tr><th>販売日時</th><th>管理番号</th><th>実売価格</th></tr></thead><tbody>'+
      g.rows.map(r=>'<tr><td>'+esc(fmtDT(r.date))+'</td><td>'+esc(r.id)+'</td><td>'+esc(yen(r.price))+'</td></tr>').join('')+'</tbody></table></details>';
  }).join('') : '<p>この期間に販売日時と実売価格を確認できる成約はありません。</p>';
}
