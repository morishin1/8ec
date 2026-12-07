'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../zaiko/app.js'), 'utf8');
function inventory(role = 'admin') {
  const app = vm.createContext({
    window: { addEventListener() {} }, document: { addEventListener() {}, getElementById() { return { style: {} }; } },
    location: { pathname: '/zaiko/list', search: '?view=individual' }, URLSearchParams
  });
  vm.runInContext(readFileSync(path.join(__dirname, '../zaiko/inventory-economics.js'), 'utf8'), app);
  vm.runInContext(source, app);
  const { db, me, ui, shownItemIds } = vm.runInContext('({ db, me, ui, shownItemIds })', app);
  me.role = role;
  db.locs = [{ id: 'east', name: '柏倉庫', kind: 'site' }, { id: 'west', name: '他拠点', kind: 'site' }];
  db.masters = [
    { code: 'P', model: 'KS-123', maker: '試験社', name: '在庫商品', kind: 'individual' },
    { code: 'Q', model: 'BOX', name: '数量品', kind: 'quantity', location_id: 'west', qty: 8 }
  ];
  db.items = [
    ['confirmed', 'east', '在庫'], ['listed', 'west', '出品中'], ['new', 'west', '貸出中'],
    ['sold', 'east', '売却済'], ['gone', 'west', '廃棄']
  ].map(([id, location_id, status]) => ({ id, location_id, status, product_code: 'P', serial: 'S-' + id }));
  db.stocktake = { id: 1, status: 'open' };
  db.stChecked = [{ item_id: 'confirmed', expected: true, checked_at: '2026-12-01' },
    { item_id: 'listed', expected: true }];
  db.channels = [{ item_id: 'listed', channel: 'amazon', state: '出品中' }];
  app.reindexChannels();
  const ids = () => Array.from(app.unitsFiltered(), r => r.i.id).sort();
  return { app, db, ui, ids, shownItemIds };
}

test('全権限の初期一覧に、他拠点・出品中・棚卸未確認・棚卸後入荷・数量管理も含まれる', () => {
  for (const role of ['admin', 'member', 'viewer']) {
    const { app, ui, ids } = inventory(role);
    app.applyDefaultStocktakeLoc();
    assert.equal(ui.stScope, 'east');
    assert.equal(ui.fLoc, '');
    assert.deepEqual(ids(), ['Q', 'confirmed', 'listed', 'new']);
    assert.deepEqual(Array.from(app.listFilterLabels()), []);
    ui.fScope = 'all';
    assert.deepEqual(ids(), ['Q', 'confirmed', 'gone', 'listed', 'new', 'sold']);
  }
});

test('キーワード・拠点・棚卸・販売先・過去の状態を個別に選べる', () => {
  const { ui, ids } = inventory();
  ui.q = 'ｓ－ＬＩＳＴＥＤ';
  assert.deepEqual(ids(), ['listed']);
  ui.q = 'ＫＳ－１２３';
  ui.fLoc = 'west';
  assert.deepEqual(ids(), ['listed', 'new']);
  ui.fCheck = 'todo';
  assert.deepEqual(ids(), ['listed']);
  ui.fCheck = '';
  ui.listMode = 'amazon';
  assert.deepEqual(ids(), ['listed']);
  ui.listMode = 'unit';
  ui.fLoc = '';
  ui.fSt = '廃棄';
  assert.deepEqual(ids(), ['gone']);
});

test('「在庫一覧」は以前の条件と選択を解除し、個体別・詳細検索を閉じた状態で開く', () => {
  const { app, ui, ids } = inventory();
  Object.assign(ui, { q: '古い検索', fLoc: 'east', fSt: '売却済', fScope: 'all', fCheck: 'done',
    fMissingListing: 'amazon', fList: 'none', listMode: 'model', listStatsOpen: true, listFiltersOpen: true,
    sort: 'old', selItems: { gone: true } });
  let destination;
  app.go = key => { destination = key; };
  app.openMenuScreen('list');
  assert.equal(destination, 'list');
  assert.equal(ui.listMode, 'unit');
  assert.equal(ui.listFiltersOpen || ui.listStatsOpen, false);
  assert.equal(ui.sort, 'new');
  assert.deepEqual(Object.keys(ui.selItems), []);
  assert.deepEqual(ids(), ['Q', 'confirmed', 'listed', 'new']);
});

test('600件目より後も最終ページまで到達でき、全選択は表示ページ内の個体だけを対象とする', () => {
  const { app, db, ui, shownItemIds } = inventory();
  db.masters = db.masters.slice(0, 1);
  db.items = Array.from({ length: 653 }, (_, i) => ({
    id: String(i + 1).padStart(3, '0'), product_code: 'P', status: '在庫'
  }));
  const seen = [];
  for (let page = 1; page <= 14; page++) {
    ui.listPage = page;
    seen.push(...shownItemIds());
  }
  assert.deepEqual(seen, db.items.map(i => i.id));
  assert.deepEqual(Array.from(shownItemIds()), ['651', '652', '653']);
  ui.q = 'S-DOES-NOT-EXIST';
  assert.equal(app.unitsFiltered().length, 0);
  ui.q = '時短';
  db.items[0].serial = '時短';
  assert.deepEqual(Array.from(shownItemIds()), ['001']);
  assert.equal(ui.listPage, 1);
});

test('損益分岐と成約価格別利益・価格未設定の扱い', () => {
  const {app} = inventory();
  const st = {fee_rate:0.1,fixed_cost:0,shipping_cost:800};
  assert.equal(app.minimumSalePrice(10000,st),12000);
  assert.ok(app.profitAt(11999,10000,st).profit < 0);
  assert.equal(app.profitAt(15000,10000,st).profit,2700);
  assert.equal(app.profitAt(14000,10000,st).profit,1800);
  assert.equal(app.minimumSalePrice(10000,{...st,shipping_cost:null}),null);
});

test('成約集計は同一商品・販路・期間の実売だけを使う', () => {
  const {app,db} = inventory();
  const now=Date.parse('2026-12-08T12:00Z');
  db.items = ['a','b','unknown','unsold','old'].map((id,n)=>({id,product_code:'P',
    sold_channel:'amazon',sold_price:(n+1)*100,status:id==='unsold'?'在庫':'売却済'}));
  db.soldAt={a:'2026-12-02',b:'2026-12-03',old:'2025-12-01'};
  const groups=app.salesGroupsFor(['P'],7,now);
  assert.equal(groups.length,1);
  assert.equal(groups[0].rows.length,2);
  assert.equal(groups[0].median,150);
});

test('価格順は全結果に適用し、どちらの方向でも未設定を末尾にする', () => {
  const {app,ui} = inventory();
  const rows=Array.from({length:63},(_,n)=>({kind:'qty',m:{unit_price:n||null},i:{id:String(n)}}));
  ui.sort='high';
  assert.equal(app.sortUnits(rows)[0].m.unit_price,62);
  assert.equal(rows.at(-1).m.unit_price,null);
  ui.sort='low';
  assert.equal(app.sortUnits(rows)[0].m.unit_price,1);
  assert.equal(rows.at(-1).m.unit_price,null);
});
