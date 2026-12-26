'use strict';
function stockReportActions(){
  if(!canAdmin())return '';
  const csv=db.stPast.some(s=>s.status==='closed')
    ? '<button class="btn sm ghost" onclick="exportLatestStocktakeCsv()">直近の完了済み棚卸CSV（全月対象）</button>':'';
  return `<div class="stock-month-actions"><button class="btn sm" onclick="openMonthReport()">月末在庫・月別CSV</button>${csv}</div>`;
}
function openMonthReport(){
  if(!canAdmin())return;
  openModal('月末在庫','<div id="inventory-month-report"></div>',[['閉じる','closeModal()','btn']]);
  renderMonthReport();
  if(!monthEndUi.busy)loadMonthEnds();
}
function renderMonthReport(){
  const target=$('inventory-month-report');
  if(target && canAdmin())target.innerHTML=viewMonthEnd();
}
// The stock renderer is looked up at each render. Keep other screens unchanged.
const originalStockView=viewStock;
viewStock=function(){return stockReportActions()+originalStockView()};
