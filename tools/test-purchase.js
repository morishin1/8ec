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
  for (const file of ['restock','purchase','app'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../zaiko',file+'.js'),'utf8'),ctx);
  return ctx;
}
const a=app(),today='2026-12-25';
const c={min:3,hit:80,good:60,low:30,target:300};
const master={code:'p',kind:'individual',model:'CF',spec:'16 GB'};
const item={id:'x',product_code:'p',status:'在庫',price:1000,purchase_fee:100,purchased_on:'2026-11-01'};
const sale={id:1,ref_id:'x',action:'売却',occurred_at:'2026-12-21T15:00:00Z'};
const sold={...item,status:'売却済',sold_price:1700};
const fact={fact_key:'x:1',extra:200,available_on:'2026-12-20'};
function row(i=sold,events=[sale],facts=[fact]){
  return a.purchaseRows([i,i],[master],events,facts,today)[0];
}
test('JST月曜始まり・年越し・販売日の変換',()=>{
  assert.equal(a.purchasePeriod('2027-01-03','week').join(),'2026-12-28,2027-01-03');
  assert.equal(a.purchasePeriod(today,'last').join(),'2026-12-14,2026-12-20');
  assert.equal(row().date,'2026-12-22');
  assert.equal(row().days,2);
});
test('販売なし・納品中の在庫を保持し評価分母から除外',()=>{
  const r=row(item,[],[{fact_key:'x:0',stage:'FBA納品中',available_on:'2026-11-01'}]);
  const s=a.purchaseStats([r],c);
  assert.equal(s.stock,1);assert.equal(s.rate,0);assert.equal(s.readyRate,null);
  assert.equal(a.purchaseStats([],c).rate,null);
});
test('再取込・取消・再販で重複せず旧費用は引き継がない',()=>{
  const cancel={...sale,id:2,action:'売却取消'};
  assert.equal(row(item,[sale,cancel,sale]).sold,false);
  assert.equal(row(sold,[{...sale,id:3},cancel,sale]).profit,null);
  assert.equal(a.purchaseRows([sold,sold],[master],[sale,sale],[fact],today).length,1);
});
test('費用欠損時は合計も未確定、赤字を優先',()=>{
  assert.equal(row().profit,400);
  assert.equal(a.purchaseStats([row(),row(sold,[sale],[])],c).profit,null);
  assert.equal(a.purchaseStats([row({...sold,sold_price:100})],c).label,'不採算');
});
test('判定閾値・最小件数・販売可能日',()=>{
  const label=(r,n=3)=>a.purchaseStats(Array(n).fill(r),c).label;
  assert.equal(label(row()),'大ヒット');
  assert.equal(label(row(),2),'様子見');
  assert.equal(label({...row(),days:12}),'好調');
  assert.equal(label(row(item,[],[{fact_key:'x:0',stage:'販売可能',available_on:'2026-11-01'}])),'苦戦');
});
test('商品コードをまたぐ表記ゆれと構成差',()=>{
  const rows=a.purchaseRows([item,{...item,id:'y',product_code:'q'},{...item,id:'z',product_code:'z'}],
    [master,{...master,code:'q',spec:'１６ＧＢ'},{...master,code:'z',spec:'8GB'}],[],[],today);
  assert.equal(a.purchaseGroups(rows,false).size,2);
  assert.equal(a.purchaseGroups(rows,true).size,1);
});
test('落札手数料率・欠損・端数処理',()=>{
  assert.equal(a.purchaseBid(20000,4000,3000,10),11818);
  assert.equal(a.purchaseBid(20000,null,3000,10),null);
});

test('内訳で旧合計を置き換え、部分返金を純売上から一度だけ差し引く',()=>{
  const costs=a.purchaseCosts({extra:900,channel_fee:100,shipping:50,fba_fee:40,other_fee:10,partial_refund:150},1700);
  assert.equal(costs.extra,200);
  const r=row(sold,[sale],[{...fact,...costs}]);
  assert.equal(r.price,1550);
  assert.equal(r.profit,250);
  assert.equal(a.purchaseStats([r],c).margin,100*250/1550);
});
test('合計のみ・未確定・ゼロ円を区別し、不完全な入力と全額返金を拒否',()=>{
  assert.equal(a.purchaseCosts({extra:'200'},1700).extra,200);
  assert.equal(a.purchaseCosts({extra:''},1700).extra,null);
  assert.equal(a.purchaseCosts({extra:'0'},1700).extra,0);
  for(const data of [{shipping:0},{partial_refund:1700},{extra:-1},{fba_fee:1.2}])
    assert.throws(()=>a.purchaseCosts(data,1700));
});
test('再販売で旧返金を引き継がず、売価訂正で返金以上の売上がない場合は未確定',()=>{
  const old={...fact,partial_refund:500};
  assert.equal(row({...sold,sold_price:450},[sale],[old]).profit,null);
  const resale=row(sold,[sale,{...sale,id:2,action:'売却取消'},{...sale,id:3}],[old]);
  assert.equal(resale.price,1700);
  assert.equal(resale.profit,null);
});
