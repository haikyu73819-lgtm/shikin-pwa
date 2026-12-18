import type { Transaction } from 'dexie';
import type { ShikinDatabase } from './database';

export const tables = ['settings','cards','cardBills','installments','fixedCosts','fixedCostOverrides','incomes','incomeOverrides','payrolls'];
export type Snapshot = {id: string; created: string; rows: Record<string, any[]>};
export async function snapshot(tx: Transaction,id: string): Promise<Snapshot>{
  const rows: Snapshot['rows'] = {};
  for(const name of tables) rows[name] = await tx.table(name).toArray();
  return {id,created:new Date().toISOString(),rows};
}
export async function protect(tx: Transaction,id: string){
  await tx.table('recovery').put(await snapshot(tx,id));
}
export function current(db: ShikinDatabase){
  return db.transaction('r',db.tables,tx=>snapshot(tx,'manual'));
}
async function digest(body:string){
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function encodeBackup(data:Snapshot){
  const body=JSON.stringify(data);
  return JSON.stringify({format:'shikin-backup-v1',body,sha256:await digest(body)});
}
function verify(data:Snapshot){
  if(!data?.rows||!Number.isFinite(Date.parse(data.created))) throw Error('退避データが不正です');
  for(const name of tables){
    const all=data.rows[name];
    if(!Array.isArray(all)||new Set(all.map(x=>x.id)).size!==all.length ||
      all.some(x=>name==='settings'?x.id!=='main':name==='payrolls'?!/^koyomi-job01-\d{4}-\d\d$/.test(x.id):!Number.isSafeInteger(x.id)))
      throw Error('テーブルの検証に失敗しました');
  }
  const settings=data.rows.settings[0];
  if(!settings||!(settings.currentBalance===null||Number.isSafeInteger(settings.currentBalance))||typeof settings.bankName!=='string')throw Error('口座設定が不正です');
}
export async function decodeBackup(text:string):Promise<Snapshot>{
  const file=JSON.parse(text);
  if(file.format!=='shikin-backup-v1'||typeof file.body!=='string'||await digest(file.body)!==file.sha256)
    throw Error('資金予定ノートのバックアップではないか、ファイルが破損しています');
  const data=JSON.parse(file.body);
  verify(data);return data;
}
export async function restoreBackup(db:ShikinDatabase,data:Snapshot){
  verify(data);
  return db.transaction('rw',db.tables,async tx=>{
    await protect(tx,'beforeRestore');
    for(const name of tables){
      await tx.table(name).clear();
      await tx.table(name).bulkAdd(data.rows[name]);
    }
  });
}
