import { useState } from 'react';
import { Pencil } from 'lucide-react';
import {
  diffDays,
  formatCurrency as yen,
  formatDateTimeJST,
  getMonthEndDate,
  toYearMonth,
} from '../logic/dateUtils';
import type { AppSettings, ProjectionResult } from '../types/models';

export function HomeOverview({
  settings,
  projection: p,
  editBalance,
}: {
  settings: AppSettings;
  projection: ProjectionResult;
  editBalance: () => void;
}) {
  const s = p.spendable;
  const [monthly, setMonthly] = useState(false);
  const salary = !monthly && !!s.nextPaydayDate;
  const known = settings.currentBalance !== null;
  const amount = salary ? s.untilNextPayday : s.untilMonthEnd;
  const end = salary ? s.nextPaydayDate! : getMonthEndDate(toYearMonth(p.today));
  const days = Math.max(1, diffDays(p.today, end) + (salary ? 0 : 1));
  const events = p.events.filter(
    (e) =>
      e.affectsBalance &&
      e.date >= p.today &&
      e.date <= end &&
      !(salary && e.date === end && e.type === 'income')
  );
  const minimum = events.reduce((m, e) => Math.min(m, e.balanceAfter), p.currentBalance);
  return (
    <section className="hero" aria-label="残高の概要">
      <div className="balance-top">
        <span className="eyebrow">現在の口座残高</span>
        <button className="outline" onClick={editBalance}>
          <Pencil size={15} />
          {known ? '更新' : '残高を登録'}
        </button>
      </div>
      <div className="money">
        {known ? (
          <>
            <small>¥</small>
            {p.currentBalance.toLocaleString('ja-JP')}
          </>
        ) : (
          '未登録'
        )}
      </div>
      <div className="hero-bottom">
        <div className="between">
          <div>
            <div className="eyebrow">自由に使える金額</div>
            <div className="submoney">{known ? yen(amount) : '—'}</div>
          </div>
          <span className="mini">
            1日あたり
            <br />
            <b>{known ? yen(Math.floor(amount / days)) : '—'}</b>
          </span>
        </div>
      </div>
      <div className="seg">
        <button className={!salary ? 'active' : ''} onClick={() => setMonthly(true)}>
          今月末まで
        </button>
        <button
          disabled={!s.nextPaydayDate}
          className={salary ? 'active' : ''}
          onClick={() => setMonthly(false)}
        >
          次の給料日まで
        </button>
      </div>
      <details className="calc">
        <summary>計算の内訳</summary>
        {known ? (
          <>
            <div className="between">
              期間中の最低予測残高 <b>{yen(minimum)}</b>
            </div>
            <div className="between">
              最低維持残高 <b>−{yen(s.minReserveBalance)}</b>
            </div>
            <div className="mini">
              差額がマイナスなら0円です。概算を含み、同日は出金を先に計算します。未登録の生活費は含みません。
            </div>
            {events.map((e) => (
              <div key={e.uid} className="between">
                <span>
                  {e.date.slice(5)} {e.title}
                  {!e.isConfirmed ? '（概算）' : ''}
                </span>
                <b>{yen(e.type === 'expense' ? -e.amount : e.amount, true)}</b>
              </div>
            ))}
            <div className="mini">残高更新 {formatDateTimeJST(settings.balanceUpdatedAt)}</div>
          </>
        ) : (
          '残高を登録すると目安を表示します。'
        )}
      </details>
    </section>
  );
}
