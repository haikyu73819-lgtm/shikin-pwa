import type { AllFinancialData, ProjectionResult } from '../types/models';
import {
  estimateFirstPaymentDate,
  getMonthEndDate,
  addMonths,
  toYearMonth,
  parseYearMonth,
  resolveDayInMonth,
  formatYearMonthJP,
  formatCurrency,
} from './dateUtils';
import { getInstallmentMetrics, paymentSchedule, calculateProjection } from './cashflow';

export interface Gap {
  kind: 'card' | 'income';
  id: number;
  name: string;
  month: string;
  date: string;
}
export function gaps(data: AllFinancialData, today: string, count = 12) {
  const result: Gap[] = [];
  for (let i = 0; i < count; i++) {
    const ym = addMonths(toYearMonth(today), i);
    const { year, month } = parseYearMonth(ym);
    for (const c of data.cards) {
      const date = resolveDayInMonth(year, month, c.paymentDay);
      if (
        c.id !== undefined &&
        !c.inactive &&
        date >= today &&
        !data.cardBills.some((b) => b.cardId === c.id && b.yearMonth === ym)
      )
        result.push({ kind: 'card', id: c.id, name: c.name + 'の請求額', month: ym, date });
    }
    for (const inc of data.incomes) {
      if (inc.id === undefined || inc.frequency !== 'monthly' || inc.amountMode !== 'per_month')
        continue;
      const ov = data.incomeOverrides.find((o) => o.incomeId === inc.id && o.yearMonth === ym);
      const date = ov?.payDate ?? resolveDayInMonth(year, month, inc.payDay);
      if (
        !ov?.isSkipped &&
        ov?.amount === undefined &&
        date >= today &&
        date >= inc.startDate &&
        (!inc.endDate || date <= inc.endDate)
      )
        result.push({ kind: 'income', id: inc.id, name: inc.sourceName, month: ym, date });
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

export function summarize(p: ProjectionResult, data: AllFinancialData, count = 12) {
  const missing = gaps(data, p.today, count);
  let end = p.currentBalance;
  const reserve = data.settings.minReserveBalance;
  return Array.from({ length: count }, (_, i) => {
    const month = addMonths(toYearMonth(p.today), i);
    let low = end,
      income = 0,
      expense = 0,
      estimated = false;
    const start = i === 0 ? p.today : month + '-01';
    let short = end < 0 ? start : '',
      below = end < reserve ? start : '';
    for (const e of p.events) {
      if (!e.date.startsWith(month) || e.date < p.today || !e.affectsBalance) continue;
      if (!e.isConfirmed && !e.isSimulated) estimated = true;
      if (e.type === 'income') income += e.amount;
      else expense += e.amount;
      end = e.balanceAfter;
      low = Math.min(low, end);
      if (end < 0 && !short) short = e.date;
      if (end < reserve && !below) below = e.date;
    }
    const reduction = data.installments
      .filter((plan) => addMonths(getInstallmentMetrics(plan).endYearMonth, 1) === month)
      .reduce((n, x) => n + x.monthlyAmount, 0);
    return {
      month,
      end,
      low,
      income,
      expense,
      short,
      below,
      reduction,
      estimated,
      missing: missing.filter((m) => m.month === month),
    };
  });
}

// A discretionary purchase can follow the day's deposits. Every subsequent
// withdrawal, including those before another deposit on the same day, matters.
export function diagnose(data: AllFinancialData, p: ProjectionResult, amount?: number) {
  const months = summarize(p, data);
  const provisional = months.some((m) => m.estimated);
  const reserve = Math.max(0, data.settings.minReserveBalance);
  if (amount == null) return { label: '金額未登録', reason: '金額を入力すると診断できます。' };
  if (data.settings.currentBalance === null || months.some((m) => m.missing.length))
    return {
      label: '情報不足のため判定保留',
      reason:
        data.settings.currentBalance === null
          ? '口座残高を登録してください。'
          : '12か月内の未登録の請求・収入を確認してください。',
      provisional,
    };
  const events = p.events.filter(
    (e) => e.affectsBalance && e.date >= p.today && toYearMonth(e.date) <= months[11].month
  );
  let minimum = Infinity;
  let choice: { date: string; low: number; title: string } | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    minimum = Math.min(minimum, e.balanceAfter);
    if (e.type === 'income' && minimum - amount >= reserve)
      choice = { date: e.date, low: minimum - amount, title: e.title };
  }
  const now = Math.min(p.currentBalance, minimum) - amount;
  if (now >= reserve) choice = { date: p.today, low: now, title: '' };
  if (!choice)
    return {
      label: '12か月以内の購入は難しい',
      reason: '入金後も予測期間中に最低維持残高 ' + formatCurrency(reserve) + ' を確保できません。',
      provisional,
    };
  const { date, low, title } = choice;
  const margin = low - reserve;
  const label =
    margin < 1000
      ? '余裕が少ない'
      : !title
        ? '今すぐ購入可能'
        : toYearMonth(date) === toYearMonth(p.today)
          ? '今月中に購入可能'
          : formatYearMonthJP(toYearMonth(date)) + '以降がおすすめ';
  return {
    date,
    low,
    label,
    provisional,
    reason:
      (title ? title + 'の入金後なら、' : '') +
      '予定の支払い後も最低維持残高を確保できます。最小の余裕は' +
      formatCurrency(margin) +
      'です。',
  };
}

// Merge each candidate schedule into one forecast without rebuilding recurring
// events. Accumulate debits and subtract them from each later balance.
export function recommendPlan(
  data: AllFinancialData,
  today: string,
  amount: number,
  count: number,
  cardId: number
) {
  const card = data.cards.find((c) => c.id === cardId);
  const until = getMonthEndDate(addMonths(toYearMonth(today), 11));
  const horizon = 12 + count + 3;
  const p = calculateProjection(data, today, [], horizon, null);
  const missing = gaps(data, today, horizon + 1);
  const floor = data.settings.minReserveBalance;
  const events = p.events.filter((e) => e.date >= today && e.affectsBalance);
  if (data.settings.currentBalance === null) return;
  for (
    let date = today;
    date <= until;
    date = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10)
  ) {
    const firstPaymentDate = card
      ? estimateFirstPaymentDate(date, card.closingDay, card.paymentDay, card.paymentMonthOffset)
      : date;
    const schedule = paymentSchedule(data, {
      cardId,
      amount,
      purchaseDate: date,
      installmentCount: count,
      firstPaymentDate,
    });
    const last = schedule[count - 1].date;
    const end = last > until ? getMonthEndDate(toYearMonth(last)) : until;
    if (missing.some((g) => g.date <= end)) return { hold: true } as const;
    let index = 0,
      balance = p.currentBalance,
      paid = 0,
      low = Infinity,
      estimated = false;
    // Purchase follows today's scheduled transactions. Card debits on future
    // days must precede income, even when the date is a payday.
    for (const e of events) {
      if (e.date > end) break;
      if (!e.isConfirmed) estimated = true;
      while (
        index < count &&
        (schedule[index].date < e.date ||
          (card && schedule[index].date === e.date && e.type === 'income'))
      ) {
        paid += schedule[index++].amount;
        low = Math.min(low, balance - paid);
      }
      balance = e.balanceAfter;
      if (e.date > date) low = Math.min(low, balance - paid);
      else if (e.date === date) low = balance - paid;
    }
    if (!events.some((e) => e.date === date))
      low = Math.min(low, events.find((e) => e.date > date)?.balanceBefore ?? balance);
    low = Math.min(low, balance - amount);
    if (low >= floor) return { hold: false, date, firstPaymentDate, low, estimated } as const;
  }
}
