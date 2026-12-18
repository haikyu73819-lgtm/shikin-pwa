import {createCloud} from './cloud.js';
import {db, type ShikinDatabase} from './database';
import {protect} from './backup';
import {loadAllData} from './actions';
import {commitPay,preview} from './link';
import {amount,label,parsePay} from '../logic/payroll';
import {getTodayJST} from '../logic/dateUtils';

export const reviewEvent='koyomi-payroll-review';
export async function beforeCloud(database=db){
  await database.transaction('rw',database.tables,async tx=>{
    if(!await database.recovery.get('beforeCloud'))await protect(tx,'beforeCloud');
  });
}
export async function incoming(rows:unknown[],database:ShikinDatabase=db,today=getTodayJST()){
  const data=await loadAllData(database);
  const items=rows.length?parsePay(JSON.stringify({
    schemaVersion:1,source:'koyomi',exportedAt:new Date().toISOString(),payrolls:rows
  })):[];
  const entries=items.map(p=>preview(data,p,today)).filter(({p,state,old})=>
    state!=='変更なし'&&!old?.disabled&&
    !(old?.received&&p.revision===old.revision&&p.payDate===old.payDate&&p.status===old.status&&
      p.estimatedGross===old.estimatedGross&&p.confirmedGross===old.confirmedGross&&p.netPay===old.netPay));
  const safe=({p,old,hits,state}:typeof entries[number])=>
    ['追加','更新'].includes(state)&&!hits.length&&!old?.replace&&!p.restored&&
    p.status!=='cancelled'&&(!old||old.status!=='cancelled')&&
    (!old||old.payDate===p.payDate);
  const selected=entries.filter(safe).map(({p,stamp})=>({p,stamp,mode:'separate'}));
  const pending=entries.filter(e=>!safe(e)).map(e=>e.p);
  const lines=entries.map(e=>e.p.workMonth+' '+e.state+' '+e.p.payDate+' '+
    (e.old?amount(e.old)+'円 → ':'')+label(e.p)+' '+amount(e.p)+'円'+(safe(e)?'':'（保留）'));
  return {lines,stamp:JSON.stringify(entries),pending,
    summary:'反映 '+selected.length+'件 ・ 保留 '+pending.length+'件',
    apply:async(valid:()=>boolean)=>{
      if(selected.length)await commitPay(selected,database,today,valid);
    }};
}
export const cloud=createCloud({
  role:'receiver',backup:()=>beforeCloud(),plan:rows=>incoming(rows),
  review:rows=>window.dispatchEvent(new CustomEvent(reviewEvent,{detail:rows}))
});
