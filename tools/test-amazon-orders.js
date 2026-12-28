const test = require('node:test');
const assert = require('node:assert');
const A = require('../zaiko/amazon-orders.js');
global.window = {}; require('../assets/csv.js');
const csv = global.window.EightCsv;

test('注文確定メールの本文', () => {
  const r = A.parse('*注文番号：* 249-0000000-0000001 *注文日：* 2026/12/23 *商品：* 例 *SKU：* 261124074-106-3 *数量：* 1 *価格：* ￥ 5,980 *税金：* ￥ 544', csv);
  assert.deepStrictEqual(r.lines, [{ order_number: '249-0000000-0000001', sku: '261124074-106-3', qty: 1, price: 5980, ordered_at: '2026-12-23T00:00:00+09:00', cancelled: false }]);
});
test('注文レポート：出荷済みは除き、購入者の情報は持たない', () => {
  const tsv = 'order-id\torder-item-id\tpurchase-date\tbuyer-email\tsku\tquantity-purchased\titem-price\titem-status\n'
    + 'A-1\t1\t2026-12-27T10:00:00+00:00\tx@example.com\tP-00437\t2\t4000\tUnshipped\n'
    + 'A-2\t2\t2026-12-27T10:00:00+00:00\ty@example.com\tP-00001\t1\t100\tShipped\n';
  const r = A.parse(tsv, csv);
  assert.strictEqual(r.shipped, 1);
  assert.deepStrictEqual(r.lines, [{ order_number: 'A-1', sku: 'P-00437', qty: 2, price: 2000, ordered_at: '2026-12-27T10:00:00+00:00', cancelled: false }]);
});
