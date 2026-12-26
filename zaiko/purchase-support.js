'use strict';
function safeInventoryCsv(rows){
  return window.EightCsv.build(rows.map(row=>row.map(v=>
    typeof v==='string' && /^\s*[=+@-]/.test(v) ? "'"+v : v)));
}

// k-NN regression on non-overlapping 30-day periods. Only completed
// historical transitions for this exact configuration enter training.
function demandForecast(group,today){
  const counts=Array(13).fill(0);
  for(const r of group){
    if(!r.sold||!r.date||r.conflict||r.price==null)continue;
    const bucket=Math.floor(purchaseDays(today,r.date)/30);
    if(bucket>=0&&bucket<counts.length)counts[bucket]++;
  }
  const last=counts.findLastIndex(n=>n>0);
  const pairs=[];
  for(let j=1;j<last;j++){
    const distance=Math.hypot(counts[j]-counts[0],counts[j+1]-counts[1]);
    pairs.push({distance,y:counts[j-1]});
  }
  const near=pairs.sort((a,b)=>a.distance-b.distance).slice(0,3);
  const sum=f=>near.reduce((n,x)=>n+f(x),0);
  const forecast=near.length===3?sum(x=>x.y/(1+x.distance))/sum(x=>1/(1+x.distance)):null;
  return {forecast,prior:counts[1],samples:pairs.length};
}
function purchaseQuantity(demand,days,stock,incoming){
  if(!Number.isInteger(days)||days<1||days>90||!Number.isInteger(incoming)||incoming<0)return null;
  return Math.max(0,Math.floor(demand*days/30)-stock-incoming);
}
const refundHeaders=['販路','注文番号','明細番号','連番','管理番号','売却ID','返金累計'];
function refundChannel(value){
  const s=String(value).normalize('NFKC').toLowerCase().trim();
  return ['amazon','amazon.co.jp'].includes(s)?'amazon':['楽天','楽天市場','rakuten'].includes(s)?'rakuten':'';
}
function matchRefund(cols,row,orders){
  const [channel,no,line,unit,id,sale,total]=cols;
  const market=refundChannel(channel);
  if(cols.length!==7||cols.some(v=>!v)||!market||!/^\d+$/.test(total)||!Number.isSafeInteger(+total))return '書式不正';
  if(!row?.sold||row.conflict||row.i.id!==id||String(row.saleId)!==sale||refundChannel(row.i.sold_channel)!==market)return '売却情報不一致';
  const matches=orders.filter(o=>refundChannel(o.channel)===market&&String(o.order_number)===no&&String(o.line_number)===line&&String(o.unit_no)===unit);
  if(matches.length!==1)return '注文不一致・重複';
  if(!(+row.i.sold_price>+total))return '全額返品・過返金の確認が必要';
  if(+total===+(row.f.partial_refund??0))return '反映済み';
  if(+total<+(row.f.partial_refund??0))return '既存返金より少額';
  return '一致';
}
function installRefundImport(box,rows,refresh){
  const panel=box.querySelector('#pa-refunds');
  panel.querySelector('button').onclick=()=>window.EightCsv.download('8ec-refunds.csv',window.EightCsv.blob(window.EightCsv.build([refundHeaders])));
  const picker=panel.querySelector('input'),out=panel.querySelector('div');
  picker.onchange=async()=>{
    const file=picker.files[0];
    if(!file||!canAdmin())return;
    picker.disabled=true;out.textContent='注文と照合しています…';
    try{
      if(file.size>1000000)throw Error('1MB以内で取り込んでください');
      const [head,...data]=window.EightCsv.parse(window.EightCsv.decode(await file.arrayBuffer()).text).map(r=>r.map(v=>v.trim())).filter(r=>r.some(Boolean));
      if(JSON.stringify(head)!==JSON.stringify(refundHeaders)||!data.length||data.length>500)throw Error('ひな形と同じ列で1〜500行を指定してください');
      const current=new Map(rows().map(r=>[r.i.id,r]));
      const results=[];
      for(const cols of data){
        if(!box.isConnected||!canAdmin())return;
        const id=cols[4],r=current.get(id);
        let status='管理番号重複';
        if(data.filter(x=>x[4]===id).length===1){
          const result=r?.sold?await sb.rpc('inv_item_sell_undo_info',{p_item_id:id}):{};
          status=result.error?'注文取得エラー':r?.sold&&!result.data?.orders?.length?'照合できる注文なし（8ECの注文登録を確認）':matchRefund(cols,r,result.data?.orders||[]);
        }
        results.push({status,r,cols});
      }
      out.textContent='';
      for(const {status,r,cols} of results){
        const line=document.createElement('p');
        line.textContent=[cols[0],cols[1],cols[4],cols[6]+'円',status].join(' ／ ');
        if(status==='一致'){
          const b=document.createElement('button');b.textContent='返金累計を反映';
          b.onclick=async()=>{
            if(!canAdmin()||!box.isConnected)return;
            b.disabled=true;
            try{
              const {error}=await sb.rpc('inv_apply_purchase_refund',{p_item:r.i.id,p_sale:r.saleId,p_total:+cols[6],p_old:r.f.partial_refund??0,p_channel:refundChannel(cols[0]),p_order:cols[1],p_line:cols[2],p_unit:cols[3]});
              if(error)throw error;
              b.textContent='保存済み';refresh(r,+cols[6]);
            }catch{b.textContent='保存失敗。再読込して注文・権限・SQLを確認'}
          };
          line.append(b);
        }
        out.append(line);
      }
    }catch(e){out.textContent=e.message}
    finally{picker.value='';picker.disabled=false}
  };
}
