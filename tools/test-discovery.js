'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {test}=require('node:test');
test('発見履歴は個体別・版の新しい順、閲覧者には表示しない',()=>{
 const ctx=vm.createContext({canEdit:()=>false});
 const src=fs.readFileSync(__dirname+'/../zaiko/discoveries.js','utf8');
 vm.runInContext(src,ctx);
 assert.equal(ctx.discoveryHistoryButton(1),'');
 ctx.canEdit=()=>true;
 assert.match(ctx.discoveryHistoryButton(1),/discoveryList\(1\)/);
 const groups=ctx.discoveryGroups([{id:'x',revision:1},{id:'y',revision:1},{id:'x',revision:2}]);
 assert.equal(groups.length,2);
 assert.equal(groups[0][0].revision,2);
 assert.equal(groups[0][1].revision,1);
 assert.doesNotMatch(src,/from\(['"]inventory_items|inv_item_op/);
});
