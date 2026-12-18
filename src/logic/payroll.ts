import type {CashflowEvent} from '../types/models';

export type Pay = {
  id:string; workMonth:string; payDate:string; estimatedGross:number;
  confirmedGross:number|null; netPay:number|null;
  status:'estimated'|'gross_confirmed'|'net_confirmed'|'cancelled';
  revision:number; updatedAt:string; restored:boolean;
};
export type LinkedPay = Pay & {
  importedAt:string; received?:'added'|'included'; disabled?:boolean;
  replace?:string; accepted:string[]; history:string[];
};
export const amount=(p:Pay)=>p.netPay??p.confirmedGross??p.estimatedGross;
export const label=(p:Pay)=>({estimated:'額面見込み',gross_confirmed:'確定額面・手取り未確定',net_confirmed:'確定手取り',cancelled:'取消'}[p.status]);
const validMoney=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=100000000;
function check(ok:unknown):asserts ok{if(!ok)throw Error('こよみの給与JSONの形式・日付・金額を確認してください。')}
export function parsePay(text:string):Pay[]{
  const doc=JSON.parse(text);
  check(doc?.schemaVersion===1&&doc.source==='koyomi'&&Array.isArray(doc.payrolls)&&doc.payrolls.length>0&&doc.payrolls.length<=600&&Number.isFinite(Date.parse(doc.exportedAt)));
  const ids=new Set<string>();
  return doc.payrolls.map((item:Pay)=>{
    const {id,workMonth,payDate,estimatedGross,confirmedGross,netPay,status,revision,updatedAt,restored}=item;
    check(typeof workMonth==='string'&&/^(19|20|21)\d\d-(0[1-9]|1[012])$/.test(workMonth)&&id==='koyomi-job01-'+workMonth&&!ids.has(id));
    ids.add(id);
    check(typeof payDate==='string'&&/^(19|20|21)\d\d-\d\d-\d\d$/.test(payDate)&&Number.isFinite(Date.parse(payDate))&&new Date(payDate).toISOString().slice(0,10)===payDate);
    check(validMoney(estimatedGross)&&[netPay,confirmedGross].every(n=>n===null||validMoney(n)));
    check(Number.isSafeInteger(revision)&&revision>0&&typeof updatedAt==='string'&&Number.isFinite(Date.parse(updatedAt)));
    check(status===(netPay!==null?'net_confirmed':confirmedGross!==null?'gross_confirmed':estimatedGross===0&&status==='cancelled'?'cancelled':'estimated'));
    return {id,workMonth,payDate,estimatedGross,confirmedGross,netPay,status,revision,updatedAt,restored:restored===true};
  });
}
export function classify(p:Pay,old:LinkedPay|undefined,today:string){
  if(old?.received)return '入金済み・保護';
  if(old&&p.revision<old.revision)return '古い版・対象外';
  if(old&&p.revision===old.revision){
    const same=p.payDate===old.payDate&&p.estimatedGross===old.estimatedGross&&p.netPay===old.netPay&&p.confirmedGross===old.confirmedGross&&p.status===old.status;
    if(!same)return '同じ版に異なる内容・対象外';
    if(!old.disabled)return '変更なし';
  }
  if(old&&Date.parse(p.updatedAt)<Date.parse(old.updatedAt))return '古い版・対象外';
  if(p.payDate<today||old&&old.payDate<today){
    if(old&&active(old)&&p.payDate===old.payDate&&p.netPay!==null&&old.netPay===null)return '手取り追記・要確認';
    return '過去分・保護';
  }
  if(p.status==='cancelled')return old&&!old.disabled?'取消候補':'変更なし';
  if(old?.netPay!=null&&p.netPay===null||old?.confirmedGross!=null&&p.confirmedGross===null&&p.netPay===null)return '確定解除・要確認';
  if(p.restored)return '復元後・要確認';
  return old?'更新':'追加';
}
export const actionable=(state:string)=>['追加','更新','再照合・要確認','手取り追記・要確認','取消候補','復元後・要確認','確定解除・要確認'].includes(state);
export const fingerprint=(e:CashflowEvent)=>JSON.stringify([e.uid,e.date,e.amount,e.title]);
export function candidates(p:Pay,events:CashflowEvent[]){
  return events.filter(e=>e.sourceType==='income'&&e.amount>0&&e.date.slice(0,7)===p.payDate.slice(0,7));
}
export const active=(p:LinkedPay)=>!p.disabled&&p.status!=='cancelled';
export function conflict(p:LinkedPay,events:CashflowEvent[]){
  const hits=candidates(p,events);
  return hits.some(e=>!p.accepted.includes(fingerprint(e))||(e.uid===p.replace&&(e.reflectedInBalance||e.isCompleted)));
}
export function overlay(events:CashflowEvent[],rows:LinkedPay[],today:string,start:string,end:string){
  const base=events.slice();
  for(const p of rows){
    if(!active(p)||p.payDate.slice(0,7)<start||p.payDate.slice(0,7)>end)continue;
    const held=conflict(p,events);
    if(p.replace&&(!held||p.received)){
      const index=base.findIndex(e=>e.uid===p.replace);
      if(index>=0)base.splice(index,1);
    }
    if(held&&!p.received)continue;
    const late=p.payDate<today&&!p.received;
    base.push({uid:p.id,date:p.payDate,yearMonth:p.payDate.slice(0,7),title:'バイト給与（こよみ）',
      subtitle:p.workMonth+'勤務・'+label(p),category:'income',type:'income',amount:amount(p),
      isConfirmed:p.netPay!==null,isCompleted:!!p.received,reflectedInBalance:!!p.received,
      affectsBalance:!p.received&&!late&&amount(p)>0,excludedReason:p.received?'残高反映済み':late?'入金確認待ち':undefined,
      sourceType:'koyomi',sourceId:0});
  }
  return base;
}
