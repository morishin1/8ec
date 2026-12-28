/* 8EC: Amazonの注文を取り込む。
   API（SP-API）の資格情報が無いので、Seller Central の注文レポートか注文確定メールを読み込む。
   サーバーへ送るのは 注文番号・SKU・数量・価格・注文日・キャンセル だけ（購入者の情報は送らない）。 */
'use strict';
(function (root) {
  const num = (v) => { const n = Number(String(v == null ? '' : v).replace(/[^\d.-]/g, '')); return String(v || '').trim() && Number.isFinite(n) ? n : null; };
  const iso = (v) => {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T00:00:00+09:00`;
    return /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
  };
  /* 同じ注文・同じSKUが複数行あるときは数量を足す */
  function merge(lines) {
    const map = new Map();
    for (const l of lines) {
      const key = l.order_number + '\t' + l.sku;
      const prev = map.get(key);
      if (!prev) map.set(key, { ...l });
      else { prev.qty += l.qty; prev.cancelled = prev.cancelled && l.cancelled; }
    }
    return [...map.values()];
  }
  /* 注文レポート（タブ区切り）。未出荷注文レポート・全注文レポートの列名を読む */
  function parseReport(rows) {
    const head = rows[0].map(h => String(h).trim().toLowerCase());
    const col = (...names) => names.map(n => head.indexOf(n)).find(i => i >= 0) ?? -1;
    const c = {
      order: col('order-id', 'amazon-order-id'), sku: col('sku'),
      qty: col('quantity-to-ship', 'quantity-purchased', 'quantity'),
      price: col('item-price'), date: col('purchase-date'),
      status: col('item-status'), orderStatus: col('order-status'),
    };
    if (c.order < 0 || c.sku < 0 || c.qty < 0) throw new Error('注文レポートの列（order-id・sku・数量）が見つかりません。');
    const lines = []; let shipped = 0;
    for (const r of rows.slice(1)) {
      const at = (i) => (i < 0 ? '' : String(r[i] == null ? '' : r[i]).trim());
      const status = (at(c.status) + ' ' + at(c.orderStatus)).toLowerCase();
      const cancelled = status.includes('cancel');
      // 出荷済みは手作業で反映されている可能性があるので、在庫を動かさない
      if (!cancelled && /\bshipped\b/.test(status) && !status.includes('unshipped')) { shipped++; continue; }
      const qty = num(at(c.qty)) || 0;
      if (!at(c.order) || !at(c.sku) || (!cancelled && qty < 1)) continue;
      const total = num(at(c.price));
      lines.push({ order_number: at(c.order), sku: at(c.sku), qty: Math.max(1, qty),
        price: total == null ? null : Math.round(total / Math.max(1, qty)), ordered_at: iso(at(c.date)), cancelled });
    }
    return { lines: merge(lines), shipped };
  }
  /* 注文確定メールの本文を貼り付けた場合（複数通まとめて可） */
  function parseMail(text) {
    const flat = String(text || '').replace(/[*＊]/g, '');
    const lines = [];
    for (const block of flat.split(/(?=注文番号\s*[：:])/)) {
      const order = block.match(/^注文番号\s*[：:]\s*(\d{3}-\d{7}-\d{7})/);
      if (!order) continue;
      const date = block.match(/注文日\s*[：:]\s*(\d{4}\/\d{1,2}\/\d{1,2})/);
      for (const part of block.split(/(?=SKU\s*[：:])/).slice(1)) {
        const sku = part.match(/^SKU\s*[：:]\s*([^\s|]+(?:\s?[(（]\d+[)）])?)/);
        if (!sku) continue;
        const qty = num((part.match(/数量\s*[：:]\s*([\d,]+)/) || [])[1]) || 1;
        const total = num((part.match(/価格\s*[：:]\s*[￥¥]?\s*([\d,]+)/) || [])[1]);
        lines.push({ order_number: order[1], sku: sku[1], qty,
          price: total == null ? null : Math.round(total / qty), ordered_at: iso(date && date[1]), cancelled: false });
      }
    }
    return { lines: merge(lines), shipped: 0 };
  }
  function parse(text, csv) {
    const t = String(text || '').replace(/^\uFEFF/, '');
    const first = t.split(/\r?\n/, 1)[0].toLowerCase();
    if (first.includes('\t') && first.includes('order-id')) return parseReport(csv.parse(t, '\t'));
    return parseMail(t);
  }
  const api = { parse, parseMail, parseReport };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.AmazonOrders = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* ---- 画面 ---- */
let amazonPending = null;
function openAmazonOrders() {
  if (!canAdmin()) { toast('注文の取り込みは管理者だけができます'); return; }
  amazonPending = null;
  openModal('Amazonの注文を取り込む', `
    <p class="meta" style="margin-bottom:12px">売れた台数だけ在庫を<strong>在庫 → 販売予約</strong>にします。
      同じ注文をもう一度読み込んでも、在庫は二重に減りません。</p>
    <label class="field" style="margin-bottom:10px"><span>注文レポート（Seller Central の「未出荷注文レポート」）</span>
      <input class="input" type="file" id="azFile" accept=".txt,.tsv"></label>
    <label class="field" style="margin-bottom:10px"><span>または、注文確定メールの本文を貼り付け（複数通まとめて可）</span>
      <textarea class="input" id="azText" rows="5"></textarea></label>
    <p class="meta">手作業で反映済みの注文は入れないでください（もう1台減ります）。</p>
    <div id="azResult" style="margin-top:14px"></div>`,
    [['閉じる', 'closeModal()', 'btn ghost'],
     ['内容を確認', 'checkAmazonOrders()', 'btn ghost'],
     ['在庫に反映', 'applyAmazonOrders()', 'btn lime', 'azGoBtn']]);
  const go = $('azGoBtn'); if (go) go.disabled = true;
  const reset = () => { amazonPending = null; if ($('azGoBtn')) $('azGoBtn').disabled = true; $('azResult').innerHTML = ''; };
  $('azFile').onchange = reset; $('azText').oninput = reset;
}
function amazonError(message) {
  const missing = /does not exist|schema cache|PGRST202|42883/i.test(message);
  $('azResult').innerHTML = `<div class="warnbox"><span class="ms">error</span><div>${esc(missing
    ? 'Amazon取込のSQLがまだ適用されていません（2026-12-28-amazon-orders.sql）。' : message)}</div></div>`;
}
async function checkAmazonOrders() {
  amazonPending = null; $('azGoBtn').disabled = true;
  try {
    const file = $('azFile').files[0];
    const text = file ? window.EightCsv.decode(await file.arrayBuffer()) : $('azText').value;
    const { lines, shipped } = window.AmazonOrders.parse(text, window.EightCsv);
    if (!lines.length) throw new Error('取り込める注文がありません。' + (shipped ? `（出荷済み ${shipped}件は対象外）` : ''));
    const { data, error } = await sb.rpc('inv_amazon_sku_resolve', { p_skus: [...new Set(lines.map(l => l.sku))] });
    if (error) throw error;
    const by = new Map((data || []).map(r => [r.sku, r]));
    amazonPending = lines;
    $('azGoBtn').disabled = false;
    $('azResult').innerHTML = `<p class="meta">明細 ${lines.length}件。まだ在庫は動かしていません。${shipped ? `出荷済み ${shipped}件は対象外です。` : ''}</p>
      <table class="t"><thead><tr><th>注文番号</th><th>SKU</th><th>数量</th><th>照合</th></tr></thead><tbody>${lines.map(l => {
        const m = by.get(l.sku) || {};
        const label = l.cancelled ? 'キャンセル' : !m.kind ? '当たりません' : `${m.item_id || m.product_code}／在庫 ${m.available}台`;
        return `<tr><td class="num">${esc(l.order_number)}</td><td class="meta">${esc(l.sku)}</td><td class="num">${l.qty}</td><td>${esc(label)}</td></tr>`;
      }).join('')}</tbody></table>`;
  } catch (e) { amazonError(e && e.message ? e.message : String(e)); }
}
async function applyAmazonOrders() {
  if (!amazonPending) return;
  const btn = $('azGoBtn'); btn.disabled = true;
  const { data, error } = await sb.rpc('inv_amazon_orders_apply', { p_orders: amazonPending });
  if (error) { btn.disabled = false; amazonError(error.message); return; }
  amazonPending = null;
  await loadAll(); render();
  const problems = data.problems || [];
  $('azResult').innerHTML = `<p><strong>在庫を確保 ${data.reserved}台</strong>／取り込み済み ${data.already}件／キャンセル ${data.cancelled}件／要確認 ${problems.length}件</p>
    ${problems.length ? `<div class="plist">${problems.map(p => `<div class="p"><span class="c">${esc(p.order_number)}</span>
      <span class="meta">${esc(p.sku)}　${esc(p.note || p.status)}</span></div>`).join('')}</div>
      <p class="meta">SKUを出品情報のAmazon商品コードに登録して、同じ内容をもう一度読み込むと反映されます。</p>` : ''}`;
}
