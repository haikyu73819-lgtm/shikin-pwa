import {useConfirmation} from './confirmChange';
import {cloud,reviewEvent} from '../db/receive';
import { createElement, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { current, decodeBackup, encodeBackup, restoreBackup, type Snapshot } from '../db/backup';
import { manual, preview, commitPay, settle } from '../db/link';
import { active, amount, actionable, conflict, label, parsePay, type LinkedPay } from '../logic/payroll';
import { formatCurrency as yen, getTodayJST } from '../logic/dateUtils';
import type { AllFinancialData } from '../types/models';

const names:Record<string,string>={beforeCloud:'自動連携前',beforePhase4:'Phase 4 移行前',beforeImport:'前回の取り込み直前',beforeConfirm:'入金確認・解除直前',beforeRestore:'前回の復元直前'};
const status=(data:AllFinancialData,p:LinkedPay)=>p.disabled?'解除済み':p.received?'残高反映済み':!active(p)?'取消済み':conflict(p,manual(data,p))?'手入力と競合・予測保留':p.payDate<=getTodayJST()?'入金確認待ち':'予測中';
export function LinkedSummary({data,month}:{data:AllFinancialData;month?:string}){
  const rows=(data.payrolls||[]).filter(p=>active(p)&&(month?p.payDate.startsWith(month):!p.received)).sort((a,b)=>a.payDate.localeCompare(b.payDate));
  if(!rows.length)return null;
  return <section className="card linked">
    <h2 className="section-title">こよみ連携給与</h2>
    {rows.slice(0,month?rows.length:3).map(p=><div className="row" key={p.id}>
      <span>{p.payDate}<small>{label(p)} ・ {status(data,p)}</small></span>
      <b className="text-income">{yen(amount(p))}</b>
    </div>)}
    <small>取り込み・入金確認は「設定 → こよみ連携」から</small>
  </section>;
}

async function exportBackup(snap:Snapshot){
  const file=new Blob([await encodeBackup(snap)],{type:'application/json'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(file);
  link.download='shikin-'+snap.id+'-'+snap.created.replace(/[:.]/g,'-')+'.json';
  document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

type Line=ReturnType<typeof preview>&{mode:string};
export function PayrollPanel({data}:{data:AllFinancialData}){
  const {confirmLink}=useConfirmation();
  const [lines,setLines]=useState<Line[]>([]);
  const [restore,setRestore]=useState<Snapshot>();
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const copies=useLiveQuery(()=>db.recovery.toArray(),[])||[];
  const today=getTodayJST();
  const rows=(data.payrolls||[]).slice().sort((a,b)=>b.payDate.localeCompare(a.payDate));
  async function run(fn:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setMessage('');
    try{await fn()}catch(e){setMessage(e instanceof Error?e.message:'処理に失敗しました')}finally{setBusy(false)}
  }
  useEffect(()=>{
    function review(e:Event){
      const rows=(e as CustomEvent<ReturnType<typeof parsePay>>).detail;
      setRestore(undefined);
      setLines(rows.map(p=>({...preview(data,p),mode:''})));
    }
    window.addEventListener(reviewEvent,review);
    return ()=>window.removeEventListener(reviewEvent,review);
  },[data]);
  async function choose(file:File,backup=false){
    setLines([]);setRestore(undefined);
    if(file.size>(backup?50000000:2000000))throw Error('ファイルが大きすぎます');
    const text=await file.text();
    if(backup){setRestore(await decodeBackup(text));return}
    setLines(parsePay(text).map(p=>{
      const entry=preview(data,p,today);
      const simple=!entry.hits.length&&!entry.old?.replace&&['追加','更新'].includes(entry.state);
      return {...entry,mode:simple?'separate':''};
    }));
  }
  function picker(backup:boolean){
    return <label className="btn btn-secondary fileLink">
      {backup?'バックアップを読み込む':'給与JSONを選択'}
      <input type="file" accept=".json,application/json" disabled={busy} onChange={e=>{
        const file=e.target.files?.[0];e.target.value='';if(file)void run(()=>choose(file,backup));
      }}/>
    </label>
  }
  const selected=lines.filter(l=>l.mode);
  return <div className="linked">
    <section className="card">
      <h2 className="section-title">こよみ連携</h2>
      {createElement('pay-cloud')}
      <p>こよみの「給与」から書き出したファイルを選びます。手取りが未登録の月は額面で試算します。</p>
      {picker(false)}
      {lines.map(({p,old,hits,state,mode},index)=><div key={p.id} className="linkItem">
        <b>{p.workMonth} 勤務分　{state}</b>
        {old&&<small>現在　{old.payDate}　{yen(amount(old))} ・ {label(old)}</small>}
        <p>{p.payDate}　{label(p)}　<b>{yen(amount(p))}</b></p>
        {actionable(state)&&<>
          {hits.length>0&&<small>同じ支給月に手入力があります。重複の場合は元の入金を選択してください。置き換えた分は予測と自動入金の対象から外れます。</small>}
          {hits.map(h=><small key={h.uid}>{h.date}　{h.title}　{yen(h.amount)}{h.isCompleted?'（入金済み）':''}</small>)}
          {old?.replace&&<small>既存の置き換えを解除すると元の手入力が再び有効になります。</small>}
          <select aria-label={p.workMonth+'の取り込み方法'} value={mode} onChange={e=>setLines(lines.map((v,i)=>i===index?{...v,mode:e.target.value}:v))}>
            <option value="">{hits.length?'手入力を維持・取り込まない':'今回は変更しない'}</option>
            {p.status==='cancelled'?<option value="cancel">この予測を取り消す</option>:<>
              {hits.filter(h=>!h.isCompleted&&!h.reflectedInBalance&&(h.date>today||old?.replace===h.uid)&&!data.settings.postings?.[h.uid]).map(h=><option key={h.uid} value={h.uid}>{h.title} {h.date} を置き換える</option>)}
              <option value="separate">{hits.length?'別の収入として両方計上':'こよみの額を採用'}</option>
            </>}
          </select>
        </>}
      </div>)}
      {lines.length>0&&<>
        <p>選択した給与だけを予測に反映します。現在残高は変わりません。</p>
        <button className="btn btn-primary" disabled={busy||!selected.length} onClick={()=>run(async()=>{
          if(!await confirmLink(selected.length+'件の連携内容を反映しますか？'))return;
          await commitPay(selected);cloud.schedule();setMessage(selected.length+'件を反映しました');setLines([]);
        })}>{selected.length}件を反映</button>
        <button className="btn btn-secondary" onClick={()=>setLines([])}>閉じる</button>
      </>}
      {rows.map(p=><details className="linkItem" key={p.id}>
        <summary>{p.workMonth} 勤務分　{yen(amount(p))}<small>{p.payDate} ・ {status(data,p)}</small></summary>
        <p>{label(p)}　{yen(amount(p))}</p>
        {p.history.map((h,i)=><small key={i}>{h}</small>)}
        {active(p)&&!p.received&&<>
          {p.payDate<=today&&<>
            <p>銀行で入金を確認してください。既に残高を更新した場合は加算しません。</p>
            <button className="btn btn-secondary" disabled={busy} onClick={()=>run(async()=>{
              if(await confirmLink('現在残高を変えずに入金確認済みにしますか？')){await settle(p,'included');setMessage('入金確認済みにしました')}
            })}>既に残高に含まれている</button>
            {p.netPay!==null&&<button className="btn btn-primary" disabled={busy||conflict(p,manual(data,p))} onClick={()=>run(async()=>{
              if(await confirmLink('実際の入金を確認し、まだ残高に含まれていない手取り '+yen(amount(p))+' を現在残高に加算しますか？')){await settle(p,'added');setMessage('手取りを1回加算しました')}
            })}>手取りを現在残高に加算</button>}
          </>}
          <button className="btn btn-secondary" disabled={busy} onClick={()=>run(async()=>{
            if(await confirmLink('この月を予測から外しますか？置き換えた手入力は再び有効になります。')){await settle(p,'disable');setMessage('連携を解除しました')}
          })}>この月の連携を解除</button>
        </>}
      </details>)}
    </section>
    <section className="card">
      <h2 className="section-title">家計データのバックアップ</h2>
      <p>口座・履歴・支払い・給与・設定を保存します。個別画像は含みません。暗号化されないため保管先にご注意ください。</p>
      <button className="btn btn-secondary" disabled={busy} onClick={()=>run(async()=>exportBackup(await current(db)))}>現在のデータを書き出す</button>
      {copies.map(copy=><button className="btn btn-secondary" key={copy.id} disabled={busy} onClick={()=>run(()=>exportBackup(copy))}>{names[copy.id]}の控えを保存</button>)}
      {picker(true)}
      {restore&&<div className="linkItem">
        <b>{new Date(restore.created).toLocaleString('ja-JP')} の控え</b>
        <p>復元後の残高　{restore.rows.settings[0].currentBalance===null?'未登録':yen(restore.rows.settings[0].currentBalance)}</p>
        <p>全件を置き換えます。現在のデータは復元直前の控えに保存します。起動後は既存の期日処理が再開します。</p>
        <button className="btn btn-primary" disabled={busy} onClick={()=>run(async()=>{
          if(await confirmLink('現在の家計データをこのバックアップで置き換えますか？')){cloud.pause();await restoreBackup(db,restore);location.reload()}
        })}>全件を復元</button>
        <button className="btn btn-secondary" onClick={()=>setRestore(undefined)}>キャンセル</button>
      </div>}
    </section>
    {message&&<div className="linkResult card" role="status" onClick={()=>setMessage('')}>{message}　×</div>}
  </div>
}
