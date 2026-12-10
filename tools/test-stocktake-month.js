'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../zaiko/app.js'), 'utf8');
const november = { id: 5, started_at: '2026-11-27T02:00:00Z', status: 'open' };

function stockApp(now = '2026-12-10T03:00:00Z') {
  const document = { addEventListener() {}, getElementById() { return { style: {} }; } };
  const app = vm.createContext({ document, window: { addEventListener() {} } });
  vm.runInContext(source, app);
  app.now = Date.parse(now);
  vm.runInContext('Date.now = () => now; me.role = "member"', app);
  return { app, ...vm.runInContext('({ db, me, ui })', app) };
}

test('前月が開いたままなら、QRの記録先・締め操作・未確認数を表示する', () => {
  const { app, db } = stockApp();
  db.stocktake = november;
  db.stChecked = [{ item_id: 'abc', expected: true }];
  const html = app.viewStock();
  assert.match(html, /2026年11月分の棚卸を実施中/);
  assert.match(html, /<h1>2026年12月分の棚卸<\/h1>/);
  assert.match(html, /未開始 · 実施 0回/);
  assert.doesNotMatch(html, /棚卸進捗/);
  assert.match(html, /QR読取・一覧での確認は2026年11月分に記録/);
  assert.match(html, /11月分の棚卸を続ける/);
  assert.doesNotMatch(html, /onclick="startStocktake/);
  assert.match(app.stocktakeBar(), /11月分の棚卸を実施中/);
  let dialog;
  app.openModal = (...args) => { dialog = args; };
  app.openCloseStocktake();
  assert.match(dialog[0], /11月分/);
  assert.match(dialog[2].at(-1)[0], /未確認 1台を残して2026年11月分を締める/);
  assert.match(dialog[2].at(-1)[1], /closeStocktake\(5\)/);
});

test('前月を今月締めても、開始した月が対象月。今月の開始操作を出す', () => {
  const { app, db } = stockApp();
  db.stPast = [{ ...november, status: 'closed', closed_at: '2026-12-10T02:00:00Z' }];
  assert.match(app.viewStock(), /12月分の棚卸を開始/);
  assert.match(app.viewStock(), /前回は2026年11月分/);
  db.stocktake = { id: 6, started_at: '2026-12-10T03:01:00Z', status: 'open' };
  assert.doesNotMatch(app.viewStock(), /未開始/);
  assert.match(app.viewStock(), /12月分の結果を確認して締める/);
  db.stPast.unshift({ ...db.stocktake, status: 'closed' });
  db.stocktake = null;
  assert.match(app.viewStock(), /締め済み · 実施 1回/);
  assert.match(app.viewStock(), /12月分の棚卸を追加で開始/);
  assert.doesNotMatch(app.viewStock(), /未開始/);
});

test('日本時間の元日から新しい年・月を案内し、前の年の同月も区別する', () => {
  const { app, db } = stockApp('2026-12-31T15:00:00Z');
  assert.equal(app.stocktakeMonth('2026-12-31T14:59:59Z'), '2026年12月');
  assert.equal(app.stocktakeMonth(), '2027年1月');
  db.stPast = [{ started_at: '2026-01-02T15:00:00Z', status: 'closed' }];
  assert.match(app.viewStock(), /2027年1月分の棚卸を開始/);
});

test('閲覧のみ・月替わり前の開始ボタン・別の回の締めボタンでは更新しない', async () => {
  const { app, db, me } = stockApp();
  app.render = () => {};
  app.toast = () => {};
  await app.startStocktake('2026年11月');
  db.stocktake = november;
  await app.closeStocktake(6);
  me.role = 'viewer';
  assert.match(app.viewStock(), /onclick="openCloseStocktake\(\)" disabled/);
  await app.closeStocktake(5);
  db.stocktake = null;
  assert.match(app.viewStock(), /onclick="startStocktake\('[^']+'\)" disabled/);
  await app.startStocktake('2026年12月');
});

test('月別の一覧・進捗は選択月の開始分だけ。複数回の延べ台数と差異確定を含める', () => {
  const { app, db, ui } = stockApp();
  db.stocktake = november;
  db.stChecked = [
    {item_id: 'A', expected: true, checked_at: '2026-12-01'},
    {item_id: 'B', expected: true, missing_at: '2026-12-02'},
    {item_id: 'C', expected: true}, {item_id: 'D', expected: false, checked_at: '2026-12-02'}
  ];
  db.stPast = [
    {id: 4, started_at: '2026-11-01T03:00:00Z', actor: '11月の担当', status: 'closed'},
    {id: 3, started_at: '2024-08-30T03:00:00Z', actor: '8月の担当', status: 'closed'}
  ];
  db.stSummary = [{stocktake_id: 4, book_count: 5, checked_count: 4, missing_count: 0,
    unchecked_count: 1, extra_count: 0}];
  assert.match(app.viewStock(), /2024年8月<\/option>/);
  app.render = () => {};
  app.setStockMonth('2026年11月');
  const novemberView = app.viewStock();
  assert.match(novemberView, /実施中 · 実施 2回/);
  assert.match(novemberView, /棚卸進捗 75%/);
  assert.match(novemberView, /処理済み 6台 ／ 対象 8台/);
  assert.match(novemberView, /未確認 <b>2台/);
  assert.match(novemberView, /帳簿外現物 <b>1台/);
  assert.match(novemberView, /延べ台数/);
  assert.match(novemberView, /11月の担当/);
  assert.doesNotMatch(novemberView, /8月の担当/);
  app.setStockMonth('2024年8月');
  assert.match(app.viewStock(), /8月の担当/);
  assert.match(app.viewStock(), /台数を取得できませんでした/);
  assert.doesNotMatch(app.viewStock(), /棚卸進捗|openCloseStocktake/);
  app.setStockMonth('2026年10月');
  assert.match(app.viewStock(), /この月に開始した棚卸はありません/);
  assert.doesNotMatch(app.viewStock(), /onclick="startStocktake/);
  app.setStockMonth('2026年12月');
  assert.equal(ui.stMonth, '');
});
