'use strict';
const purchaseDay = 86400000;
const purchaseNum = x => x != null && String(x).trim() && Number.isFinite(+x) && +x >= 0 ? +x : null;
const purchaseDays = (a,b) => (Date.parse(a)-Date.parse(b))/purchaseDay;
function purchasePeriod(today, period) {
  const mondayOffset = (new Date(today).getUTCDay()+6)%7;
  const ago = n => new Date(Date.parse(today)-n*purchaseDay).toISOString().slice(0,10);
  if (period==='last') return [ago(mondayOffset+7),ago(mondayOffset+1)];
  return [ago(period==='week'?mondayOffset:Number(period)-1),today];
}

const purchaseFields={channel_fee:'販売手数料',shipping:'送料',fba_fee:'FBA費用',other_fee:'その他（部品・整備等）'};
function purchaseCosts(data,price){
  const keys=Object.keys(purchaseFields);
  const filled=x=>x!=null && String(x).trim()!=='';
  const amount=x=>{
    if(!filled(x))return null;
    const n=purchaseNum(x);
    if(!Number.isSafeInteger(n)||n>999999999999)throw Error('金額は0以上の整数で入力してください。');
    return n;
  };
  const parts=Object.fromEntries(keys.map(k=>[k,amount(data[k])]));
  const values=Object.values(parts);
  let extra=amount(data.extra);
  if(values.some(v=>v!=null)){
    if(values.includes(null))throw Error('内訳は4項目すべて入力してください。費用なしは0円です。');
    extra=amount(values.reduce((a,b)=>a+b,0));
  }
  const partial_refund=amount(data.partial_refund);
  if(partial_refund>0 && (!price||partial_refund>=price))throw Error('部分返金は売価未満で入力してください。全額返品は売却取消で処理してください。');
  return {...parts,extra,partial_refund};
}

function purchaseRows(items,products,events,facts,today,snapshots=[]) {
  const history=new Map(snapshots.map(x=>[x.item_id+":"+x.sale_id,x]));
  const masters = new Map(products.map(p=>[p.code,p]));
  const latest = new Map(), notes = new Map(facts.map(f=>[f.fact_key,f]));
  for (const t of events) {
    const prev = latest.get(t.ref_id), time = Date.parse(t.occurred_at);
    if (!Number.isFinite(time) || restockDate(time)>today) continue;
    if (!prev || time>Date.parse(prev.occurred_at) ||
        (time===Date.parse(prev.occurred_at) && +t.id>+prev.id)) latest.set(t.ref_id,t);
  }
  const rows=[];
  for (const i of new Map(items.map(i=>[i.id,i])).values()) {
    const p=masters.get(i.product_code) || {};
    if (i.deleted_at || (p.kind && p.kind!=='individual')) continue;
    const t=latest.get(i.id);
    const sold=i.status==='売却済' && t?.action==='売却';
    const conflict=(i.status==='売却済')!== (t?.action==='売却');
    const date=sold ? restockDate(Date.parse(t.occurred_at)) : null;
    const saleId=sold ? t.id : 0, key=i.id+':'+saleId;
    const f=notes.get(key)||{}, initial=notes.get(i.id+':0');
    // Never carry sale-specific costs into a resale.
    const ready=f.available_on || (!f.fact_key && sold && initial?.stage==='販売可能' ? initial.available_on : null);
    const stage=sold?'売却済':!IN_STOCK.includes(i.status)?i.status:
      f.stage && f.stage!=='未確認'?f.stage:i.status==='出品中'?'販売可能':'未確認';
    const valid=ready && ready<=(date||today) && (!i.purchased_on || ready>=i.purchased_on);
    const days=valid && (sold||stage==='販売可能') ? purchaseDays(date||today,ready):null;
    const cost=i.price>0 && purchaseNum(i.purchase_fee)!=null ? +i.price + +i.purchase_fee:null;
    const refund=purchaseNum(f.partial_refund??0);
    const price=sold && refund!=null && i.sold_price>refund ? i.sold_price-refund:null;
    const profit=price!=null && cost!=null && purchaseNum(f.extra)!=null ? price-cost-Number(f.extra):null;
    const snap=history.get(key);
    const model=normModel(f.model||(snap?snap.model:p.model||i.model)), spec=normModel(f.spec||(snap?snap.spec:'' )||(!snap&&
      ([p.cpu,p.memory_size,p.storage_capacity].every(Boolean)?[p.cpu,p.memory_size,p.storage_capacity].join('/'):p.spec))||'');
    const code=i.product_code||i.id;
    rows.push({snapshot:!!snap,i,p,key,saleId,f,sold,conflict,date,stage,ready,days,cost,price,profit,
      model:!model||model==='不明'?'未分類 '+code:model,
      spec:!spec||spec==='不明'?'未分類 '+code:spec,
      bought:i.purchased_on && i.purchased_on<=today && (!date||i.purchased_on<=date)?i.purchased_on:null});
  }
  return rows;
}
function purchaseGroups(rows,byModel) {
  const groups=new Map();
  for (const r of rows) {
    const key=byModel?r.model:r.model+' ｜ '+r.spec;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(r);
  }
  return groups;
}
function purchaseStats(rows,c) {
  const sales=rows.filter(r=>r.sold), n=sales.length;
  const sum=(xs,k)=>xs.length && xs.every(r=>r[k]!=null)?xs.reduce((s,r)=>s+r[k],0):null;
  const revenue=sum(sales,'price'), profit=sum(sales,'profit'), duration=sum(sales,'days');
  const unit=profit==null?null:profit/n;
  const available=rows.filter(r=>r.days!=null);
  const window=d=>{
    const eligible=available.filter(r=>r.sold||r.days>=d);
    const hits=eligible.filter(r=>r.sold && r.days<=d).length;
    return {count:eligible.length,hits,rate:eligible.length?100*hits/eligible.length:null};
  };
  const a=window(7), b=window(14), z=window(30);
  const scarce=available.length<c.min;
  let label='様子見';
  if (profit<0) label='不採算';
  else if (!rows.some(r=>r.conflict || r.model.startsWith('未分類') || r.spec.startsWith('未分類'))) {
    if (a.count>=c.min && a.rate>=c.hit && unit!=null && unit>0 && c.target!=null && unit>=c.target) label='大ヒット';
    else if (b.count>=c.min && b.rate>=c.good && unit>0) label='好調';
    else if (z.count>=c.min && z.rate<c.low) label='苦戦';
  }
  return {n,cost:sum(rows,'cost'),revenue,profit,unit,margin:revenue && profit!=null?100*profit/revenue:null,
    speed:duration==null?null:duration/n,rate:rows.length?100*n/rows.length:null,
    readyRate:available.length?100*available.filter(r=>r.sold).length/available.length:null,
    label,scarce,windows:[a,b,z],stock:rows.filter(r=>IN_STOCK.includes(r.i.status)).length};
}
function purchaseBid(price,fees,target,percent) {
  if ([price,fees,target,percent].some(x=>purchaseNum(x)==null)) return null;
  return Math.max(0,Math.floor((price-fees-target)*100/(100+percent)));
}

async function openPurchase(){
  if(!canAdmin()) return;
  openModal('仕入れ分析','<section id="pa">在庫と販売履歴を集計中…</section>',
    [['従来の仕入れランキング','openRestock(true)','btn ghost'],['閉じる','closeModal()','btn']]);
  const box=$('pa'), active=()=>canAdmin() && $('pa')===box && $('modal').classList.contains('on');
  try {
    const now=Date.now(), today=restockDate(now);
    const [items,products,facts,events,specs]=await Promise.all([
      loadInventoryRows('inventory_items','id,model,product_code,status,deleted_at,purchased_on,price,purchase_fee,sold_price,sold_channel,plan_price','id'),
      loadInventoryRows('inventory_products','*','code'),
      loadInventoryRows('inventory_purchase_facts','*','fact_key'),
      restockEvents(now,true),
      loadInventoryRows('inventory_sale_specs','*','sale_id')
    ]);
    if(!active()) return;
    if(items.error||products.error) throw Error();
    const rows=()=>purchaseRows(items.data,products.data,events,facts.data||[],today,specs.data||[]);
    let all=rows(),tab=0;
    const q=s=>box.querySelector(s), val=id=>q('#pa-'+id).value;
    const money=x=>x==null?'未確定':yen(Math.round(x));
    const pct=x=>x==null?'—':x.toFixed(1)+'%';
    const opts=o=>Object.entries(o).map(([k,v])=>`<option value="${k}">${v}</option>`).join('');
    const input=(id,label,v='',type='number')=>`<label>${label}<input id="pa-${id}" type="${type}" ${type==='number'?'min="0"':''} value="${esc(v)}"></label>`;
    const select=(id,label,o)=>`<label>${label}<select id="pa-${id}">${opts(o)}</select></label>`;
    box.innerHTML=`<style>
    #pa{font-size:13px;line-height:1.65;overflow-wrap:anywhere}
    #pa .bar{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
    #pa label{display:grid;flex:1;min-width:118px;font-size:12px}
    #pa :is(input,select,button){border:1px solid #91a4b56b;border-radius:8px;padding:8px;min-width:0;max-width:100%;font:inherit;color:inherit;background:transparent}
    #pa button,#pa summary{cursor:pointer}#pa [aria-pressed=true]{background:#125b58;color:white}
    #pa .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:7px}
    #pa .cards div,#pa article{padding:10px;border-radius:10px;background:#65978b12}
    #pa .cards b{display:block;font-size:17px}#pa article{margin:10px 0}
    #pa summary{font-weight:600}#pa progress{accent-color:#118275;max-width:100%;height:10px}
    #pa .line{border-top:1px solid #9995;padding:9px 0}#pa [hidden]{display:none}
    #pa mark{padding:3px 6px;border-radius:5px;color:white;background:#87611a}
    #pa [data-state="大ヒット"]{background:#147642}#pa [data-state="好調"]{background:#076879}
    #pa [data-state="苦戦"]{background:#b83932}#pa [data-state="不採算"]{background:#282635}
    </style>
    <div class="bar" id="pa-tabs">${['仕入れ成績','型式・スペック別ランキング','滞留・不採算','仕入れ推奨'].map((s,i)=>`<button data-tab="${i}">${s}</button>`).join('')}</div>
    ${specs.error?'<p role="alert">販売時構成を取得できません。現行マスターは参考値です。</p>':''}
    ${facts.error?'':'<details id="pa-refunds"><summary>Amazon・楽天の返金CSV照合</summary>8ECに注文が登録済みの個体が対象です。ひな形に売価未反映の返金累計を円で入力してください。全額返品は現物確認後に売却取消してください。<button>ひな形CSV</button><input type="file" accept=".csv"><div></div></details>'}
    <small>更新 ${new Date(now).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})} JST ・ 個体管理商品</small>
    ${facts.error?'<p role="alert">補足データを取得できません。販売可能日・実現利益は未確定です。管理者は追加テーブルと権限を確認してください。</p>':''}
    <div class="bar">${select('period','対象期間',{week:'今週',last:'先週',d30:'直近30日',d90:'直近90日',custom:'任意期間'})}
    ${select('mode','集計単位',{spec:'型式＋スペック',model:'型式別'})}
    ${select('sort','順位',{n:'販売台数',profit:'実現利益',unit:'平均利益',margin:'利益率',speed:'販売速度',rate:'消化率'})}
    ${select('age','滞留日数',{7:'7日以上',14:'14日以上',30:'30日以上',60:'60日以上'})}</div>
    <div class="bar" id="pa-range">${input('from','開始',today,'date')}${input('to','終了',today,'date')}</div>
    ${input('find','絞り込み（型式・構成・管理番号・商品コード・販路）','','search')}
    <details><summary>判定条件・試算設定（判定条件はこのブラウザでユーザー別に保存）</summary><div class="bar">
    ${input('target','目標利益 円/台')}${input('min','最小評価台数',3)}${input('hit','7日消化率 %',80)}${input('good','14日消化率 %',60)}${input('low','30日苦戦 未満 %',30)}</div>
    目標未設定時は大ヒットを保留。販売可能日から各期間を経過した個体と早期販売分を評価します。利益は部分返金控除後の売価から仕入原価・確定追加費用を控除。費用欠損時は合計も未確定です。</details>
    <section id="pa-out" aria-live="polite"></section>`;
    const out=q('#pa-out');
    if(!facts.error)installRefundImport(box,()=>all,(r,total)=>{
      const latest=all.find(x=>x.key===r.key);
      facts.data.push({...latest.f,fact_key:r.key,available_on:latest.ready,partial_refund:total});
      all=rows();draw();
    });
    const prefs=['target','min','hit','good','low'];
    const prefKey='8ec.purchase.v1.'+(sb.auth?.getSession ? (await sb.auth.getSession().catch(()=>null))?.data?.session?.user?.id||'' : '');
    if(!active())return;
    if(!prefKey.endsWith('.'))try{
      const saved=JSON.parse(localStorage.getItem(prefKey)||'{}');
      for(const k of prefs)if(purchaseNum(saved[k])!=null)q('#pa-'+k).value=saved[k];
    }catch{}
    
    function draw(){
      const period=val('period'), metric=val('sort'), sales=tab===1 && metric!=='rate';
      box.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.tab===tab));
      q('#pa-range').hidden=period!=='custom';
      q('#pa-sort').parentElement.hidden=tab!==1;
      q('#pa-age').parentElement.hidden=tab!==2;
      q('#pa-period').parentElement.hidden=tab===2||tab===3;
      q('#pa-range').hidden ||= tab>=2;
      q('#pa-mode').parentElement.hidden=tab!==1;
      const [from,to]=tab===2?['0001-01-01',today]:tab===3?purchasePeriod(today,30):
        period==='custom'?[val('from'),val('to')]:purchasePeriod(today,period.replace(/^d/,''));
      if(!from||!to||from>to||to>today){out.textContent='本日までの有効な期間を指定してください。';return}
      const c=Object.fromEntries(['target','min','hit','good','low'].map(k=>[k,purchaseNum(val(k))]));
      if(!Number.isInteger(c.min)||c.min<1||['hit','good','low'].some(k=>c[k]==null||c[k]>100)){
        out.textContent='最小台数は1以上の整数、消化率は0〜100で入力してください。';return
      }
      const matches=r=>normModel([r.model,r.spec,r.i.id,r.i.product_code,r.i.sold_channel].join(' ')).includes(normModel(val('find')));
      const within=d=>d && d>=from && d<=to;
      const filtered=all.filter(matches);
      const candidates=new Set(filtered.map(r=>r.model+' ｜ '+r.spec));
      const subset=(tab===3?all.filter(r=>candidates.has(r.model+' ｜ '+r.spec)):filtered).filter(r=>tab===2? r.profit<0 || (!r.sold && (r.days>=+val('age') || (r.days==null && IN_STOCK.includes(r.i.status)))):
        tab===3?within(r.date):within(sales?r.date:r.bought));
      const byModel=tab===1 && val('mode')==='model';
      const full=purchaseGroups(all,byModel);
      const groups=Array.from(purchaseGroups(subset,byModel),([key,list])=>({key,list,s:purchaseStats(list,c)}));
      const order=tab===1?metric:'n';
      groups.sort((a,b)=>a.s[order]==null?(b.s[order]==null?0:1):b.s[order]==null?-1:(a.s[order]-b.s[order])*(order==='speed'?1:-1));
      const s=purchaseStats(subset,c);
      const stages=new Map();
      for(const r of subset) if(!r.sold)stages.set(r.stage,(stages.get(r.stage)||0)+1);
      const cards={'販売済み':s.n+'台','売上':money(s.revenue),'実現利益':money(s.profit),'平均販売日数':s.speed==null?'—':s.speed.toFixed(1)+'日'};
      if(tab===0) Object.assign(cards,{'仕入れ':subset.length+'台','仕入原価':money(s.cost),'残在庫':s.stock+'台','消化率':pct(s.rate),'販売可能分':pct(s.readyRate)});
      const page=tab===2?'全期間 ・ 滞留／販売準備中／確定赤字':`${sales||tab===3?'販売日':'仕入れ日'}基準　${from} 〜 ${to}`;
      out.innerHTML=`<p><b>${page}</b></p>
        ${tab===3?'同一構成の30日ごとの販売数を用いた機械学習（k近傍法）で次の30日を試算します。学習不足時は直近30日の実績を使用。欠品期間の補正はありません。絞り込みは候補の検索のみに使用します。自動発注は行いません。':''}
        ${tab===2?'販売可能日不明の在庫も確認対象に含みます。':''}
        <small>全期間の仕入日不明・不整合 ${filtered.filter(r=>!r.bought).length}台 ／ 売却記録の不一致 ${filtered.filter(r=>r.conflict).length}台 ／ 対象の販売可能日不足 ${subset.filter(r=>r.days==null).length}台</small>
        ${subset.length&&tab<2?`<div class="cards">${Object.entries(cards).map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join('')}</div>`:''}
        ${tab===0?['大ヒット','好調','様子見','苦戦','不採算'].map(l=>l+' '+groups.filter(g=>g.s.label===l).length).join(' ・ '):''}
        <div>${tab===0||tab===2?Array.from(stages,([k,n])=>esc(k)+' '+n+'台').join(' ・ '):''}</div>
        <p>${groups.length?groups.length+'グループ ・ 明細を開いて個体を確認':'集計対象なし'}</p><div id="pa-list"></div><button id="pa-more">さらに表示</button>`;
      let cursor=0,rank=0;
      function more(){
        const limit=Math.min(cursor+30,groups.length);
        for(;cursor<limit;cursor++){
          const {key,list,s}=groups[cursor], el=document.createElement('article');
          if(!cursor||groups[cursor-1].s[order]!==s[order]) rank=cursor+1;
          const badge=tab===0?`<mark data-state="${s.label}">${s.label}</mark> ${s.scarce?'データ少':''}`:tab===1?(s[order]==null?'順位なし':rank+'位'):'';
          el.innerHTML=`<details><summary>${badge} ${esc(key)}<br>
          ${tab===0||tab===1&&!sales?`仕入 ${list.length}台 ／ 残 ${s.stock}台 ／ 消化 ${pct(s.rate)} <progress value="${s.n}" max="${list.length}"></progress><br>`:''}
          販売 ${s.n}台 ／ 利益 ${money(s.profit)} ／ 平均 ${money(s.unit)} ／ 利益率 ${pct(s.margin)} ／ ${s.speed==null?'日数未確定':s.speed.toFixed(1)+'日'}</summary>
          ${tab===0?'販売可能分の消化率 '+pct(s.readyRate)+'<br>'+s.windows.map((w,i)=>[7,14,30][i]+'日以内 '+w.hits+'/'+w.count+'台').join(' ・ '):''}
          <div class="pa-lines"></div></details>`;
          const detail=el.querySelector('details');
          detail.ontoggle=()=>{
            if(!detail.open||detail.dataset.loaded) return;
            detail.dataset.loaded='1';
            const lines=el.querySelector('.pa-lines');
            if(tab===3) proposal(lines,full.get(key),from,c);
            for(const r of list) line(lines,r);
          };
          q('#pa-list').append(el);
        }
        q('#pa-more').hidden=cursor>=groups.length;
      }
      q('#pa-more').onclick=more;
      more();
    }
    function proposal(lines,group,from,c){
      const panel=document.createElement('div');
      const sold=group.filter(r=>r.date>=from), prices=sold.map(r=>r.price).filter(x=>x!=null);
      const stock=group.filter(r=>IN_STOCK.includes(r.i.status)).length;
      const price=restockMedian(prices);
      const {forecast,prior,samples}=demandForecast(group,today);
      const demand=forecast??sold.length;
      const stats=purchaseStats(sold,c);
      const uncertain=sold.some(r=>!r.snapshot&&!r.f.spec);
      panel.innerHTML=`前30日 ${prior}台 ／ 直近30日 ${sold.length}台 ／ ${forecast==null?'学習不足・直近実績を使用':'AI需要予測（学習'+samples+'組）'} 次の30日 ${demand.toFixed(1)}台<br>
        実現利益 ${money(stats.profit)} ／ 平均販売日数 ${stats.speed==null?'不明':stats.speed.toFixed(1)+'日'} ${uncertain?'／ 販売時構成未確認':''}<br>全販路 ${sold.length}台 ／ 現在庫 ${stock}台 ／ 返金控除後の売価中央値 ${money(price)}（${prices.length}台）<div class="bar">
        ${input('cover','在庫確保日数（1〜90日）',30)}${input('arrive','入荷予定 台')}${input('expected','想定売価 円',price??'')}${input('fees','販売・送料・FBA・整備・固定費合計 円')}${input('bid','落札手数料 %')}${input('goal','目標利益 円',c.target??'')}</div><output></output>`;
      function calc(){
        const [cover,incoming,expected,fees,bid,target]=Array.from(panel.querySelectorAll('input'),e=>purchaseNum(e.value));
        const cap=purchaseBid(expected,fees,target,bid);
        const qty=purchaseQuantity(demand,cover,stock,incoming);
        const hold=uncertain || sold.length<c.min || group.some(r=>r.conflict||r.i.status==='不明'||r.spec.startsWith('未分類')||r.model.startsWith('未分類')) || !(purchaseStats(sold,c).profit>0);
        panel.querySelector('output').textContent='補充目安 '+(hold?'保留（件数・利益・在庫・構成を確認）':qty==null?'確保日数・入荷予定を入力':cap===0?'見送り':qty+'台')+' ／ 落札上限 '+(cap===0?'見送り':money(cap));
      }
      panel.querySelectorAll('[id]').forEach(e=>e.removeAttribute('id'));panel.oninput=calc;calc();lines.append(panel);
    }
    function estimate(r){
      if(r.sold || !IN_STOCK.includes(r.i.status) || typeof chPrice!=='function' || !ui.loaded)return '';
      return ['amazon','rakuten'].map(ch=>{
        const price=chPrice(r.i,ch);
        if(!price)return '';
        const fee=purchaseNum(effectiveFee(ch).rate),fixed=purchaseNum(chanSetting(ch).fixed_cost);
        const ship=purchaseNum(shipFor({shipSize:r.p.shipping_size},ch).cost);
        const gain=[fee,fixed,ship,r.cost].includes(null)?null:profitAt(price,r.cost,{fee_rate:fee,fixed_cost:fixed,shipping_cost:ship}).profit;
        return '<br>'+ch+' 出品価格 '+money(price)+' ／ '+(gain<0?'赤字見込':'見込利益')+' '+money(gain)+'（設定料率・固定費・送料で試算、追加整備費等は別）';
      }).join('');
    }
    function line(lines,r){
      const d=document.createElement('div'),i=r.i;
      d.className='line';
      d.innerHTML=`<b>${esc(i.id)} ・ ${esc(i.product_code)} ・ ${esc(r.stage)}</b> ${r.conflict?'取引要確認':''}<br>
        ${esc(r.model+' '+r.spec)} ${r.sold?(r.f.spec?'（確認済構成）':r.snapshot?'（販売時記録）':'（現行マスター参考）'):''}<br>
        仕入 ${esc(r.bought||'不明')} ${money(r.cost)} ／ 販売可能 ${esc(r.ready||'不明')} ${r.days==null?'':r.days+'日'}<br>
        ${r.sold?`売却 #${esc(r.saleId)} ${esc(r.date)} ${esc(i.sold_channel)} 売価 ${money(i.sold_price)} ／ 部分返金 ${money(r.f.partial_refund??0)} ／ 純売上 ${money(r.price)} ／ 販売費用 ${money(r.f.extra)} ／ 利益 ${money(r.profit)}`:'予定価格 '+money(i.plan_price)+estimate(r)}
        ${facts.error?'':`<details><summary>補足情報を編集</summary><form class="bar">
        ${r.sold?'':select('stage','販売状態',Object.fromEntries(['未確認','検品中','出品待ち','FBA納品中','販売可能'].map(s=>[s,s])))}
        ${input('ready','販売可能日',r.ready||'','date')}
        ${r.sold?`<p style="flex-basis:100%">仕入諸費用を除き、内訳を全て入力（該当なしは0円）。内訳が不明な場合は合計のみ入力。全て空欄なら利益は未確定です。</p>
        ${Object.entries(purchaseFields).map(([k,label])=>input(k,label+' 円',r.f[k]??'')).join('')}
        ${input('extra','販売費用合計 円',r.f.extra??'')}
        ${input('partial_refund','売価に未反映の部分返金累計 円',r.f.partial_refund??0)}`:''}
        ${input('model','確認済型式',r.f.model||'','text')}${input('spec','確認済構成（CPU / RAM / SSD）',r.f.spec||'','text')}
        <button>補足を保存</button><output></output></form></details>`}`;
      lines.append(d);
      const form=d.querySelector('form');
      if(!form)return;
      form.querySelectorAll('[id]').forEach(e=>{e.name=e.id.slice(3);e.removeAttribute('id')});
      if(!r.sold)form.elements.stage.value=IN_STOCK.includes(i.status)?r.stage:'未確認';
      if(r.sold){
        const fields=Object.keys(purchaseFields).map(k=>form.elements[k]);
        const total=form.elements.extra;
        let manual=r.f.channel_fee==null?total.value:'';
        const sync=()=>{
          const split=fields.some(el=>el.value!=='');
          if(split&&!total.readOnly)manual=total.value;
          total.readOnly=split;
          total.value=!split?manual:fields.every(el=>el.value!=='')?fields.reduce((n,el)=>n+Number(el.value),0):'';
        };
        fields.forEach(el=>el.oninput=sync);sync();
      }
      form.onsubmit=async e=>{
        e.preventDefault();
        if(!active())return;
        const data=Object.fromEntries(new FormData(form)), msg=form.querySelector('output');
        if(data.ready && (data.ready>(r.date||today) || r.bought && data.ready<r.bought)){
          msg.textContent='仕入日から販売日または本日までの日付を指定してください。';return;
        }
        const fact={fact_key:r.key,item_id:i.id,sale_id:r.saleId,available_on:data.ready||null,stage:data.stage||null,
          extra:purchaseNum(data.extra),model:data.model.trim()||null,spec:data.spec.trim()||null};
        if(r.sold)try{Object.assign(fact,purchaseCosts(data,i.sold_price))}
        catch(err){msg.textContent=err.message;return}
        const btn=form.querySelector('button');btn.disabled=true;
        try{
          const res=await sb.from('inventory_purchase_facts').upsert(fact);
          if(res.error)throw res.error;
          if(!active())return;
          facts.data.push(fact);all=rows();draw();toast('補足情報を保存しました');
        }catch{msg.textContent='保存できませんでした。費用内訳SQLの適用・権限・接続を確認してください。';btn.disabled=false}
      };
    }
    box.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=+b.dataset.tab;draw()});
    box.onchange=e=>{
      if(out.contains(e.target))return;
      if(!prefKey.endsWith('.') && prefs.includes(e.target.id.slice(3))){
        const cfg=Object.fromEntries(prefs.map(k=>[k,purchaseNum(val(k))]));
        if(Number.isInteger(cfg.min)&&cfg.min>0&&['hit','good','low'].every(k=>cfg[k]!=null&&cfg[k]<=100)){
          try{localStorage.setItem(prefKey,JSON.stringify(cfg))}catch{toast('この端末に判定条件を保存できませんでした')}
        }
      }
      draw();
    };
    q('#pa-find').oninput=draw;
    draw();
  }catch(err){
    if(active())box.innerHTML='<p role="alert">集計できませんでした。<button class="btn" onclick="openPurchase()">再読み込み</button></p>';
  }
}
