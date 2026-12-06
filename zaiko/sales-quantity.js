/* 販売・発送の商品別表示と、同一商品の未発送数の訂正。 */
'use strict';

function salesTableRows(rows, full, rowHtml) {
  const visible = rows.slice(0, 600);
  if (ui.saleTab === 'done') return visible.map(rowHtml).join('');
  const key = i => JSON.stringify([i.product_code || null, i.product_code ? null : i.id, i.sold_channel ?? null]);
  const counts = new Map();
  for (const i of db.items) {
    if (i.status === '売却済' && !i.shipped_at && !i.deleted_at)
      counts.set(key(i), (counts.get(key(i)) || 0) + 1);
  }
  const groups = new Map();
  for (const row of visible) {
    const k = key(row.i);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  return Array.from(groups, ([k, group]) => {
    const first = group[0];
    const heading = first.i.product_code ? `<tr class="sale-group"><td colspan="${full ? 7 : 6}">
      <div><strong>${esc(first.model || first.name || first.i.product_code)}</strong>
        <span>${esc(chanLabel(first.ch) || '販売先未登録')} · 未発送 ${counts.get(k)}台</span>
        ${canEdit() ? `<button class="btn sm" data-id="${esc(first.i.id)}"
          onclick="openSaleQuantity(this.dataset.id)">販売数を変更</button>` : ''}</div></td></tr>` : '';
    return heading + group.map(rowHtml).join('');
  }).join('');
}

let saleQuantityDialog = null;

function quantityDialogOpen(d) {
  return saleQuantityDialog === d && !!$('sale-quantity') && $('modal').classList.contains('on');
}

async function openSaleQuantity(id) {
  if (!canEdit()) return;
  const d = { id, state: null, delta: 0, selected: new Set(), busy: false };
  saleQuantityDialog = d;
  openModal('販売数を変更', '<div id="sale-quantity">在庫を確認しています…</div>', [
    ['閉じる', 'closeModal()', 'btn ghost'],
    ['変更を保存', 'saveSaleQuantity()', 'btn lime', 'sale-qty-save']
  ]);
  $('sale-qty-save').disabled = true;
  try {
    const {data, error} = await sb.rpc('inv_sale_quantity_state', {p_source_id: id});
    if (error) throw error;
    if (!quantityDialogOpen(d)) return;
    d.state = data;
    paintSaleQuantity(d);
  } catch (e) {
    if (quantityDialogOpen(d)) showSaleQuantityError(d, e.message || '在庫の確認に失敗しました。');
  }
}

function quantityPool(d) {
  return d.delta > 0 ? d.state.available : d.state.pending.filter(p => p.undoable).map(p => p.id).reverse();
}

function canAddSale(s) {
  return !!s.channel?.trim() && Number(s.price) >= 1 && Number(s.price) < 100000000;
}

function stepSaleQuantity(step) {
  const d = saleQuantityDialog;
  if (!d?.state || d.busy || d.error) return;
  const n = d.delta + step;
  if (n > (canAddSale(d.state) ? d.state.available.length : 0) ||
      -n > d.state.pending.filter(p => p.undoable).length) return;
  const previous = Math.sign(d.delta);
  d.delta = n;
  const pool = quantityPool(d);
  const keep = previous === Math.sign(n) ? Array.from(d.selected) : [];
  d.selected = new Set([...new Set(keep.concat(pool))].slice(0, Math.abs(n)));
  paintSaleQuantity(d);
}

function pickSaleUnit(input) {
  const d = saleQuantityDialog;
  if (!d || d.busy || d.error) return;
  if (input.checked) d.selected.add(input.value);
  else d.selected.delete(input.value);
  paintSaleQuantity(d);
}

function paintSaleQuantity(d) {
  if (!quantityDialogOpen(d)) return;
  const s = d.state, base = s.pending.length, target = base + d.delta;
  const remaining = s.available.length - d.delta;
  const undoable = s.pending.filter(p => p.undoable).length;
  const open = $('sale-qty-picks')?.open;
  const m = prod(s.code), name = titleOf(m) || item(d.id)?.name || s.code;
  const ids = [...new Set([d.id, ...s.pending.map(p => p.id)])];
  const picks = d.delta ? quantityPool(d) : [];
  const ready = d.delta !== 0 && d.selected.size === Math.abs(d.delta);
  $('sale-quantity').innerHTML = `<h3 class="sale-qty-name">${esc(name)}</h3>
    <div class="meta">${esc(s.code)} · ${esc(chanLabel(s.channel) || '販売先未登録')}</div>
    <div class="sale-qty-step"><span>未発送の販売数</span>
      <button class="btn" aria-label="販売数を1台減らす" onclick="stepSaleQuantity(-1)" ${d.delta <= -undoable ? 'disabled' : ''}>−</button>
      <strong aria-live="polite">${target}台</strong>
      <button class="btn" aria-label="販売数を1台増やす" onclick="stepSaleQuantity(1)"
        ${d.delta >= (canAddSale(s) ? s.available.length : 0) ? 'disabled' : ''}>＋</button></div>
    <div class="sale-qty-stock">同商品の販売可能在庫 <b>${s.available.length}台${d.delta ? ` → ${remaining}台` : ''}</b></div>
    ${d.delta >= 0 ? `<div class="sale-qty-terms">追加時の販売単価 <b>${canAddSale(s) ? yen(s.price) : '未登録'}</b>
      ${ids.length > 1 ? `<label>基準の管理番号 <select aria-label="単価を引き継ぐ販売" onchange="openSaleQuantity(this.value)">
        ${ids.map(id => `<option value="${esc(id)}"${id === d.id ? ' selected' : ''}>${esc(id)}</option>`).join('')}</select></label>`
        : `<span class="meta">管理番号 ${esc(d.id)}</span>`}</div>` : ''}
    ${!canAddSale(s) ? '<p class="meta">追加販売には、基準の販売先と単価を「販売情報を修正」で登録してください。</p>' : ''}
    ${undoable < base ? '<p class="meta">注文・契約に紐づく個体や、元の在庫状態を確認できない個体は個別に訂正してください。</p>' : ''}
    ${d.delta ? `<p class="sale-qty-preview"><b>${d.delta > 0 ? '追加販売' : '在庫に戻す'} ${Math.abs(d.delta)}台</b>
      ${Array.from(d.selected).map(esc).join('、') || '管理番号を選択してください'}</p>
      <details id="sale-qty-picks" ${open ? 'open' : ''}><summary>管理番号を選び直す（${d.selected.size} / ${Math.abs(d.delta)}台）</summary>
        <div class="sale-qty-picks">${picks.map(id => {
          const it = item(id);
          return `<label><input type="checkbox" value="${esc(id)}" onchange="pickSaleUnit(this)"
            ${d.selected.has(id) ? 'checked' : d.selected.size >= Math.abs(d.delta) ? 'disabled' : ''}>
            <span>${esc(id)}${it?.serial ? `<small>S/N ${esc(it.serial)}</small>` : ''}</span></label>`;
        }).join('')}</div></details>` : ''}`;
  $('sale-qty-save').disabled = !ready || d.busy || !!d.error;
}

function showSaleQuantityError(d, message) {
  d.error = true;
  $('sale-quantity').innerHTML = `<p role="alert">${esc(message)}</p>
    <button class="btn sm" data-id="${esc(d.id)}" onclick="openSaleQuantity(this.dataset.id)">最新の状態を確認</button>`;
  $('sale-qty-save').disabled = true;
}

async function saveSaleQuantity() {
  const d = saleQuantityDialog;
  if (!d?.state || !quantityDialogOpen(d) || d.busy || d.error || !d.delta || Math.abs(d.delta) !== d.selected.size) return;
  d.busy = true;
  $('sale-qty-save').disabled = true;
  $('sale-quantity').innerHTML = '<p role="status">販売数と在庫を更新しています…</p>';
  let saved = false;
  try {
    const {error} = await sb.rpc('inv_sale_quantity_apply', {
      p_source_id: d.id, p_expected: d.state, p_add: d.delta > 0, p_item_ids: Array.from(d.selected)
    });
    if (error) throw error;
    saved = true;
    if (quantityDialogOpen(d)) closeModal();
    if (!await loadAll()) throw new Error('在庫の再読み込みが必要です。');
    await soldChanged();
    render();
    toast(d.delta > 0 ? `${d.delta}台を追加販売しました` : `${-d.delta}台を在庫に戻しました`);
  } catch (e) {
    const message = saved ? '変更は保存されました。一覧を再読み込みしてください。' :
      (e.message || '保存結果を確認できません。最新の状態を確認してください。');
    if (quantityDialogOpen(d)) showSaleQuantityError(d, message);
    else toast(message);
  } finally {
    d.busy = false;
  }
}
