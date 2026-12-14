import { calculateProjection, generateCashflowEvents } from '../logic/cashflow';
import { diffMonths } from '../logic/dateUtils';
import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { EventRow } from '../components/EventRow';
import {
  toggleCardBillPaid,
  toggleFixedCostPaid,
  toggleIncomeReceived,
  updateInstallmentPaidCount,
} from '../db/actions';
import {
  addMonths,
  formatCurrency,
  formatShortDate,
  formatYearMonthJP,
  getCalendarGrid,
  toYearMonth,
} from '../logic/dateUtils';
import type { AllFinancialData, ProjectedEvent, ProjectionResult } from '../types/models';

interface CalendarViewProps {
  data: AllFinancialData;
  projection: ProjectionResult;
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

export const CalendarView: React.FC<CalendarViewProps> = ({ data, projection: initial }) => {
  const [viewYearMonth, setViewYearMonth] = useState(() => toYearMonth(initial.today));
  const delta = diffMonths(toYearMonth(initial.today), viewYearMonth);
  const projection = useMemo(
    () => (delta > 2 ? calculateProjection(data, initial.today, [], delta + 1, null) : initial),
    [data, initial, delta]
  );
  const [selectedDate, setSelectedDate] = useState(projection.today);

  const selectDate = (date: string) => {
    setSelectedDate(date);
    setViewYearMonth(toYearMonth(date));
  };
  const moveMonth = (offset: number) => {
    const month = addMonths(viewYearMonth, offset);
    selectDate(month === toYearMonth(projection.today) ? projection.today : month + '-01');
  };

  const cells = useMemo(() => getCalendarGrid(viewYearMonth), [viewYearMonth]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, ProjectedEvent[]>();
    const visible =
      delta < 0
        ? generateCashflowEvents(data, addMonths(viewYearMonth, -1), 3).map((e) => ({
            ...e,
            balanceBefore: 0,
            balanceAfter: 0,
            isShortfall: false,
          }))
        : projection.events;
    for (const ev of visible) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    return map;
  }, [data, delta, viewYearMonth, projection.events]);

  // 選択日の終了時点予測残高を算出
  const getProjectedBalanceForDate = (targetDate: string): number | null => {
    if (data.settings.currentBalance === null) return null;
    if (targetDate < projection.today) return null;
    let bal = projection.currentBalance;
    for (const ev of projection.events) {
      if (ev.date < projection.today) continue;
      if (ev.date > targetDate) break;
      if (ev.affectsBalance) {
        bal = ev.balanceAfter;
      }
    }
    return bal;
  };

  const selectedEvents = eventsByDate.get(selectedDate) ?? [];
  const selectedDayBalance = getProjectedBalanceForDate(selectedDate);

  const handleToggleEvent = async (ev: ProjectedEvent) => {
    const nextCompleted = !ev.isCompleted;
    if (ev.sourceType === 'cardBill' && ev.sourceId > 0) {
      await toggleCardBillPaid(ev.sourceId, nextCompleted, nextCompleted);
    } else if (ev.sourceType === 'fixedCost') {
      await toggleFixedCostPaid(ev.sourceId, ev.yearMonth, nextCompleted, nextCompleted);
    } else if (ev.sourceType === 'income') {
      await toggleIncomeReceived(ev.sourceId, ev.yearMonth, nextCompleted, nextCompleted);
    } else if (ev.sourceType === 'installment' && ev.installmentIndex !== undefined) {
      const targetPlan = data.installments.find((p) => p.id === ev.sourceId);
      if (targetPlan && targetPlan.id !== undefined) {
        const nextCount = nextCompleted ? ev.installmentIndex : Math.max(0, ev.installmentIndex - 1);
        await updateInstallmentPaidCount(targetPlan.id, nextCount);
      }
    }
  };

  const totals = (events: ProjectedEvent[]) =>
    ['income', 'expense'].map((type) =>
      events.reduce(
        (sum, e) =>
          sum +
          (e.type === type && (e.affectsBalance || e.excludedReason?.includes('反映済み'))
            ? e.amount
            : 0),
        0
      )
    );
  const [inflow, outflow] = totals(selectedEvents);
  return (
    <>
      <div className="card">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <button type="button" className="icon-btn" aria-label="前月" onClick={() => moveMonth(-1)}>
            <ChevronLeft size={18} />
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 16 }}>{formatYearMonthJP(viewYearMonth)}</strong>
            {selectedDate !== projection.today && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setViewYearMonth(toYearMonth(projection.today));
                  setSelectedDate(projection.today);
                }}
              >
                今日
              </button>
            )}
          </div>

          <button type="button" className="icon-btn" aria-label="翌月" onClick={() => moveMonth(1)}>
            <ChevronRight size={18} />
          </button>
        </div>

        <div className="calendar-weekdays">
          {WEEKDAYS.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>

        <div className="calendar-grid">
          {cells.map((cell) => {
            const dayEvents = eventsByDate.get(cell.date) ?? [];
            const hasIncome = dayEvents.some((e) => e.type === 'income' && !e.isCompleted);
            const hasExpense = dayEvents.some((e) => e.type === 'expense' && !e.isCompleted);
            const hasCompleted = dayEvents.some((e) => e.isCompleted);
            const [plus, minus] = totals(dayEvents);
            const hasShortfall =
              data.settings.currentBalance !== null && dayEvents.some((e) => e.isShortfall);
            const isToday = cell.date === projection.today;
            const isSelected = cell.date === selectedDate;
            const dayNum = Number(cell.date.split('-')[2]);

            return (
              <button
                key={cell.date}
                type="button"
                className={`cal-cell ${!cell.inMonth ? 'out-month' : ''} ${
                  isToday ? 'today' : ''
                } ${isSelected ? 'selected' : ''} ${hasShortfall ? 'shortfall-day' : ''}`}
                aria-label={
                  formatShortDate(cell.date) +
                  (dayEvents.length ? '、予定' + dayEvents.length + '件' : '')
                }
                aria-pressed={isSelected}
                onClick={() => selectDate(cell.date)}
              >
                <span className="cal-day-num">{dayNum}</span>
                {[plus, minus].map(
                  (v, i) =>
                    v > 0 && (
                      <span key={i} className={i ? 'negative' : 'positive'}>
                        {i ? '−' : '+'}
                        {v >= 10000 ? +(v / 10000).toFixed(1) + '万' : v}
                      </span>
                    )
                )}
                <div className="cal-dots">
                  {hasIncome && <span className="cal-dot-income" />}
                  {hasExpense && <span className="cal-dot-expense" />}
                  {!hasIncome && !hasExpense && hasCompleted && <span className="cal-dot-done" />}
                </div>
              </button>
            );
          })}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 14,
            marginTop: 12,
            fontSize: 11,
          }}
          className="text-secondary"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span className="cal-dot-income" /> 入金予定
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span className="cal-dot-expense" /> 出金予定
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span className="cal-dot-done" /> 済
          </span>
        </div>
      </div>

      {/* 選択日の詳細と予測残高 */}
      <div className="card">
        <div className="section-header">
          <h2 className="section-title">{formatShortDate(selectedDate)} の予定</h2>
          {selectedDayBalance !== null && (
            <span className={`badge ${selectedDayBalance < 0 ? 'badge-danger' : 'badge-accent'}`}>
              予測残高 {formatCurrency(selectedDayBalance)}
            </span>
          )}
        </div>

        {selectedEvents.length > 0 && (
          <div className="between">
            <span className="positive">入金 {formatCurrency(inflow)}</span>
            <span className="negative">出金 {formatCurrency(outflow)}</span>
          </div>
        )}
        {selectedDayBalance !== null &&
          selectedEvents
            .filter((e) => e.isShortfall)
            .map((e) => (
              <div key={e.uid} className="callout">
                {e.title} の後に {formatCurrency(-e.balanceAfter)} 不足
              </div>
            ))}
        {selectedEvents.length === 0 ? (
          <div className="empty-state">この日の入出金予定はありません</div>
        ) : (
          <div className="event-list">
            {selectedEvents.map((ev) => (
              <EventRow
                key={ev.uid}
                event={ev}
                showDate={false}
                showBalanceAfter={selectedDayBalance !== null}
                onToggleComplete={handleToggleEvent}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
};
