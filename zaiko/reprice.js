/* 8EC: 販売予定価格のまとめて改定。
   手元にある個体（在庫・出品中）を並べ、値下げ率か手入力で新しい価格を決めて一度に保存する。
   保存は既存の inv_item_price（履歴が残り、価格の確認は自動で外れる）。
   モールの掲載価格はここでは変えない。 */
'use strict';
(function (root) {
  /* pct% 下げて100円未満を切り捨てる。最低販売価格より下げない。値上げはしない。 */
  function cut(base, pct, floor) {
    if (!(base > 0)) return null;
    let v = Math.floor(base * (100 - pct) / 100 / 100) * 100;
    if (floor > 0 && v < floor) v = Math.min(base, Math.ceil(floor / 100) * 100);
    return v > 0 ? v : null;
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { cut }; return; }
  root.Reprice = { cut };
})(typeof window !== 'undefined' ? window : globalThis);

let repriceState = null;   // { channel, minDays, q, next: { 管理番号: 入力値 } }
function repriceButton() {
  return canAdmin() ? '<button class="btn restock-shortcut" onclick="openReprice()">価格改定</button>' : '';
}
function repriceRows() {
  const st = pricingSetting(repriceState.channel);
  const q = repriceState.q.trim().toLowerCase();
  return db.items.filter(i => IN_STOCK.includes(i.status)).map(i => {
    const m = prod(i.product_code) || {};
    const plan = planOf(i), listed = chPrice(i, repriceState.channel), cost = costOf(i);
    return { i, name: m.name || i.name || '', plan, listed, cost,
      floor: cost > 0 ? minimumSalePrice(cost, st) : null,
      days: i.created_at ? Math.max(0, Math.floor((Date.now() - Date.parse(i.created_at)) / 86400000)) : null };
  }).filter(r => (r.days == null ? repriceState.minDays === 0 : r.days >= repriceState.minDays)
      && (!q || [r.i.id, r.i.product_code, r.name, r.i.maker, r.i.model].filter(Boolean).join(' ').toLowerCase().includes(q)))
    .sort((a, b) => (b.days || 0) - (a.days || 0));
}
/* 変えたものだけ */
function repriceChanges() {
  return db.items.filter(i => IN_STOCK.includes(i.status)).flatMap(i => {
    const raw = repriceState.next[i.id];
    const v = raw == null || String(raw).trim() === '' ? null : Number(raw);
    return v != null && Number.isSafeInteger(v) && v > 0 && v !== planOf(i) ? [{ i, from: planOf(i), to: v }] : [];
  });
}
function openReprice() {
  if (!canAdmin()) { toast('価格改定は管理者だけができます'); return; }
  repriceState = { channel: 'rakuten', minDays: 30, q: '', next: {} };
  openModal('価格改定', `
    <p class="meta" style="margin-bottom:10px">手元の在庫を古い順に並べています。変えるのは<strong>販売予定価格</strong>だけです。
      楽天・Amazonの掲載価格は、CSVを出して各サイトで直してください。</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
      <select class="input" style="width:auto" aria-label="在庫日数" onchange="repriceSet('minDays',Number(this.value))">
        ${[0, 30, 60, 90, 180].map(d => `<option value="${d}"${d === 30 ? ' selected' : ''}>${d ? d + '日以上' : 'すべて'}</option>`).join('')}</select>
      <select class="input" style="width:auto" aria-label="基準の販路" onchange="repriceSet('channel',this.value)">
        <option value="rakuten">楽天の条件</option><option value="amazon">Amazonの条件</option></select>
      <input class="input" style="width:auto" placeholder="商品名・型番・管理番号" aria-label="検索" oninput="repriceSet('q',this.value)">
      <button class="btn sm" onclick="repriceCut(5)">表示中を5%下げる</button>
      <button class="btn sm" onclick="repriceCut(10)">10%下げる</button>
      <button class="btn sm ghost" onclick="repriceClear()">入力を消す</button>
    </div>
    <div id="rpList"></div>`,
    [['閉じる', 'closeModal()', 'btn ghost'], ['変更分をCSVで出す', 'repriceCsv()', 'btn ghost'],
     ['保存する', 'saveReprice()', 'btn lime', 'rpSave']]);
  paintReprice();
}
function repriceSet(k, v) { repriceState[k] = v; paintReprice(); }
function paintReprice() {
  const rows = repriceRows();
  $('rpList').innerHTML = `<p class="meta" id="rpCount"></p>
    <div style="overflow-x:auto"><table class="t"><thead><tr><th>商品</th><th>日数</th><th>原価</th><th>最低価格</th>
      <th>掲載価格</th><th>いまの予定</th><th>新しい価格</th></tr></thead><tbody>${rows.map(r => `<tr>
      <td>${esc(r.name)}<div class="meta">${esc(r.i.id)}</div></td><td class="num">${r.days == null ? '—' : r.days}</td>
      <td class="num">${r.cost > 0 ? yen(r.cost) : '—'}</td><td class="num">${yen(r.floor)}</td>
      <td class="num">${yen(r.listed)}</td><td class="num">${yen(r.plan)}</td>
      <td><input class="input num" style="width:7.5em" inputmode="numeric" data-id="${esc(r.i.id)}" aria-label="新しい価格"
        value="${esc(repriceState.next[r.i.id] ?? '')}" oninput="repriceInput(this)"></td></tr>`).join('')}</tbody></table></div>`;
  $('rpList').querySelectorAll('input[data-id]').forEach(el => repriceMark(el));
  repriceCount(rows.length);
}
function repriceInput(el) { repriceState.next[el.dataset.id] = el.value.replace(/[^0-9]/g, ''); repriceMark(el); repriceCount(); }
/* 最低価格を割る入力は赤くする（止めはしない） */
function repriceMark(el) {
  const i = db.items.find(x => x.id === el.dataset.id);
  const floor = i && costOf(i) > 0 ? minimumSalePrice(costOf(i), pricingSetting(repriceState.channel)) : null;
  el.style.borderColor = el.value && floor && Number(el.value) < floor ? '#c0392b' : '';
}
function repriceCount(shown) {
  if (shown != null) $('rpCount').dataset.shown = shown;
  $('rpCount').textContent = `表示 ${$('rpCount').dataset.shown}台／変更 ${repriceChanges().length}台。赤枠は最低価格より下です。`;
}
function repriceCut(pct) {
  for (const r of repriceRows()) {
    const v = window.Reprice.cut(r.plan ?? r.listed, pct, r.floor);
    // 原価が無いと下限が分からないので、まとめての値下げはしない
    if (v != null && r.floor != null && v !== (r.plan ?? r.listed)) repriceState.next[r.i.id] = String(v);
  }
  paintReprice();
}
function repriceClear() { repriceState.next = {}; paintReprice(); }
function repriceCsv() {
  const list = repriceChanges();
  if (!list.length) { toast('変更がありません'); return; }
  const rows = [['管理番号', '商品コード', '商品名', '旧価格', '新価格', '楽天掲載価格', 'Amazon掲載価格']]
    .concat(list.map(c => [c.i.id, c.i.product_code || '', (prod(c.i.product_code) || {}).name || c.i.name || '',
      c.from ?? '', c.to, chPrice(c.i, 'rakuten') ?? '', chPrice(c.i, 'amazon') ?? '']));
  window.EightCsv.download('価格改定.csv', window.EightCsv.blob(window.EightCsv.build(rows)));
}
async function saveReprice() {
  const count = repriceChanges().length;
  if (!count) { toast('変更がありません'); return; }
  if (!confirm(`${count}台の販売予定価格を保存します。よろしいですか？`)) return;
  const btn = $('rpSave'); btn.disabled = true;
  await loadAll();                       // 原価を古い値で上書きしないように読み直す
  let ok = 0; const failed = [];
  for (const c of repriceChanges()) {
    const { error } = await sb.rpc('inv_item_price',
      { p_item_id: c.i.id, p_price: c.i.price, p_fee: c.i.purchase_fee, p_plan: c.to });
    if (error) failed.push(`${c.i.id}: ${error.message}`); else { ok++; delete repriceState.next[c.i.id]; }
  }
  await loadAll(); render(); paintReprice(); btn.disabled = false;
  toast(failed.length ? `${ok}台保存、${failed.length}台は失敗（${failed[0]}）` : `${ok}台の価格を保存しました`);
}
