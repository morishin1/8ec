'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {test} = require('node:test');

function setup() {
  const ctx = vm.createContext({window:{addEventListener(){}},document:{addEventListener(){},getElementById(){return {style:{}};}}});
  for(const file of ['stock-finder','app']) vm.runInContext(fs.readFileSync(__dirname+'/../zaiko/'+file+'.js','utf8'),ctx);
  const {db,me}=vm.runInContext('({db,me})',ctx);
  me.role='member';
  db.items=['a','b','c','extra'].map(id=>({id,model:'ThinkPad',name:'<PC>',serial:'S'+id,location_id:id==='b'?'2':'1',product_code:'A1'}));
  db.locs=[{id:'1',name:'東京'},{id:'2',name:'大阪'}];
  db.stocktake={id:5,status:'open',started_at:'2026-12-10'};
  db.stChecked=[{item_id:'a'},{item_id:'b',checked_at:'now'},{item_id:'c',missing_at:'now'},{item_id:'extra',expected:false,checked_at:'now'}];
  ctx.stockFinder();
  return {ctx,db,me,f:vm.runInContext('finderState',ctx)};
}
test('対象だけを型番で集約。差異と帳簿外を含めず、絞り込み時も個体を区別',()=>{
  const {ctx,f,db}=setup();
  const html=ctx.stockFinder();
  assert.match(html,/全3台/);assert.match(html,/33.3%/);assert.match(html,/差異 1台/);
  assert.doesNotMatch(html,/extra|<PC>|data-id="c"/);
  f.q='ＴｈＩｎＫ';f.place='東京';f.status='未確認';
  assert.match(ctx.stockFinder(),/data-id="a"/);
  assert.doesNotMatch(ctx.stockFinder(),/data-id="b"/);
  f.q='Sb'; f.place=''; f.status='';
  assert.match(ctx.stockFinder(),/data-id="b"/);
  assert.doesNotMatch(ctx.stockFinder(),/data-id="a"/);
  db.stocktake.id=6;assert.match(ctx.stockFinder(),/data-id="a"/);
  db.stCheckError=true; assert.equal(ctx.stockFinder(),'');
});
test('重複操作、権限不足、別の棚卸、差異、帳簿外を拒否。失敗時は確認済みにしない',async()=>{
  const {ctx,db,me}=setup();
  const calls=[];ctx.checkItem=async id=>{calls.push(id);throw Error('offline')};
  ctx.toast=()=>{};ctx.openUncheck=id=>calls.push('undo '+id);
  const click=(id,run='5')=>ctx.finderSave({dataset:{id,run}});
  await click('a','4');await click('c');await click('extra');
  me.role='viewer';await click('a');assert.deepEqual(calls,[]);
  me.role='member';await Promise.all([click('a'),click('a')]);await click('b');
  assert.deepEqual(calls,['a','undo b']);assert.equal(db.stChecked[0].checked_at,undefined);
});
