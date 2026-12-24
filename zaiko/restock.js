'use strict';

// 管理者が開いた時だけ集計する。販売一覧の絞り込みや履歴のキャッシュは変更しない。
function restockButton(style) {
  return canAdmin() ? `<button class="btn restock-shortcut ${style}" onclick="openRestock()">仕入れ</button>` : '';
}

// 販売指標の順位は、絞り込んだ全商品を対象にする。補充判定は期間を切り替えても共通。
const restockSorts = {
  recommend:'仕入れおすすめ順', sold:'販売台数が多い順', total:'粗利合計が高い順',
  unit:'1台あたり粗利が高い順', margin:'粗利率が高い順', days:'早く売れた順', latest:'最近売れた順'
};

function restockMetrics(g,period) {
  const sales = g.sales.filter(s => s.age < period);
  if (!sales.length) return null;
  const known = sales.filter(s => s.gross != null);
  const total = known.length ? known.reduce((sum,s) => sum+s.gross,0) : null;
  const revenue = known.reduce((sum,s) => sum+s.price,0);
  const timed = sales.filter(s=>s.days != null);
  return {sold:sales.length,known:known.length,total,unit:known.length ? total/known.length : null,
    margin:revenue ? 100*total/revenue : null,days:restockMedian(timed.map(s=>s.days)),
    latest:Date.parse(sales[0].date),amazon:sales.filter(s=>s.amazon).length,timed:timed.length};
}

function restockOrder(rows,sort) {
  // 既定のおすすめ順で同値の表示順を安定させる。未集計と赤字は区別する。
  const sorted = rows.slice();
  if (sort !== 'recommend') sorted.sort((a,b) => {
    const x=a.metrics[sort], y=b.metrics[sort];
    if (x == null || y == null) return Number(x == null)-Number(y == null);
    return sort === 'days' ? x-y : y-x;
  });
  let rank;
  return sorted.map((g,i) => {
    const value = g.metrics[sort];
    if (sort === 'recommend' || !i || value !== sorted[i-1].metrics[sort]) rank = i+1;
    return {...g,rank:sort !== 'recommend' && value == null ? null : rank};
  });
}

const RESTOCK_DAY = 86400000;
const restockDate = ms => new Date(ms + 9 * 3600000).toISOString().slice(0,10);

function restockMedian(values) {
  if (!values.length) return null;
  const xs = values.slice().sort((a,b) => a-b);
  return (xs[Math.floor((xs.length-1)/2)] + xs[Math.floor(xs.length/2)]) / 2;
}

function restockGroups(items, products, locations, moves, events, now) {
  const today = Date.parse(restockDate(now));
  const fba = new Set(locations.filter(l => normModel(l.name) === 'FBA').map(l => l.id));
  const moved = new Set(moves.map(t => t.ref_id));
  const masters = new Map(products.map(p => [p.code,p]));
  const groups = new Map(), latest = new Map();
  // 同時刻は取引IDの降順。直近が取消なら過去の売却を復活させない。
  for (const t of events) {
    if (!latest.has(t.ref_id)) latest.set(t.ref_id,t);
  }
  for (const i of items) {
    const p = masters.get(i.product_code);
    if (!p || p.kind !== 'individual' || i.deleted_at || i.status === '廃棄') continue;
    if (!groups.has(p.code)) groups.set(p.code,{p, stock:0, unknown:0, fbaStock:0, fbaRecord:false, sales:[]});
    const g = groups.get(p.code);
    const inFba = fba.has(i.location_id);
    if (inFba || moved.has(i.id)) g.fbaRecord = true;
    if (IN_STOCK.includes(i.status)) {
      g.stock++;
      if (inFba) g.fbaStock++;
    }
    if (i.status === '不明') g.unknown++;
    const t = latest.get(i.id);
    if (i.status !== '売却済' || t?.action !== '売却') continue;
    const time = Date.parse(t.occurred_at);
    if (!Number.isFinite(time) || time > now) continue;
    const date = restockDate(time);
    const age = (today - Date.parse(date)) / RESTOCK_DAY;
    if (age >= 90) continue;
    const days = (Date.parse(date) - Date.parse(i.purchased_on)) / RESTOCK_DAY;
    const valid = i.sold_price > 0 && i.price > 0 && i.purchase_fee != null &&
      String(i.purchase_fee).trim() !== '' && i.purchase_fee >= 0;
    g.sales.push({date, age, days:days >= 0 ? days : null, amazon:normModel(i.sold_channel) === 'AMAZON',
      price:i.sold_price > 0 ? Number(i.sold_price) : null,
      cost:valid ? costOf(i) : null, gross:valid ? Number(i.sold_price) - costOf(i) : null});
  }

  const avg = rows => rows.length ? rows.reduce((sum,s) => sum+s.gross,0)/rows.length : null;
  return [...groups.values()].filter(g => g.sales.length).map(g => {
    const sales = g.sales.sort((a,b) => a.age-b.age);
    const recent = sales.filter(s => s.age < 30);
    const known = sales.filter(s => s.gross != null);
    const timed = sales.filter(s => s.days != null);
    const amazon = sales.filter(s => s.amazon);
    const amzPrices = amazon.filter(s => s.price != null);
    const medianPrice = restockMedian(amzPrices.map(s => s.price));
    const costs = known.map(s => s.cost);
    const gross = avg(known), recentGross = avg(known.filter(s => s.age < 30));
    const target = Math.min(recent.length, Math.ceil(sales.length/3));
    return {...g, n:sales.length, recent:recent.length, amazon:amazon.length,
      amzPrice:medianPrice == null ? null : Math.min(medianPrice, amzPrices[0].price),
      known:known.length, timed:timed.length, gross, recentGross,
      costRange:costs.length ? [Math.min(...costs),Math.max(...costs)] : null,
      dayRange:timed.length ? [Math.min(...timed.map(s=>s.days)),Math.max(...timed.map(s=>s.days))] : null,
      conservative:recentGross == null ? gross : Math.min(gross,recentGross),
      median:restockMedian(timed.map(s => s.days)), gap:Math.max(0,target-g.stock)};
  });
}

function restockRank(groups, minGross, maxDays) {
  return groups.map(g => {
    const hold = [], review = [];
    if (!g.recent) hold.push('直近30日の販売なし');
    else if (!g.gap) hold.push('在庫で補充目安を満たしています');
    if (g.n < 2) review.push('販売が1台のみ');
    if (g.known < Math.min(2,g.n) || g.known * 2 < g.n || (g.recentGross == null && g.recent))
      review.push('売価・原価の記録不足');
    else if (g.conservative <= 0 || g.conservative < minGross) hold.push('粗利が基準未満');
    if (g.timed < Math.min(2,g.n) || g.timed * 2 < g.n) review.push('仕入日の記録不足');
    else if (g.median > maxDays) hold.push('販売までの日数が基準超過');
    if (g.unknown) review.push('状態不明の在庫あり');
    if (!g.p.model || normModel(g.p.model) === '不明' || /ナド|など/.test(normModel(g.p.model)))
      review.push('型番の混在を確認');
    const group = hold.length ? 2 : review.length ? 1 : 0;
    return {...g, group, reason:[...hold,...review].join('・')};
  }).sort((a,b) => a.group-b.group || b.fbaRecord-a.fbaRecord ||
    (b.conservative ?? -Infinity)-(a.conservative ?? -Infinity) ||
    (a.median ?? Infinity)-(b.median ?? Infinity) || b.n-a.n || a.p.code.localeCompare(b.p.code));
}

async function restockEvents(now,allHistory=false) {
  const since = allHistory ? '0001-01-01T00:00:00Z' : restockDate(now-89*RESTOCK_DAY)+'T00:00:00+09:00';
  const events = [];
  for (;;) {
    const {data,error} = await sb.from('inventory_transactions')
      .select('ref_id,action,occurred_at,id').eq('ref_kind','item').in('action',['売却','売却取消'])
      .gte('occurred_at',since).lte('occurred_at',new Date(now).toISOString())
      .order('occurred_at',{ascending:false}).order('id',{ascending:false})
      .range(events.length, events.length+499);
    if (error) throw error;
    events.push(...data);
    if (data.length < 500) return events;
  }
}

async function openRestock(legacy=false) {
  if (!legacy && typeof openPurchase==='function') return openPurchase();
  if (!canAdmin()) return;
  openModal('仕入れランキング','<div id="restock" role="region" aria-label="仕入れランキング"><p role="status">販売・在庫・FBA移動履歴を集計中…</p></div>',
    [['閉じる','closeModal()','btn ghost']]);
  const box = $('restock'), now = Date.now();
  const active = () => canAdmin() && box === $('restock') && $('modal').classList.contains('on');
  try {
    if (!ui.loaded && !await loadAll()) throw new Error();
    if (!active()) return;
    const [items,moves,events] = await Promise.all([
      loadInventoryRows('inventory_items','id,product_code,status,deleted_at,location_id,sold_channel,sold_price,price,purchase_fee,purchased_on','id'),
      loadInventoryRows('inventory_transactions','id,ref_id','id',{ref_kind:'item',action:'移動',after_value:'FBA'}),
      restockEvents(now)
    ]);
    if (!active()) return;
    if (items.error || moves.error) throw items.error || moves.error;
    const groups = restockGroups(items.data,db.masters,db.locs,moves.data,events,now);
    showRestock(box,groups,now);
  } catch (e) {
    if (active()) box.innerHTML = '<p role="alert">仕入れランキングを集計できませんでした。 <button class="btn sm" onclick="openRestock(true)">再読み込み</button></p>';
  }
}

const restockLabels = ['補充候補','要確認','見送り','すべて'];
const restockYen = value => value == null ? '—' : yen(Math.round(value));

function restockCeiling(price,rate,fixed,extra,profit) {
  if (![price,rate,fixed,extra,profit].every(x => Number.isFinite(x) && x >= 0) || rate >= 1) return null;
  return Math.floor(price*(1-rate)-fixed-extra-profit);
}

function restockCard(g,index,sort) {
  const p = g.p, m = g.metrics;
  const cell = (key,label,value) => `<span class="rs-cell${sort===key?' rs-highlight':''}"><small>${label}</small>${value}</span>`;
  const range = (pair,format) => pair ? [...new Set(pair)].map(format).join('〜') : '—';
  const fba = g.fbaRecord ? 'FBA記録あり' : 'FBA未確認';
  const name = [p.maker,p.model || p.name || p.code].filter(Boolean).join(' ').normalize('NFKC');
  const settings = chanSetting('amazon'), rate = effectiveFee('amazon').rate;
  const fixed = settings.fixed_cost == null ? null : Number(settings.fixed_cost);
  const canEstimate = restockCeiling(g.amzPrice,rate,fixed,0,0) != null;
  const partial = m.known < m.sold;
  return `<article class="rs-card rs-${g.group}" data-index="${index}">
    <details>
      <summary class="rs-grid">
        <span class="rs-rank">${g.rank == null ? '—' : g.rank+'位'}</span>
        <span class="rs-name"><strong>${esc(name)}</strong>
          <span class="rs-tags"><b>${restockLabels[g.group]}${g.group === 0 ? ' '+g.gap+'台' : ''}</b>
          <span class="${g.fbaRecord ? 'rs-fba' : ''}">${fba}</span>
          ${partial ? `<span class="rs-partial">粗利 ${m.known}/${m.sold}台</span>` : ''}
          ${sort==='latest' ? `<span class="rs-highlight">最終販売 ${g.sales[0].date}</span>` : ''}</span>
        </span>
        ${cell('sold','販売数',m.sold+'台')}
        ${cell('total','粗利合計',restockYen(m.total))}
        ${cell('unit','粗利／台',restockYen(m.unit))}
        ${cell('margin','粗利率',m.margin==null?'—':m.margin.toFixed(1)+'%')}
        ${cell('days','販売まで',m.days==null?'—':m.days+'日')}
        ${cell('stock','現在庫',g.stock+'台')}
        <span class="rs-arrow" aria-hidden="true"></span>
      </summary>
      <div class="rs-detail">
        ${g.reason ? `<p class="rs-why">${g.reason}</p>` : ''}
        <p>集計期間内のAmazon販売 ${m.amazon}台　粗利集計 ${m.known}/${m.sold}台　販売日数集計 ${m.timed}/${m.sold}台</p>
        <p>90日販売 ${g.n}台（粗利／台 ${restockYen(g.gross)}）　30日販売 ${g.recent}台（粗利／台 ${restockYen(g.recentGross)}）</p>
        <p>最終販売 ${g.sales[0].date}　直近の売価 ${restockYen(g.sales[0].price)}　FBA在庫 ${g.fbaStock}台</p>
        <p>直近90日の仕入原価 ${range(g.costRange,restockYen)}（粗利集計 ${g.known}/${g.n}台）　販売まで ${range(g.dayRange,d=>d+'日')}（${g.timed}/${g.n}台）</p>
        <p>${esc(p.code)}　${esc(p.spec || '')} <a href="${esc(pathFor('prod',p.code))}" target="_blank" rel="noopener">商品詳細を開く ↗</a></p>
        ${canEstimate ? `<div class="rs-estimate">
          <b>Amazonでの仕入れ上限を試算</b>
          <p>直近90日の参考売価 ${restockYen(g.amzPrice)}（実売中央値と直近価格の低い方）・販売手数料 ${esc(pctOf(rate))}%・固定費 ${yen(fixed)}</p>
          <div class="rs-fields">
            <label>FBA費用・送料などの合計（円／台）<input type="number" min="0" max="99999999" step="1" required class="input rs-cost" placeholder="未入力"></label>
            <label>残したい利益（円／台）<input type="number" min="0" max="99999999" step="1" required class="input rs-goal" placeholder="未入力"></label>
          </div>
          <output>費用と利益を入力すると、仕入諸費用込みの上限が出ます。</output>
        </div>` : '<p>Amazonの実売価格または手数料設定がないため、仕入れ上限は算出できません。</p>'}
      </div>
    </details>
  </article>`;
}

function showRestock(box,groups,now) {
  box.innerHTML = `<div class="rs-controls">
      <label>並び替え<select id="rs-sort" class="input">
        ${Object.entries(restockSorts).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}
      </select></label>
      <label>集計期間<select id="rs-period" class="input"><option value="90">直近90日</option><option value="30">直近30日</option></select></label>
      <label>型番・メーカー<input id="rs-search" class="input" type="search" placeholder="商品を検索"></label>
      <label><input id="rs-only" type="checkbox"> FBA記録あり</label>
    </div>
    <div class="rs-period" role="status"></div>
    <p class="rs-note">粗利は販売手数料・送料・FBA費用の控除前です。FBA記録は保管・移動履歴に基づきます。納品可否は別途ご確認ください。</p>
    <details class="rs-help"><summary>補充条件の変更・ランキングの見方</summary>
      <div class="rs-fields">
      <label>最低粗利／台<select class="input" id="rs-min">
        ${[0,3000,5000,10000,20000,30000,50000].map(n=>`<option value="${n}" ${n===5000?'selected':''}>${n?yen(n):'黒字'}</option>`).join('')}
      </select></label>
      <label>販売までの中央値<select class="input" id="rs-days">
        ${[14,30,45,60,90].map(n=>`<option value="${n}" ${n===45?'selected':''}>${n}日以内</option>`).join('')}
      </select></label>
      </div>
      <p>販売数は売却済みの台数です。粗利は実売価格から仕入価格と仕入諸費用を引き、仕入価格0円や金額未登録の個体を除いて集計します。粗利率は対象個体の粗利合計をその売上合計で割ります。販売日数は仕入日から売却日までの中央値です。</p>
      <p>各指標は選択期間に売れた商品が対象です。同じ値は同順位、集計できない商品は末尾の「—」です。商品を開くと補充判断の理由と仕入れ上限の試算を確認できます。</p>
      <p>補充判定は集計期間にかかわらず90日と30日の実績を比較します。同じ商品コードで90日に2台以上かつ30日に1台以上売れ、両期間の平均粗利と90日の販売日数が基準を満たすものが候補です。粗利と日数はそれぞれ90日で2台以上かつ販売の半数以上の記録が必要です。</p>
      <p>補充目安は30日の販売数と90日の月平均（切り上げ）の少ない方から在庫・出品中の台数を引きます。発注残は含みません。おすすめ順では判定区分、FBA記録、平均粗利（30日と90日の低い方）、回転の早さ、販売数を優先します。</p>
    </details>
    <div class="rs-tabs"></div>
    <div class="rs-grid rs-head"><span>順位</span><span>商品・補充判定</span>
      ${[['sold','販売数'],['total','粗利合計'],['unit','粗利／台'],['margin','粗利率'],['days','販売まで']].map(([key,label])=>
        `<button type="button" data-sort="${key}">${label}</button>`).join('')}
      <span>現在庫</span></div>
    <div id="rs-list"></div>`;
  let tab = 3, rows;
  const list = $('rs-list'), tabs = box.querySelector('.rs-tabs');
  const head=box.querySelector('.rs-head'),sortInput=$('rs-sort');
  const drafts = new Map();
  function paint() {
    if (!canAdmin()) { box.replaceChildren(); return; }
    const sort=sortInput.value, period=Number($('rs-period').value);
    const query = normModel($('rs-search').value);
    const filtered = groups.filter(g => (!$('rs-only').checked || g.fbaRecord) &&
      normModel([g.p.maker,g.p.model,g.p.name,g.p.code].join(' ')).includes(query));
    const ranked = restockRank(filtered,Number($('rs-min').value),Number($('rs-days').value))
      .map(g=>({...g,metrics:restockMetrics(g,period)})).filter(g=>g.metrics);
    const matches = k => k === 3 ? ranked : ranked.filter(g => g.group === k);
    tabs.innerHTML = [3,0,1,2].map(k =>
      `<button type="button" data-tab="${k}" aria-pressed="${tab===k}">${restockLabels[k]} ${matches(k).length}</button>`).join('');
    rows = restockOrder(matches(tab),sort);
    const total = key => rows.reduce((sum,g) => sum+g.metrics[key],0);
    box.querySelector('.rs-period').innerHTML = `<span>${restockDate(now-(period-1)*RESTOCK_DAY)} 〜 ${restockDate(now)}（日本時間）</span><span>${rows.length}商品・販売 ${total('sold')}台・粗利集計 ${total('known')}台</span>`;
    head.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.sort===sort));
    list.innerHTML = rows.length ? rows.map((g,i)=>restockCard(g,i,sort)).join('') :
      '<p class="rs-empty">該当する商品はありません。条件や表示区分を変更してください。</p>';
    for (const card of list.children) {
      const saved = drafts.get(rows[card.dataset.index]?.p.code);
      if (!saved) continue;
      const [cost,goal] = card.querySelectorAll('input');
      cost.value=saved.cost;
      goal.value=saved.goal;
      card.querySelector('output').textContent=saved.result;
    }
  }
  head.onclick = e => {
    if (!e.target.dataset.sort) return;
    sortInput.value=e.target.dataset.sort;
    paint();
    $('modalBody').scrollTop=0;
  };
  tabs.onclick = e => {
    if (!e.target.matches('button')) return;
    tab = Number(e.target.dataset.tab);
    paint();
    tabs.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  };
  box.querySelector('.rs-controls').oninput = paint;
  box.querySelector('.rs-help').oninput = paint;
  list.oninput = e => {
    const card = e.target.closest('.rs-card');
    if (!card || !canAdmin()) return;
    const g = rows[card.dataset.index];
    const [cost,goal] = card.querySelectorAll('input');
    const cap = restockCeiling(g.amzPrice,effectiveFee('amazon').rate,Number(chanSetting('amazon').fixed_cost),
      cost.valueAsNumber,goal.valueAsNumber);
    card.querySelector('output').textContent = !cost.validity.valid || !goal.validity.valid || cap == null
      ? '費用と利益を0以上の整数で入力してください。'
      : cap <= 0 ? 'この条件では利益目標に届きません。' : '仕入れ上限（諸費用込み） '+yen(cap)+'／台';
    drafts.set(g.p.code,{cost:cost.value,goal:goal.value,result:card.querySelector('output').textContent});
  };
  paint();
}
