import {it,expect,beforeEach,afterEach} from 'vitest';
import Dexie from 'dexie';
import {DEFAULT_SETTINGS,ShikinDatabase} from '../db/database';
import {applyDueEventsToBalance,loadAllData,updateBankBalance} from '../db/actions';
import {commitPay,preview,settle} from '../db/link';
import {current,restoreBackup} from '../db/backup';
import {calculateProjection,simulateCardPurchase} from '../logic/cashflow';
import {parsePay,classify,type Pay} from '../logic/payroll';

const db=new ShikinDatabase('test-phase-four');
const day='2027-01-01',due='2027-01-08';
const p:Pay={id:'koyomi-job01-2026-12',workMonth:'2026-12',payDate:due,estimatedGross:65000,confirmedGross:null,netPay:null,revision:1,status:'estimated',updatedAt:day+'T00:00:00Z',restored:false};
const net:Pay={...p,revision:2,status:'net_confirmed',netPay:61000};
const settings={...DEFAULT_SETTINGS,currentBalance:10000,balanceUpdatedAt:day+'T00:00:00Z'};
const original=async()=>{const {rows}=await current(db);delete rows.payrolls;return rows};
const data=()=>loadAllData(db);
const projection=async(today=day)=>calculateProjection(await data(),today);
const get=()=>db.payrolls.get(p.id).then(x=>x!);
async function apply(item=p,mode='separate',today=day){
 const entry=preview(await data(),item,today);
 await commitPay([{p:item,mode,stamp:entry.stamp}],db,today);
}
beforeEach(async()=>{await db.open();await db.settings.put(settings)});
afterEach(async()=>{await db.delete()});
it('v1 → v2 retains every original store and creates a recovery point',async()=>{
 const name='migrate-phase-four';
 const v1=new Dexie(name);
 v1.version(1).stores({settings:'id',cards:'++id, name, kind',cardBills:'++id, cardId, yearMonth, [cardId+yearMonth], paymentDate',installments:'++id, productName, startYearMonth',fixedCosts:'++id, name, paymentMethod, frequency',fixedCostOverrides:'++id, fixedCostId, yearMonth, [fixedCostId+yearMonth]',incomes:'++id, sourceName, frequency',incomeOverrides:'++id, incomeId, yearMonth, [incomeId+yearMonth]'});
 await v1.open();
 for(const t of v1.tables)await t.put(t.name==='settings'?settings:{id:1,memo:t.name});
 const before=await Promise.all(v1.tables.map(async t=>[t.name,await t.toArray()] as const));v1.close();
 const v2=new ShikinDatabase(name);await v2.open();
 const snapshot=await v2.recovery.get('beforePhase4');
 for(const [name,rows] of before){
  expect(await v2.table(name).toArray()).toEqual(rows);
  expect(snapshot?.rows[name]).toEqual(rows);
 }
 await v2.delete();
});
it('year crossing, changes, gross and net priority, stale and duplicate protection',async()=>{
 const before=await original();
 await apply();expect((await projection()).monthEndBalance).toBe(75000);
 expect((await projection()).spendable.nextPaydayConfirmed).toBe(false);
 await expect(apply()).rejects.toThrow();
 await apply({...p,confirmedGross:68000,status:'gross_confirmed',revision:2});
 expect((await projection()).monthEndBalance).toBe(78000);
 await apply({...net,revision:3});
 expect((await projection()).monthEndBalance).toBe(71000);
 expect((await projection()).spendable.nextPaydayConfirmed).toBe(true);
 await expect(apply()).rejects.toThrow();
 expect(await original()).toEqual(before);
 expect(await db.payrolls.count()).toBe(1);
 expect(classify({...p,revision:4},await get(),day)).toContain('要確認');
});
it('actual balance never auto-credits estimates or net, and concurrent receipt cannot double pay',async()=>{
 await apply();await applyDueEventsToBalance(due,db);
 expect((await projection('2027-01-09')).monthEndBalance).toBe(10000);
 await apply(net,'separate','2027-01-09');await applyDueEventsToBalance('2027-01-09',db);
 expect((await data()).settings).toEqual(settings);
 const row=await get();
 const results=await Promise.allSettled([settle(row,'added',db,'2027-01-09'),settle(row,'added',db,'2027-01-09')]);
 expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
 expect((await data()).settings.currentBalance).toBe(71000);
 expect((await projection('2027-01-09')).monthEndBalance).toBe(71000);
 await expect(apply({...net,revision:3})).rejects.toThrow();
});
it('manual income replacement keeps the original record but blocks its posting',async()=>{
 await db.incomes.add({id:1,sourceName:'給与',amount:50000,frequency:'once',payDay:8,startDate:due,isConfirmed:true});
 const before=await original();
 await apply(p,'income-1-2027-01');
 expect((await projection()).monthEndBalance).toBe(75000);
 await applyDueEventsToBalance(due,db);
 expect(await original()).toEqual(before);
 await settle(await get(),'disable',db,day);
 expect((await projection()).monthEndBalance).toBe(60000);
});
it('manual marks suppress net credit, explicit cancellation and independent income',async()=>{
 await db.incomes.add({sourceName:'別収入',amount:3000,payDay:8,startDate:due,frequency:'once',isConfirmed:true});
 await apply();expect((await projection()).monthEndBalance).toBe(78000);
 await apply({...p,status:'cancelled',estimatedGross:0,revision:2},'cancel');
 expect((await projection()).monthEndBalance).toBe(13000);
 await apply({...net,revision:3});
 await updateBankBalance(74000,undefined,db,{today:due});
 await expect(settle(await get(),'added',db,due)).rejects.toThrow();
 expect((await projection(due)).monthEndBalance).toBe(74000);
});
it('late manual income holds the link. Stale previews must be reviewed',async()=>{
 const entry=preview(await data(),p,day);await apply();
 await db.incomes.add({sourceName:'手入力',amount:1000,payDay:8,startDate:due,frequency:'once',isConfirmed:true});
 expect((await projection()).monthEndBalance).toBe(11000);
 await expect(commitPay([{p,mode:'separate',stamp:entry.stamp}],db,day)).rejects.toThrow();
  expect(preview(await data(),p,day).state).toBe('再照合・要確認');
  await apply(p,'income-1-2027-01');
  expect((await projection()).monthEndBalance).toBe(75000);
  expect(preview(await data(),p,day).state).toBe('変更なし');
});
it('simulation and shortfall use the same forecast. Undo restores a snapshot atomically',async()=>{
 await db.cards.put({id:1,name:'test',kind:'credit',paymentDay:15,closingDay:31,paymentMonthOffset:1,createdAt:day});
 const snap=await current(db);
 const simulate=async()=>simulateCardPurchase(await data(),{cardId:1,amount:40000,firstPaymentDate:'2027-01-15',purchaseDate:day,installmentCount:1},day);
 expect((await simulate()).hasShortfall).toBe(true);
 await apply();
 expect((await simulate()).hasShortfall).toBe(false);
 await restoreBackup(db,snap);
 expect((await current(db)).rows).toEqual(snap.rows);
 expect((await db.recovery.get('beforeRestore'))?.rows.payrolls).toHaveLength(1);
 const invalid=structuredClone(snap);invalid.rows.cards.push({...invalid.rows.cards[0],id:undefined});
 await expect(restoreBackup(db,invalid)).rejects.toThrow();
 expect((await current(db)).rows).toEqual(snap.rows);
});
it('rejects malformed dates, duplicate rows and invalid money. Zero take-home remains zero',async()=>{
 const parse=(rows:Pay[])=>parsePay(JSON.stringify({source:'koyomi',schemaVersion:1,exportedAt:p.updatedAt,payrolls:rows}));
 expect(()=>parse([p,p])).toThrow();
 expect(()=>parse([{...p,payDate:'2027-02-29'}])).toThrow();
 expect(()=>parse([{...net,netPay:-1}])).toThrow();
 await apply(parse([{...net,netPay:0}])[0]);
 expect((await projection()).monthEndBalance).toBe(10000);
});
import {incoming,beforeCloud} from '../db/receive';
it('cloud preview is inert, independent backup survives repeats and net updates',async()=>{
 const baseline=await current(db);
 const batch=await incoming([p],db,day);
 expect((await current(db)).rows).toEqual(baseline.rows);
 await beforeCloud(db);await batch.apply(()=>true);
 await beforeCloud(db);
 expect((await db.recovery.get('beforeCloud'))?.rows).toEqual(baseline.rows);
 expect((await incoming([p],db,day)).lines).toHaveLength(0);
 await (await incoming([net],db,day)).apply(()=>true);
 expect((await projection()).monthEndBalance).toBe(71000);
 expect((await data()).settings.currentBalance).toBe(10000);
 expect(await db.payrolls.count()).toBe(1);
});
it('cloud guards cancellations, restored, stale, date changes, paid and conflicting records',async()=>{
 await apply();
 for(const row of [{...net,restored:true},{...net,payDate:'2027-01-09'}, {...p,revision:2,status:'cancelled',estimatedGross:0},{...net,revision:1}]){
   const batch=await incoming([row],db,day);
   expect(batch.pending).toHaveLength(1);await batch.apply(()=>true);
 }
 await (await incoming([],db,day)).apply(()=>true);
 expect((await get()).revision).toBe(1);
 await apply(net);await settle(await get(),'added',db,due);
 const batch=await incoming([{...net,revision:3,netPay:90000}],db,due);
 expect(batch.pending).toHaveLength(1);await batch.apply(()=>true);
 expect((await data()).settings.currentBalance).toBe(71000);
});
it('cloud cannot reactivate disabled entries, write after disconnect or use stale previews',async()=>{
 const batch=await incoming([p],db,day);
 await expect(batch.apply(()=>false)).rejects.toThrow();
 expect(await db.payrolls.count()).toBe(0);
 await db.incomes.add({sourceName:'給与',amount:1000,payDay:8,startDate:due,frequency:'once',isConfirmed:true});
 await expect(batch.apply(()=>true)).rejects.toThrow();
 expect((await incoming([p],db,day)).pending).toHaveLength(1);
 await apply();await settle(await get(),'disable',db,day);
 await (await incoming([net],db,day)).apply(()=>true);
 expect((await get()).disabled).toBe(true);
});
it('a held month does not block a valid month and invalid input cannot overwrite data',async()=>{
 const next={...p,workMonth:'2027-01',id:'koyomi-job01-2027-01',payDate:'2027-02-10'};
 const batch=await incoming([{...p,restored:true},next],db,day);
 await batch.apply(()=>true);
 expect((await db.payrolls.toArray()).map(row=>row.id)).toEqual([next.id]);
 await expect(incoming([p,p],db,day)).rejects.toThrow();
 expect(await db.payrolls.count()).toBe(1);
});
