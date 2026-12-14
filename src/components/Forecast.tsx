import { addMonths, formatCurrency, toYearMonth } from '../logic/dateUtils';
import type { ProjectionResult } from '../types/models';

export function Forecast({ projection, months = 3 }: { projection: ProjectionResult; months?: number }) {
  let balance = projection.currentBalance;
  const points = Array.from({ length: months }, (_, i) => {
    const month = addMonths(toYearMonth(projection.today), i);
    for (const e of projection.events)
      if (e.date.startsWith(month) && e.date >= projection.today && e.affectsBalance)
        balance = e.balanceAfter;
    return { month, balance };
  });
  const max = Math.max(1, ...points.map((p) => Math.abs(p.balance)));
  return (
    <div className="chart">
      {points.map((p) => (
        <div key={p.month} className="chart-row">
          <span>{Number(p.month.slice(-2))}月</span>
          <div className="chart-track">
            <div
              className={'chart-fill' + (p.balance < 0 ? ' under' : '')}
              style={{ width: (Math.abs(p.balance) / max) * 100 + '%' }}
            />
          </div>
          <span className={p.balance < 0 ? 'negative' : ''}>{formatCurrency(p.balance)}</span>
        </div>
      ))}
    </div>
  );
}
