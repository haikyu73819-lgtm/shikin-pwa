import { useState } from 'react';
import { Banknote, Calculator, CreditCard, Landmark, Pencil, Wallet } from 'lucide-react';
import { formatCurrency, formatDateTimeJST } from '../logic/dateUtils';
import type { AppSettings, ProjectionResult } from '../types/models';

interface Props {
  settings: AppSettings;
  projection: ProjectionResult;
  editBalance: () => void;
  openPayments: (section: 'income' | 'cards') => void;
  simulate: () => void;
}

export function HomeOverview({settings, projection, editBalance, openPayments, simulate}: Props) {
  const {spendable} = projection;
  const [period, setPeriod] = useState<'salary' | 'month'>(() => spendable.nextPaydayDate ? 'salary' : 'month');
  const salary = period === 'salary' && !!spendable.nextPaydayDate;
  const registered = settings.currentBalance !== null;
  return <>
    <section className="notebook-hero" aria-label="残高の概要">
      <div className="notebook-cover">
        <div className="cover-art" aria-hidden="true" />
        <div className="cover-content">
          <h2><Wallet size={19}/>自由に使える金額</h2>
          <p className="cover-amount" aria-live="polite">{registered ? formatCurrency(salary ? spendable.untilNextPayday : spendable.untilMonthEnd) : '—'}</p>
          <div className="period-picker" role="group" aria-label="利用可能額の期間">
            <button type="button" aria-pressed={!salary} onClick={() => setPeriod('month')}>今月末まで</button>
            <button type="button" disabled={!spendable.nextPaydayDate} aria-pressed={salary} onClick={() => setPeriod('salary')}>次の給料日まで</button>
          </div>
          <p className="cover-caption">{!registered ? '口座残高を登録すると目安を表示します' :
            salary ? '1日あたり '+formatCurrency(spendable.dailyUntilNextPayday ?? 0)+' · あと'+spendable.daysUntilNextPayday+'日' :
            '最低維持残高 '+formatCurrency(settings.minReserveBalance)+' を確保'}</p>
        </div>
      </div>
      <div className="account-strip">
        <div><span><Landmark size={15}/> {settings.bankName}の現在残高</span>
          <strong>{registered ? formatCurrency(settings.currentBalance!) : '未登録'}</strong>
          {registered && <small>最終更新 {formatDateTimeJST(settings.balanceUpdatedAt)}</small>}
        </div>
        <button className="account-edit" onClick={editBalance}><Pencil size={15}/>{registered ? '更新' : '残高を登録'}</button>
      </div>
    </section>
    <div className="home-tools" aria-label="よく使う操作">
      <button onClick={() => openPayments('income')}><Banknote/>給料を管理</button>
      <button onClick={() => openPayments('cards')}><CreditCard/>請求を管理</button>
      <button onClick={simulate}><Calculator/>購入を試算</button>
    </div>
    <p className="budget-footnote">利用可能額は登録済みの予定から計算します。未登録の生活費は含みません。</p>
  </>;
}
