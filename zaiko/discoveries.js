'use strict';
// 一覧では写真を読まず、個別の履歴を開いたときだけ取得する。
let discoveryView = 0;
function discoveryHistoryButton(run) {
  return canEdit() && Number.isSafeInteger(Number(run))
    ? `<button class="btn sm ghost" onclick="discoveryList(${Number(run)})">発見履歴</button>` : '';
}
function discoveryGroups(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.id)) groups.set(r.id,[]);
    groups.get(r.id).push(r);
  }
  return [...groups.values()].map(group=>group.sort((a,b)=>b.revision-a.revision));
}
async function discoveryList(run) {
  if (!canEdit()) return;
  const seq=++discoveryView;
  openModal('未登録商品の発見履歴','<p id="discovery-wait">読み込み中…</p>',[['閉じる','closeModal()']]);
  const rows=[];
  try {
    for (let start=0;;start+=200) {
      const {data,error}=await sb.from('inventory_discoveries')
        .select('id,revision,name,model,part,place,note,recorded_at,matched_item_id')
        .eq('stocktake_id',run).order('recorded_at',{ascending:false}).order('id').order('revision').range(start,start+199);
      if (error) throw error;
      rows.push(...data);
      if(data.length<200)break;
    }
  } catch {
    if(seq===discoveryView && $('discovery-wait'))$('discovery-wait').textContent='履歴を取得できません。再度開いてください。';
    return;
  }
  if(seq!==discoveryView || !$('discovery-wait') || !$('modal').classList.contains('on'))return;
  const groups=discoveryGroups(rows);
  const line=r=>`<p style="overflow-wrap:anywhere">${esc(fmtDT(r.recorded_at))} ／ ${esc([r.name,r.model,r.part,r.place,r.note].filter(Boolean).join(' · '))} ／ ${r.matched_item_id?'照合済み '+esc(r.matched_item_id):'未照合'}</p>`;
  openModal('発見履歴　未照合 '+groups.filter(g=>!g[0].matched_item_id).length+'件 ／ 全'+groups.length+'件',
    groups.map(([r,...past])=>`<div class="card">${line(r)}
      <button class="btn sm" data-id="${esc(r.id)}" onclick="discoveryEdit(${Number(run)},this.dataset.id)">確認・修正</button>
      ${past.length?`<details><summary>変更前の記録（${past.length}件）</summary>${past.map(line).join('')}</details>`:''}</div>`).join('')||'発見記録はありません。',[['閉じる','closeModal()']]);
}
async function discoveryEdit(run,id) {
  if(!canEdit() || (!id && db.stocktake?.id!==run))return;
  const seq=++discoveryView;
  let r={id:crypto.randomUUID(),revision:0,part:'',place:finderState?.place||''};
  if(id) {
    const {data,error}=await sb.from('inventory_discoveries').select('*').eq('stocktake_id',run).eq('id',id)
      .order('revision',{ascending:false}).limit(1).maybeSingle();
    if(seq!==discoveryView || !$('modal').classList.contains('on'))return;
    if(error || !data){toast('記録を開けませんでした');return;}
    r=data;
  }
  const fields=[['name','商品名',160],['model','型番',120],['part','部品番号',120],['place','保管場所',180],['note','備考',800],['matched','照合先の管理番号（既存在庫のみ）',120]];
  openModal(id?'発見記録の確認・修正':'未登録商品を発見',
    `<p class="meta">仮登録では在庫数は変わりません。正式登録前に在庫一覧と照合してください。</p>
      <form id="discovery-form" style="display:grid;gap:12px">
      ${fields.map(([key,label,len])=>`<label>${label}${['name','place'].includes(key)?'（必須）':''}
      <input class="input" style="width:100%" name="${key}" maxlength="${len}" value="${esc(key==='matched'?r.matched_item_id:r[key])}" ${['name','place'].includes(key)?'required':''}></label>`).join('')}
      <label>商品写真（任意）<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
      ${r.photo?`<img src="${esc(r.photo)}" alt="保存済みの写真" style="max-width:100%">`:''}
      <p id="discovery-feedback" role="alert"></p></form>`,
    [['戻る','discoveryList('+Number(run)+')','btn ghost'],[id?'修正を保存':'仮登録',"document.getElementById('discovery-form').requestSubmit()",'btn lime','discovery-save']]);
  const form=$('discovery-form'), save=$('discovery-save'), feedback=$('discovery-feedback');
  form.addEventListener('submit',async ev=>{
    ev.preventDefault();
    if(save.disabled || !canEdit())return;
    const fields=Object.fromEntries(new FormData(form));
    const file=fields.photo; delete fields.photo;
    const matched=fields.matched.trim();
    if(matched){
      const it=item(matched);
      if(!it){feedback.textContent='管理番号が見つかりません。未照合で残す場合は空欄にしてください。';return;}
      if(!confirm(matched+' ／ '+(it.model||it.name||'')+' と照合してよいですか？'))return;
    }
    save.disabled=true;feedback.textContent='保存中…';
    try{
      if(file?.size)fields.photo=await discoveryPhoto(file);
      if(seq!==discoveryView || !form.isConnected)return;
      const {data,error}=await sb.rpc('inv_save_discovery',{p_id:r.id,p_run:run,p_revision:r.revision,p_fields:fields});
      if(error || data!==r.revision+1){
        feedback.textContent=error?.message==='already matched'?'この個体は別の記録と照合済みです。':'保存結果を確認できません。履歴を再度開いて、他の変更や締め状況をご確認ください。';return;
      }
      if(seq===discoveryView && form.isConnected && $('modal').classList.contains('on'))await discoveryList(run);
      toast('発見記録を保存しました');
    }catch{feedback.textContent='写真の形式・サイズまたは通信状況をご確認ください。発見履歴から保存状況を確認できます。';}
    finally{save.disabled=false;}
  });
}
async function discoveryPhoto(file) {
  if(file.size>12000000 || !/^image\/(jpeg|png|webp)$/.test(file.type))throw Error('photo');
  const image=await createImageBitmap(file);
  try{
    const canvas=document.createElement('canvas'),scale=Math.min(1,850/Math.max(image.width,image.height));
    canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    for(const quality of [.78,.58,.4]){
      const value=canvas.toDataURL('image/jpeg',quality);
      if(value.length<350000)return value;
    }
    throw Error('large');
  }finally{image.close();}
}
