import { db, type ShikinDatabase } from './database';
import {loadAllData} from './actions';
import {protect} from './backup';
import {generateCashflowEvents} from '../logic/cashflow';
import {addMonths,getTodayJST,getNowISOJST,isoToDateJST} from '../logic/dateUtils';
import {active,amount,actionable,candidates,classify,conflict,fingerprint,type Pay,type LinkedPay} from '../logic/payroll';
import type {AllFinancialData} from '../types/models';

export const manual=(data:AllFinancialData,p:Pay)=>candidates(p,generateCashflowEvents(data,addMonths(p.payDate.slice(0,7),-1),3));
export function preview(data:AllFinancialData,p:Pay,today=getTodayJST()){
  const old=data.payrolls?.find(x=>x.id===p.id);
  const hits=manual(data,p);
  const initial=classify(p,old,today);
  const state=initial==='変更なし' && old && active(old) && p.payDate>=today && conflict(old,hits)
    ? '再照合・要確認' : initial;
  const stamp=JSON.stringify([today,old,hits.map(h=>[fingerprint(h),h.isCompleted,h.reflectedInBalance])]);
  return {p,old,hits,state,stamp};
}
export type Choice={p:Pay;stamp:string;mode:string};
export async function commitPay(items:Choice[],database=db,today=getTodayJST(),valid=()=>true){
  if(!items.length)throw Error('取り込む給与を選択してください');
  await database.transaction('rw',database.tables,async tx=>{
    const data=await loadAllData(database);
    await protect(tx,'beforeImport');
    for(const {p,stamp,mode} of items){
      const check=preview(data,p,today);
      if(stamp!==check.stamp||!actionable(check.state)||!mode)throw Error('内容が変わりました。もう一度ファイルを選択してください。');
      const {hits,old}=check;
      const replace=mode.startsWith('income-')?mode:undefined;
      if(replace){
        const h=hits.find(x=>x.uid===replace);
        if(!h||h.isCompleted||h.reflectedInBalance||(h.date<=today&&old?.replace!==replace)||data.settings.postings?.[replace]||
          data.payrolls?.some(x=>x.id!==p.id&&active(x)&&x.replace===replace))throw Error('この入金は置き換えできません');
      }else if(mode!=='separate'&&mode!=='cancel')throw Error('反映方法を確認してください');
      if(old?.replace&&replace!==old.replace&&(old.payDate<=today||manual(data,old).some(x=>x.uid===old.replace&&x.date<=today)))throw Error('支給日以降の置き換えは保護されています');
      const importedAt=getNowISOJST();
      const row:LinkedPay={...p,importedAt,accepted:hits.map(fingerprint),replace,
        history:[...(old?.history||[]),importedAt.slice(0,10)+' '+check.state+' '+amount(p).toLocaleString('ja-JP')+'円'].slice(-30)};
      if(!valid())throw Error('changed');
      await database.payrolls.put(row);
      data.payrolls=[...(data.payrolls||[]).filter(x=>x.id!==row.id),row];
    }
  });
}
export async function settle(p:LinkedPay,mode:'added'|'included'|'disable',database:ShikinDatabase=db,today=getTodayJST()){
  await database.transaction('rw',database.tables,async tx=>{
    const data=await loadAllData(database);
    const old=data.payrolls?.find(x=>x.id===p.id);
    if(!old||!active(old)||old.received||JSON.stringify(p)!==JSON.stringify(old))throw Error('処理済みか内容が変わりました');
    const settings=data.settings;
    await protect(tx,'beforeConfirm');
    if(mode==='disable'){
      if(old.replace&&(old.payDate<=today||manual(data,old).some(x=>x.uid===old.replace&&x.date<=today)))throw Error('元の手入力の再加算を防ぐため解除できません');
      await database.payrolls.update(p.id,{disabled:true,history:[...p.history,today+' 連携解除']});
      return;
    }
    if(p.payDate>today||settings.currentBalance===null)throw Error('支給日と現在残高を確認してください');
    if(mode==='added'){
      if(p.netPay===null||conflict(p,manual(data,p)))throw Error('手取りと重複候補を確認してください');
      const balance=settings.currentBalance+p.netPay;
      if(!Number.isSafeInteger(balance))throw Error('金額を確認してください');
      const history=[...(settings.history||[]),{date:today,title:'こよみ '+p.workMonth+' 入金確認',delta:p.netPay,balance}].slice(-100);
      await database.settings.update('main',{currentBalance:balance,history,balanceUpdatedAt:getNowISOJST(),balanceThrough:settings.balanceThrough||isoToDateJST(settings.balanceUpdatedAt)||today});
    }
    await database.payrolls.update(p.id,{received:mode,history:[...p.history,today+(mode==='added'?' 手取りを加算':' 残高に含む')]});
  });
}
