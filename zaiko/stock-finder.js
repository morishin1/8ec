'use strict';

// 現物から探す。棚卸開始時の対象明細のみ。状態の正本は既存の棚卸RPCと再取得結果。
let finderState;
function finderRows() {
  const items = new Map(db.items.map(i => [i.id,i]));
  const masters = new Map(db.masters.map(m => [m.code,m]));
  return stocktakeBuckets().book.map(r => {
    const i = items.get(r.item_id) || {};
    const m = masters.get(i.product_code) || {};
    const maker = m.maker || i.maker, model = m.model || i.model, name = m.name || i.name;
    const key = JSON.stringify([searchText(maker), searchText(model || i.product_code || r.item_id)]);
    const part = i.part_number || i.part_no || m.part_number || m.part_no || '';
    return {id:r.item_id, key, maker, model, name, part, serial:i.serial, code:i.product_code,
      photo:m.image_url || (m.images || [])[0], known:!!i.id,
      place:locPath(i.location_id) || '場所未設定', category:catName(i.category_id || m.category_id) || '未分類',
      status:r.checked_at ? '確認済み' : r.missing_at ? '差異' : '未確認',
      text:searchText([maker, model, name, i.name, i.model, part, i.product_code, i.serial, r.item_id].filter(Boolean).join(' '))};
  });
}
function stockFinder() {
  if (!db.stocktake || db.stCheckError) return '';
  if (finderState?.run !== db.stocktake.id) finderState = {run:db.stocktake.id, q:'', place:'', category:'', status:'', opened:new Set(), active:false};
  const f = finderState;
  const rows = finderRows();
  const select = (field, title) => `<select class="input" style="max-width:100%;width:auto" aria-label="${title}" onchange="finderFilter('${field}',this.value)">
    <option value="">${title}（すべて）</option>${[...new Set([...rows.map(r=>r[field]),f[field]].filter(Boolean))].sort().map(v=>`<option ${v===f[field]?'selected':''} value="${esc(v)}">${esc(v)}</option>`).join('')}</select>`;
  return `<details class="card" ${f.active?'open':''} ontoggle="if(this.isConnected)finderState.active=this.open">
    <summary style="cursor:pointer;font-weight:bold">棚卸モード　現物から探す</summary>
    ${canEdit() && typeof discoveryEdit==="function" ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0"><button class="btn" onclick="discoveryEdit(${Number(f.run)})">未登録商品を発見</button>${discoveryHistoryButton(f.run)}</div>` : ''}
    <p class="meta">現物と管理番号・シリアルを照合して、1台ずつ記録してください。</p>
    <div style="display:flex;flex-wrap:wrap;gap:8px">
      <input type="search" class="input" id="finder-input" style="flex:1;min-width:150px" aria-label="棚卸検索" placeholder="型番・商品名・部品番号・S/N" value="${esc(f.q)}" oninput="finderFilter('q',this.value)">
      <button class="btn sm" onclick="finderFilter('reset')">クリア</button>
      ${select('place','保管場所')}${select('category','カテゴリ')}${select('status','確認状況')}
    </div><div id="finder-results">${finderResults(rows)}</div></details>`;
}
function finderFilter(field,value) {
  const f = finderState;
  if (field === 'reset') {
    Object.assign(f,{q:'',place:'',category:'',status:'',active:true});
    f.opened.clear(); render(); document.getElementById('finder-input')?.focus(); return;
  }
  f[field]=value;
  document.getElementById('finder-results').innerHTML = finderResults(finderRows());
}
function finderResults(rows) {
  const f = finderState;
  const groups = new Map();
  const scope = rows.filter(r=>(!f.place || f.place===r.place) && (!f.category || f.category===r.category));
  const count = (arr,status) => arr.filter(r=>r.status===status).length;
  const done = count(scope,'確認済み');
  const summary = `<p aria-live="polite">対象 ${scope.length}台　確認済み ${done}台　未確認 ${count(scope,'未確認')}台　差異 ${count(scope,'差異')}台　進捗 ${scope.length?(100*done/scope.length).toFixed(1)+'%':'対象なし'}</p>`;
  for (const r of scope) {
    if (!groups.has(r.key)) groups.set(r.key,[]);
    groups.get(r.key).push(r);
  }
  const query = searchText(f.q);
  let html = '';
  for (const [key, group] of groups) {
    const hits = group.filter(r=>(!f.status || f.status===r.status) && r.text.includes(query));
    if (!hits.length) continue;
    const a = hits[0];
    const photo = /^https:\/\//i.test(a.photo || '') ? `<img loading="lazy" src="${esc(a.photo)}" width="44" height="44" alt="" style="object-fit:contain;vertical-align:middle">` : '';
    html += `<details data-key="${esc(key)}" ${f.opened.has(key)?'open':''} ontoggle="if(this.isConnected)finderState.opened[this.open?'add':'delete'](this.dataset.key)" style="padding:10px 0;border-top:1px solid #ddd;overflow-wrap:anywhere">
      <summary style="cursor:pointer">${photo} ${esc([a.maker,a.model,a.name].filter(Boolean).join(' ')||a.id)}
      <span class="meta">全${group.length}台 ／ 確認済み ${count(group,'確認済み')} ／ 未確認 ${count(group,'未確認')} ／ 該当 ${hits.length}</span></summary>
      ${hits.map(r=>`<div style="display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:10px;background:${r.status==='確認済み'?'#e6f7ed':'transparent'}">
        <div style="flex:1;min-width:140px"><b>管理番号 ${esc(r.id)}</b>　${esc(r.status)}<br>
        ${esc([r.part && '部品番号 '+r.part,r.code && '商品コード '+r.code,r.serial && 'S/N '+r.serial,r.place].filter(Boolean).join(' ／ '))}</div>
        ${r.known && r.status!=='差異' ? `<label style="padding:10px"><input type="checkbox" style="width:22px;height:22px;vertical-align:middle" data-id="${esc(r.id)}" data-run="${esc(f.run)}" onclick="event.preventDefault();finderSave(this)" ${r.status==='確認済み'?'checked':''} ${dis() || (f.busy?'disabled':'')}> あったよ！</label>` : '要確認'}
      </div>`).join('')}</details>`;
  }
  return summary + (html || '<p>該当する個体はありません。保管場所や検索条件を確認してください。</p>');
}
async function finderSave(el) {
  const f = finderState;
  if (!canEdit() || !db.stocktake || f.busy || db.stCheckError || String(db.stocktake.id)!==el.dataset.run) return;
  const id = el.dataset.id;
  const row = stocktakeBuckets().book.find(r=>r.item_id===id);
  if (!row || !item(id) || row.missing_at) return;
  if (row.checked_at) { openUncheck(id); return; }
  f.busy = true; f.active = true;
  el.disabled = true;
  try { await checkItem(id); }
  catch { toast('保存結果を確認できません。再読み込みして確認してください。'); }
  finally {
    f.busy = false;
    const panel = document.getElementById('finder-results');
    if (panel && f===finderState && db.stocktake?.id===f.run && !db.stCheckError) panel.innerHTML=finderResults(finderRows());
  }
}
