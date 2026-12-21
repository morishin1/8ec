'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function app() {
  const ctx = vm.createContext({
    document:{addEventListener(){},getElementById(){return {style:{}}}},
    window:{addEventListener(){}}
  });
  for (const file of ['restock','app'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../zaiko',file+'.js'),'utf8'),ctx);
  return ctx;
}

const now = Date.parse('2026-12-22T09:00:00+09:00');
const master = {code:'a',model:'MODEL',kind:'individual'};
const sold = (id,opts) => ({id,product_code:'a',status:'売却済',sold_channel:'Amazon',
  price:10000,purchase_fee:1000,sold_price:20000,purchased_on:'2026-12-04',...opts});
const sale = (id,day='2026-12-10') => ({ref_id:id,action:'売却',occurred_at:day+'T00:00:00+09:00'});

test('JSTの期間境界と取消・再売却。削除個体と商品コード違いを混ぜない',()=>{
  const c=app();
  const items=[sold('1'),sold('2',{sold_channel:'amazon'}),sold('3'),sold('4'),sold('5'),
    sold('6',{deleted_at:'2026-12-01'}),sold('7',{product_code:'b'})];
  const undo = id => ({...sale(id),action:'売却取消'});
  const events=[sale('1'),undo('1'),sale('1'),undo('4'),sale('4'),sale('2','2026-09-24'),
    sale('3','2026-09-23'),sale('5','2026-11-22'),sale('6'),sale('7')];
  const rows=c.restockGroups(items,[master,{...master,code:'b'}],[],[],events,now);
  assert.equal(rows.length,2);
  assert.equal(rows[0].n,3);
  assert.equal(rows[0].recent,1);
  assert.equal(rows[0].amazon,3);
  assert.equal(rows[0].timed,1);
  assert.equal(rows[0].median,6);
  assert.equal(rows[0].fbaRecord,false);
});

test('同一商品のFBA移動記録を優先。販売可能な在庫と出品中を引き、貸出・故障は引かない',()=>{
  const c=app();
  const source = Array.from({length:8},(_,i)=>sold(String(i)));
  const events=source.map(i=>sale(i.id));
  const groups = extra=>c.restockGroups(source.concat(extra),[master],[{id:3,name:'FBA'}],
    [{ref_id:'2'}],events,now);
  const current = [sold('8',{status:'在庫',location_id:3}),sold('9',{status:'出品中'}),
    sold('10',{status:'故障'}),sold('11',{status:'貸出中'})];
  const [g]=groups(current);
  assert.equal(g.fbaStock,1);
  assert.equal(g.gap,1);
  assert.equal(g.gross,9000);
  assert.equal(groups([])[0].fbaRecord,true);
  const ranked=c.restockRank([{...g,fbaRecord:false,conservative:12000},g],5000,45);
  assert.equal(ranked[0].fbaRecord,true);
  assert.equal(ranked[0].group,0);
  assert.equal(c.restockRank(groups([...current,sold('12',{status:'在庫'})]),5000,45)[0].group,2);
});

test('原価0・諸費用欠落・単発・日付不足を推奨しない。直近値下がり、鈍化、滞留を反映',()=>{
  const c=app();
  const run=(items,events=items.map(i=>sale(i.id)))=>c.restockRank(
    c.restockGroups(items,[master],[],[],events,now),5000,45)[0];
  assert.equal(run([sold('1')]).group,1);
  for(const missing of [{price:0},{price:null},{purchase_fee:null},{sold_price:0},{purchased_on:null}]) {
    const row=run([sold('1'),sold('2',missing)]);
    assert.equal(row.group,1);
    assert.equal(row.gross,9000);
  }
  const slow=[sold('1',{purchased_on:'2026-10-01'}),sold('2',{purchased_on:'2026-10-01'})];
  assert.equal(run(slow).group,2);
  assert.equal(run(slow,slow.map(i=>sale(i.id,'2026-10-10'))).gap,0);
  const cheap=run([sold('1',{sold_price:14000}),slow[1]],[sale('1'),sale('2','2026-10-10')]);
  assert.equal(cheap.group,2);
  assert.equal(cheap.amzPrice,14000);
  assert.equal(cheap.gross,6000);
  assert.equal(cheap.recentGross,3000);
  assert.equal(c.restockRank([cheap],3000,45)[0].group,0);
});

test('上限は販売手数料・固定費・FBA等・希望利益を引き端数を切り捨てる。未設定は算出しない',()=>{
  const c=app();
  assert.equal(c.restockCeiling(30001,.1,100,2000,6000),18900);
  for (const x of [null,undefined,NaN,-1]) assert.equal(c.restockCeiling(30000,.1,0,x,5000),null);
  assert.equal(c.restockCeiling(30000,null,0,0,5000),null);
});

test('管理者限定。取得失敗時や閉じた後の応答で別の画面を上書きしない',async()=>{
  const c=app();
  let opened=0;
  c.openModal=()=>{opened++};
  assert.equal(c.restockButton('pri'),'');
  await c.openRestock();
  assert.equal(opened,0);
  vm.runInContext("me.role='admin'; ui.loaded=true",c);
  assert.match(c.restockButton('pri'),/onclick="openRestock\(\)">仕入れ<\/button>/);
  let on=true;
  const box={innerHTML:''};
  c.document.getElementById=id=>id==='modal'?{classList:{contains:()=>on}}:box;
  c.loadInventoryRows=async()=>({error:Error()});
  c.restockEvents=async()=>[];
  await c.openRestock();
  assert.match(box.innerHTML,/再読み込み/);
  box.innerHTML='other';
  const pending=c.openRestock();
  on=false;
  await pending;
  assert.equal(box.innerHTML,'other');
});

test('500件を超える売却・取消履歴も続きから読む',async()=>{
  const c=app();
  vm.runInContext(`sb={from(){return {select(){return this},eq(){return this},in(){return this},
    gte(){return this},lte(){return this},order(){return this},range(start,end){
      return {data:Array.from({length:Math.min(501,end+1)-start},(_,i)=>start+i)}
    }}}}`,c);
  const events=await c.restockEvents(now);
  assert.equal(events.length,501);
  assert.equal(events.at(-1),500);
});

test('仕入れボタンは管理者だけに表示し、メニューを閉じて画面遷移せず候補を開く',()=>{
  const c=app(), actions=[];
  c.openRestock=()=>actions.push('open');
  c.toggleDrawer=on=>actions.push(on);
  const entry=()=>c.myMenu().find(([key])=>key==='restock');
  assert.equal(entry(),undefined);
  c.openMenuScreen('restock');
  assert.deepEqual(actions,[]);
  vm.runInContext("me.role='admin'",c);
  assert.equal(entry()[2],'仕入れ');
  c.openMenuScreen('restock');
  assert.deepEqual(actions,[false,'open']);
});

test('上段は主要操作のみ。その他を含め、権限のある各項目を一度ずつ表示する',()=>{
  const c=app();
  for (const role of ['viewer','editor','admin']) {
    vm.runInContext('me.role="'+role+'"',c);
    const html=c.inventoryMenuHtml();
    const [main,extra]=html.split('<details');
    const keys=s=>Array.from(s.matchAll(/openMenuScreen\('([a-z]+)'\)/g),m=>m[1]);
    assert.deepEqual(keys(main),role==='admin' ? ['dash','list','sales','restock','in','stock']
      : ['dash','list','sales','in','stock']);
    assert.deepEqual(keys(html).sort(),Array.from(c.myMenu(),row=>row[0]).sort());
    assert.equal(html.match(/navbadge/g).length,1);
    assert.match(extra,/その他/);
    if (role==='admin') assert.match(extra,/商品登録.*営業・販促.*管理設定/s);
    else assert.doesNotMatch(html,/仕入れ|商品登録|営業・販促|管理設定/);
  }
});

test('期間別の粗利合計・台あたり・粗利率は売価と原価の揃った個体から計算する',()=>{
  const c=app();
  const items=[sold('1'),sold('2',{sold_price:30000}),sold('3',{price:0}),sold('4',{purchased_on:'2026-10-01'})];
  const [g]=c.restockGroups(items,[master],[],[],[sale('1'),sale('2'),sale('3'),sale('4','2026-11-22')],now);
  const m=c.restockMetrics(g,30);
  assert.equal(m.sold,3);
  assert.equal(m.known,2);
  assert.equal(m.total,28000);
  assert.equal(m.unit,14000);
  assert.equal(m.margin,56);
  assert.equal(m.days,6);
  assert.equal(c.restockMetrics(g,90).total,37000);
  assert.equal(c.restockMetrics({sales:[g.sales.at(-1)]},30),null);
  assert.equal(c.restockMetrics({sales:[g.sales[2]]},90).total,null);
});

test('各指標は補充判定をまたいで並び、同値は同順位。欠損は赤字より後ろで順位なし',()=>{
  const c=app();
  const data=[
    {group:0, metrics:{sold:2,total:150,unit:75,margin:25,days:7,latest:1}},
    {group:1, metrics:{sold:2,total:null,unit:null,margin:null,days:null,latest:4}},
    {group:2, metrics:{sold:6,total:180,unit:30,margin:30,days:10,latest:2}},
    {group:2, metrics:{sold:1,total:-30,unit:-30,margin:-5,days:0,latest:3}}
  ];
  const order=key=>c.restockOrder(data,key);
  assert.equal(order('recommend')[0].group,0);
  assert.deepEqual(Array.from(order('sold'),g=>g.rank),[1,2,2,4]);
  assert.deepEqual(Array.from(order('total'),g=>g.metrics.total),[180,150,-30,null]);
  assert.equal(order('total').at(-1).rank,null);
  assert.equal(order('unit')[0].metrics.unit,75);
  assert.equal(order('margin')[0].metrics.margin,30);
  assert.equal(order('days')[0].metrics.days,0);
  assert.equal(order('days').at(-1).rank,null);
  assert.equal(order('latest')[0].metrics.latest,4);
  assert.equal(data[0].group,0);
});
