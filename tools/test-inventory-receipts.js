'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function inventoryApp() {
  const document = {
    addEventListener() {},
    getElementById() { return { style: {} }; }
  };
  const app = vm.createContext({
    document, window: { addEventListener() {} }, URLSearchParams,
    location: { pathname: '/zaiko/list', search: '?view=individual&batch=42' }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../zaiko/app.js'), 'utf8'), app);
  app.shownItemIds = vm.runInContext('shownItemIds', app);
  const state = vm.runInContext('({me, db, ui})', app);
  state.me.role = 'admin';
  state.db.masters = [
    {code: 'shared', name: 'テスト品', kind: 'individual'},
    {code: 'quantity', name: '数量品', kind: 'quantity'}
  ];
  state.db.items = ['prior', 'new-01', 'new-02'].map(id => ({
    id, product_code: 'shared', status: '在庫', location_id: 'store'
  }));
  state.db.imports = [{
    id: 42, kind: 'purchase', product_codes: ['shared'], item_ids: ['new-01', 'new-02'],
    item_count: 2, product_count: 1
  }];
  Object.assign(state.ui, {fBatch: 42, listMode: 'model', fScope: '', fMissingListing: 'amazon',
    fLoc: 'other-location', q: 'unrelated search'});
  return { app, ...state };
}

test('仕入明細・全選択は、棚卸・出品・通常検索にかかわらず今回の管理番号だけを使う', () => {
  const {app, ui} = inventoryApp();
  assert.deepEqual(Array.from(app.shownItemIds()), ['new-01', 'new-02']);
  const html = app.viewList();
  assert.match(html, /仕入明細/);
  assert.match(html, /data-item="new-02"/);
  assert.doesNotMatch(html, /data-item="prior"|id="f-q"/);
  assert.equal(ui.fMissingListing, 'amazon');
  assert.equal(ui.listMode, 'model');
  assert.equal(ui.q, 'unrelated search');
});

test('古い履歴と数量品は記録された型番だけを表示し、個体を推定しない', () => {
  const {app, db} = inventoryApp();
  const batch = db.imports[0];
  batch.item_ids = [];
  assert.deepEqual(Array.from(app.shownItemIds()), []);
  assert.match(app.viewList(), /管理番号が記録されていない/);
  assert.match(app.viewList(), /products\/shared/);
  batch.kind = 'master';
  batch.item_count = 0;
  batch.product_codes = ['quantity'];
  assert.match(app.viewList(), /products\/quantity/);
  assert.doesNotMatch(app.viewList(), /data-item=/);
});

test('削除・欠番・重複があっても、別の在庫で補充しない', () => {
  const {app, db} = inventoryApp();
  db.items[2].deleted_at = '2026-01-01';
  db.imports[0].item_ids.push('new-01', 'unknown');
  assert.deepEqual(Array.from(app.shownItemIds()), ['new-01']);
  assert.match(app.viewList(), /表示できる個体は 1点/);
});

test('直リンクを再現でき、該当しない履歴や閲覧権限のない場合は内容を表示しない', () => {
  const {app, ui, me} = inventoryApp();
  assert.equal(app.parsePath().batchId, 42);
  assert.match(app.pathFor('list', 42), /view=individual&batch=42$/);
  app.location.search = '?batch=oops';
  ui.fBatch = app.parsePath().batchId;
  assert.match(app.viewList(), /履歴が見つかりません/);
  ui.fBatch = 42;
  me.role = 'viewer';
  assert.match(app.viewList(), /管理者権限が必要/);
  assert.deepEqual(Array.from(app.shownItemIds()), []);
  assert.doesNotMatch(app.viewList(), /data-item=|new-01/);
});
