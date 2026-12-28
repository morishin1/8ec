const test = require('node:test');
const assert = require('node:assert');
const { cut } = require('../zaiko/reprice.js');
test('100円未満は切り捨て、最低価格より下げず、値上げもしない', () => {
  assert.strictEqual(cut(12800, 5, 5000), 12100);
  assert.strictEqual(cut(10000, 10, 9450), 9500);
  assert.strictEqual(cut(8000, 10, 9000), 8000);
  assert.strictEqual(cut(null, 5, 100), null);
});
