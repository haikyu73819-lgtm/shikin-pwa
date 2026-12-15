import type {
  AllFinancialData,
  CashflowEvent,
  InstallmentPlan,
  ProjectedEvent,
  ProjectionResult,
  ShortfallWarning,
  SimulationInput,
  SimulationResult,
  SpendableSummary,
} from '../types/models';
import {
  addMonths,
  diffDays,
  diffMonths,
  getMonthEndDate,
  getMonthStartDate,
  isoToDateJST,
  parseYearMonth,
  resolveDayInMonth,
  toYearMonth,
} from './dateUtils';

/**
 * 分割払いの進捗・残高情報を自動計算
 */
export function getInstallmentMetrics(plan: InstallmentPlan) {
  const safePaid = Math.max(0, Math.min(plan.paidCount, plan.totalCount));
  const remainingCount = Math.max(0, plan.totalCount - safePaid);
  const paidAmount = Math.min(plan.totalAmount, safePaid * plan.monthlyAmount);
  const remainingAmount = remainingCount === 0 ? 0 : Math.max(0, plan.totalAmount - paidAmount);
  const endYearMonth = addMonths(plan.startYearMonth, Math.max(0, plan.totalCount - 1));
  const isCompleted = remainingCount === 0;
  const progressPercent =
    plan.totalCount > 0 ? Math.min(100, Math.round((safePaid / plan.totalCount) * 100)) : 100;

  return {
    paidCount: safePaid,
    remainingCount,
    remainingAmount,
    endYearMonth,
    isCompleted,
    progressPercent,
  };
}

/**
 * 対象月リスト（前月〜指定か月先）に対するすべての入出金イベントを生成
 * 二重計上防止ルール：
 * 1. 支払い済み/入金済み かつ 口座残高に反映済み -> affectsBalance = false
 * 2. クレジットカード・ペイディ経由の固定費 -> affectsBalance = false（請求額と二重計上しない）
 * 3. ペイディ合計請求額(includesInstallments=true)がある月のiPhone分割払い -> affectsBalance = false
 * 4. 完済済み分割払い -> 予定を生成しない
 * 5. シフト制給料(amountMode==='per_month') -> 月ごとの金額が未登録の月は予定を生成しない
 */
export function generateCashflowEvents(
  data: AllFinancialData,
  startYearMonth: string,
  monthCount: number
): CashflowEvent[] {
  const events: CashflowEvent[] = [];
  const months: string[] = [];
  for (let i = 0; i < monthCount; i++) {
    months.push(addMonths(startYearMonth, i));
  }
  const monthSet = new Set(months);

  const cardMap = new Map<number, (typeof data.cards)[number]>();
  for (const c of data.cards) {
    if (c.id !== undefined) cardMap.set(c.id, c);
  }

  const paidyIncludesInstallmentsMonths = new Set<string>();
  for (const bill of data.cardBills) {
    const card = cardMap.get(bill.cardId);
    if (card && card.kind === 'paidy' && bill.includesInstallments && bill.amount > 0) {
      paidyIncludesInstallmentsMonths.add(bill.yearMonth);
    }
  }

  // 1. クレジットカード・ペイディ請求額
  for (const bill of data.cardBills) {
    if (!monthSet.has(bill.yearMonth)) continue;
    const card = cardMap.get(bill.cardId);
    if (!card) continue;

    const alreadyReflected = bill.isPaid && bill.reflectedInBalance;
    events.push({
      uid: `cardBill-${bill.id ?? `${bill.cardId}-${bill.yearMonth}`}`,
      date: bill.paymentDate,
      yearMonth: bill.yearMonth,
      title: card.name,
      subtitle:
        card.kind === 'paidy' && bill.includesInstallments
          ? '分割払い込み合計請求'
          : card.kind === 'paidy'
            ? 'ペイディ通常利用分'
            : 'カード引き落とし',
      category: card.kind === 'paidy' ? 'paidy' : 'card',
      type: 'expense',
      amount: bill.amount,
      isConfirmed: bill.isConfirmed,
      isCompleted: bill.isPaid,
      reflectedInBalance: bill.reflectedInBalance,
      affectsBalance: !alreadyReflected,
      excludedReason: alreadyReflected ? '口座残高に反映済み' : undefined,
      sourceType: 'cardBill',
      sourceId: bill.id ?? 0,
      cardId: bill.cardId,
    });
  }

  // 2. 分割払い（ペイディあと払いプランApple専用など）
  for (const plan of data.installments) {
    if (plan.id === undefined) continue;
    const metrics = getInstallmentMetrics(plan);
    if (metrics.isCompleted) continue;

    for (const ym of months) {
      const idx = diffMonths(plan.startYearMonth, ym);
      if (idx < 0 || idx >= plan.totalCount) continue;

      const installmentNumber = idx + 1;
      const isPaid = installmentNumber <= plan.paidCount;
      const { year, month } = parseYearMonth(ym);
      const paymentDate = resolveDayInMonth(year, month, plan.paymentDay);

      const isLast = installmentNumber === plan.totalCount;
      const prevTotal = plan.monthlyAmount * (plan.totalCount - 1);
      const amount = isLast ? Math.max(0, plan.totalAmount - prevTotal) : plan.monthlyAmount;

      const includedInPaidyBill = paidyIncludesInstallmentsMonths.has(ym);
      const affectsBalance = !isPaid && !includedInPaidyBill;

      let excludedReason: string | undefined;
      if (isPaid) {
        excludedReason = '支払い済み（反映済み）';
      } else if (includedInPaidyBill) {
        excludedReason = 'ペイディ合計請求に含む（二重計上防止）';
      }

      events.push({
        uid: `installment-${plan.id}-${ym}`,
        date: paymentDate,
        yearMonth: ym,
        title: plan.productName,
        subtitle: `${plan.providerName}（${installmentNumber}/${plan.totalCount}回目）`,
        category: 'installment',
        type: 'expense',
        amount,
        isConfirmed: true,
        isCompleted: isPaid,
        reflectedInBalance: isPaid,
        affectsBalance,
        excludedReason,
        sourceType: 'installment',
        sourceId: plan.id,
        installmentIndex: installmentNumber,
      });
    }
  }

  // 3. 固定費（povo・サブスク等）
  const fixedOverrideMap = new Map<string, (typeof data.fixedCostOverrides)[number]>();
  for (const ov of data.fixedCostOverrides) {
    fixedOverrideMap.set(`${ov.fixedCostId}:${ov.yearMonth}`, ov);
  }

  for (const fc of data.fixedCosts) {
    if (fc.id === undefined) continue;
    const startYM = toYearMonth(fc.startDate);
    const startMonthNum = parseYearMonth(startYM).month;

    for (const ym of months) {
      if (ym < startYM) continue;
      if (fc.endDate && ym > toYearMonth(fc.endDate)) continue;

      const monthsSinceStart = diffMonths(startYM, ym);
      if (fc.frequency === 'once' && ym !== startYM) continue;
      if (fc.frequency === 'quarterly' && monthsSinceStart % 3 !== 0) continue;
      if (fc.frequency === 'semiannual' && monthsSinceStart % 6 !== 0) continue;
      if (fc.frequency === 'yearly' && parseYearMonth(ym).month !== startMonthNum) continue;

      const ov = fixedOverrideMap.get(`${fc.id}:${ym}`);
      if (ov?.isSkipped) continue;

      const { year, month } = parseYearMonth(ym);
      const defaultDate =
        fc.frequency === 'once' ? fc.startDate : resolveDayInMonth(year, month, fc.paymentDay);
      const paymentDate = ov?.paymentDate ?? defaultDate;

      if (paymentDate < fc.startDate) continue;
      if (fc.endDate && paymentDate > fc.endDate) continue;

      const amount = ov?.amount ?? fc.amount;
      const isConfirmed = ov?.isConfirmed ?? fc.isConfirmed;
      const isPaid = ov?.isPaid ?? false;
      const reflectedInBalance = ov?.reflectedInBalance ?? false;

      const isCardMethod = fc.paymentMethod === 'card';
      const cardName = fc.cardId ? cardMap.get(fc.cardId)?.name : undefined;
      const excludeAsCard = isCardMethod && !fc.deductFromBalance;

      const affectsBalance = !excludeAsCard && !(isPaid && reflectedInBalance);
      let excludedReason: string | undefined;
      if (excludeAsCard) {
        excludedReason = cardName
          ? `${cardName}経由（請求と二重計上防止）`
          : 'カード・ペイディ経由（二重計上防止）';
      } else if (isPaid && reflectedInBalance) {
        excludedReason = '口座残高に反映済み';
      }

      events.push({
        uid: `fixedCost-${fc.id}-${ym}`,
        date: paymentDate,
        yearMonth: ym,
        title: fc.name,
        subtitle: isCardMethod
          ? cardName
            ? fc.deductFromBalance
              ? `${cardName}払い（個別引落）`
              : `${cardName}払い`
            : fc.deductFromBalance
              ? 'カード・ペイディ払い（個別引落）'
              : 'カード・ペイディ払い'
          : fc.paymentMethod === 'cash'
            ? '現金払い'
            : `${data.settings.bankName} 直接引落`,
        category: 'fixed_cost',
        type: 'expense',
        amount,
        isConfirmed,
        isCompleted: isPaid,
        reflectedInBalance,
        affectsBalance,
        excludedReason,
        sourceType: 'fixedCost',
        sourceId: fc.id,
        cardId: fc.cardId ?? null,
      });
    }
  }

  // 4. アルバイト給料・臨時収入
  const incomeOverrideMap = new Map<string, (typeof data.incomeOverrides)[number]>();
  for (const ov of data.incomeOverrides) {
    incomeOverrideMap.set(`${ov.incomeId}:${ov.yearMonth}`, ov);
  }

  for (const inc of data.incomes) {
    if (inc.id === undefined) continue;
    const startYM = toYearMonth(inc.startDate);
    const isPerMonthShift = inc.frequency === 'monthly' && inc.amountMode === 'per_month';

    for (const ym of months) {
      if (ym < startYM) continue;
      if (inc.endDate && ym > toYearMonth(inc.endDate)) continue;
      if (inc.frequency === 'once' && ym !== startYM) continue;

      const ov = incomeOverrideMap.get(`${inc.id}:${ym}`);
      if (ov?.isSkipped) continue;

      if (isPerMonthShift && (ov === undefined || ov.amount === undefined)) {
        continue;
      }

      const { year, month } = parseYearMonth(ym);
      const defaultDate =
        inc.frequency === 'once' ? inc.startDate : resolveDayInMonth(year, month, inc.payDay);
      const payDate = ov?.payDate ?? defaultDate;

      if (payDate < inc.startDate) continue;
      if (inc.endDate && payDate > inc.endDate) continue;

      const amount = ov?.amount ?? inc.amount;
      const isConfirmed = ov?.isConfirmed ?? inc.isConfirmed;
      const isReceived = ov?.isReceived ?? false;
      const reflectedInBalance = ov?.reflectedInBalance ?? false;
      const affectsBalance = !(isReceived && reflectedInBalance);

      events.push({
        uid: `income-${inc.id}-${ym}`,
        date: payDate,
        yearMonth: ym,
        title: inc.sourceName,
        subtitle: inc.frequency === 'once' ? '臨時収入' : '給料入金',
        category: 'income',
        type: 'income',
        amount,
        isConfirmed,
        isCompleted: isReceived,
        reflectedInBalance,
        affectsBalance,
        excludedReason: isReceived && reflectedInBalance ? '口座残高に反映済み' : undefined,
        sourceType: 'income',
        sourceId: inc.id,
      });
    }
  }

  return sortCashflowEvents(events);
}

/**
 * 日付昇順に並べる。
 * 同日の入出金順序が不明な場合は、安全側に「出金(expense)を先、入金(income)を後」に計算する。
 */
export function sortCashflowEvents(events: CashflowEvent[]): CashflowEvent[] {
  return [...events].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    // Existing withdrawals always precede deposits. A discretionary direct
    // purchase takes place only once the scheduled transactions have settled.
    const lateA = a.isSimulated && a.cardId === 0;
    const lateB = b.isSimulated && b.cardId === 0;
    if (!!lateA !== !!lateB) return lateA ? 1 : -1;
    if (a.type !== b.type) {
      return a.type === 'expense' ? -1 : 1;
    }
    return a.uid.localeCompare(b.uid);
  });
}

/**
 * 予定日当日（date <= today）に達し、まだ現在残高へ反映されていないイベントを抽出する。
 */
export function findDueEventsForAutoReflect(data: AllFinancialData, today: string): CashflowEvent[] {
  if (data.settings.currentBalance === null) return [];

  const balanceUpdatedDate =
    data.settings.balanceThrough ?? isoToDateJST(data.settings.balanceUpdatedAt);
  const currentYM = toYearMonth(today);
  const startYM = balanceUpdatedDate ? toYearMonth(balanceUpdatedDate) : addMonths(currentYM, -2);
  const events = generateCashflowEvents(data, startYM, diffMonths(startYM, currentYM) + 1);

  return events.filter((ev) => {
    if (!ev.affectsBalance || data.settings.postings?.[ev.uid]?.held) return false;
    if (ev.amount <= 0) return false;
    if (ev.date > today) return false;
    if (balanceUpdatedDate && ev.date < balanceUpdatedDate) return false;
    return true;
  });
}

/**
 * 残高推移・残高不足警告・自由に使える金額を計算するメイン関数
 * @param warningWindowDays 残高不足警告の対象日数（デフォルト30日以内。シミュレーション時は null で全期間）
 */
export function calculateProjection(
  data: AllFinancialData,
  today: string,
  extraEvents: CashflowEvent[] = [],
  horizonMonths = 3,
  warningWindowDays: number | null = 30
): ProjectionResult {
  const currentYM = toYearMonth(today);
  const startYM = addMonths(currentYM, -1);
  const baseEvents = generateCashflowEvents(data, startYM, horizonMonths + 2);
  const allEvents = sortCashflowEvents([...baseEvents, ...extraEvents]);

  const currentBalance = data.settings.currentBalance ?? 0;
  const minReserve = Math.max(0, data.settings.minReserveBalance || 0);

  let runningBalance = currentBalance;
  const projectedEvents: ProjectedEvent[] = [];
  const shortfalls: ShortfallWarning[] = [];
  const dailyEndingBalance: Record<string, number> = {};

  for (const ev of allEvents) {
    const isFutureOrToday = ev.date >= today;
    const shouldApply = isFutureOrToday && ev.affectsBalance;
    const balanceBefore = runningBalance;

    if (shouldApply) {
      runningBalance = ev.type === 'income' ? runningBalance + ev.amount : runningBalance - ev.amount;
    }

    const withinWarningWindow =
      warningWindowDays === null || diffDays(today, ev.date) <= warningWindowDays;
    const isShortfall =
      shouldApply && ev.type === 'expense' && runningBalance < 0 && withinWarningWindow;

    const proj: ProjectedEvent = {
      ...ev,
      balanceBefore,
      balanceAfter: runningBalance,
      isShortfall,
    };
    projectedEvents.push(proj);

    if (isFutureOrToday) {
      dailyEndingBalance[ev.date] = runningBalance;
    }

    if (isShortfall) {
      const shortfallAmount = Math.abs(runningBalance);
      shortfalls.push({
        date: ev.date,
        shortfallAmount,
        projectedBalance: runningBalance,
        causeEvent: proj,
        requiredDeposit: shortfallAmount,
        requiredDepositWithReserve: shortfallAmount + minReserve,
      });
    }
  }

  const monthStart = getMonthStartDate(currentYM);
  const monthEnd = getMonthEndDate(currentYM);

  let monthIncomeTotal = 0;
  let monthExpenseTotal = 0;
  for (const ev of projectedEvents) {
    if (ev.date < monthStart || ev.date > monthEnd) continue;
    const isDuplicateExcluded =
      ev.excludedReason !== undefined && !ev.excludedReason.includes('反映済み');
    if (isDuplicateExcluded) continue;

    if (ev.type === 'income') {
      monthIncomeTotal += ev.amount;
    } else {
      monthExpenseTotal += ev.amount;
    }
  }

  let monthEndBalance = currentBalance;
  for (const ev of projectedEvents) {
    if (ev.date >= today && ev.date <= monthEnd && ev.affectsBalance) {
      monthEndBalance = ev.balanceAfter;
    }
  }

  const firstWithdrawalEvent =
    projectedEvents.find(
      (ev) => ev.date >= today && ev.type === 'expense' && ev.affectsBalance && ev.amount > 0
    ) ?? null;

  let nextWithdrawal: ProjectedEvent | null = null;
  if (firstWithdrawalEvent) {
    const sameDayWithdrawals = projectedEvents.filter(
      (ev) =>
        ev.date === firstWithdrawalEvent.date &&
        ev.type === 'expense' &&
        ev.affectsBalance &&
        ev.amount > 0
    );
    const totalAmount = sameDayWithdrawals.reduce((sum, ev) => sum + ev.amount, 0);
    const allConfirmed = sameDayWithdrawals.every((ev) => ev.isConfirmed);
    nextWithdrawal = {
      ...firstWithdrawalEvent,
      amount: totalAmount,
      title:
        sameDayWithdrawals.length > 1
          ? `${firstWithdrawalEvent.title} ほか${sameDayWithdrawals.length - 1}件`
          : firstWithdrawalEvent.title,
      isConfirmed: allConfirmed,
    };
  }

  const nextIncomeEvent =
    projectedEvents.find(
      (ev) => ev.date >= today && ev.type === 'income' && ev.affectsBalance && ev.amount > 0
    ) ?? null;

  let nextPaydayTotalAmount: number | null = null;
  let nextPaydayTitle: string | null = null;
  let nextPaydayConfirmed: boolean | null = null;
  if (nextIncomeEvent) {
    const sameDayIncomes = projectedEvents.filter(
      (ev) =>
        ev.date === nextIncomeEvent.date && ev.type === 'income' && ev.affectsBalance && ev.amount > 0
    );
    nextPaydayTotalAmount = sameDayIncomes.reduce((sum, ev) => sum + ev.amount, 0);
    nextPaydayTitle =
      sameDayIncomes.length > 1
        ? `${nextIncomeEvent.title} ほか${sameDayIncomes.length - 1}件`
        : nextIncomeEvent.title;
    nextPaydayConfirmed = sameDayIncomes.every((ev) => ev.isConfirmed);
  }

  let minBalanceUntilMonthEnd = currentBalance;
  for (const ev of projectedEvents) {
    if (ev.date >= today && ev.date <= monthEnd && ev.affectsBalance) {
      if (ev.balanceAfter < minBalanceUntilMonthEnd) {
        minBalanceUntilMonthEnd = ev.balanceAfter;
      }
    }
  }
  const untilMonthEnd = Math.max(0, minBalanceUntilMonthEnd - minReserve);

  let untilNextPayday = untilMonthEnd;
  let daysUntilNextPayday: number | null = null;
  let dailyUntilNextPayday: number | null = null;

  if (nextIncomeEvent) {
    let minBeforePayday = currentBalance;
    for (const ev of projectedEvents) {
      if (ev.uid === nextIncomeEvent.uid) break;
      if (ev.date >= today && ev.affectsBalance) {
        if (ev.balanceAfter < minBeforePayday) {
          minBeforePayday = ev.balanceAfter;
        }
      }
    }
    untilNextPayday = Math.max(0, minBeforePayday - minReserve);
    daysUntilNextPayday = Math.max(1, diffDays(today, nextIncomeEvent.date));
    dailyUntilNextPayday = Math.floor(untilNextPayday / daysUntilNextPayday);
  } else {
    const remainingDaysInMonth = Math.max(1, diffDays(today, monthEnd) + 1);
    dailyUntilNextPayday = Math.floor(untilMonthEnd / remainingDaysInMonth);
  }

  const spendable: SpendableSummary = {
    untilNextPayday,
    untilMonthEnd,
    dailyUntilNextPayday,
    daysUntilNextPayday,
    nextPaydayDate: nextIncomeEvent?.date ?? null,
    nextPaydayAmount: nextPaydayTotalAmount,
    nextPaydayTitle,
    nextPaydayConfirmed,
    minReserveBalance: minReserve,
  };

  return {
    today,
    currentBalance,
    events: projectedEvents,
    shortfalls,
    firstShortfall: shortfalls[0] ?? null,
    monthIncomeTotal,
    monthExpenseTotal,
    monthEndBalance,
    nextWithdrawal,
    spendable,
    dailyEndingBalance,
  };
}

export function paymentSchedule(data: AllFinancialData, input: SimulationInput) {
  const card = data.cards.find((c) => c.id === input.cardId);
  const count = Math.max(1, Math.floor(input.installmentCount));
  const totalAmount = Math.max(0, Math.round(input.amount));

  const firstYM = toYearMonth(input.firstPaymentDate);
  const firstMonth = parseYearMonth(firstYM);
  const scheduledFirst = card && resolveDayInMonth(firstMonth.year, firstMonth.month, card.paymentDay);
  const paymentDay =
    card && scheduledFirst === input.firstPaymentDate
      ? card.paymentDay
      : Number(input.firstPaymentDate.split('-')[2]);

  const baseMonthly = Math.floor(totalAmount / count);
  const remainder = totalAmount - baseMonthly * count;

  const scheduledPaymentDates: { date: string; amount: number }[] = [];

  for (let i = 0; i < count; i++) {
    const ym = addMonths(firstYM, i);
    const { year, month } = parseYearMonth(ym);
    const dt = i === 0 ? input.firstPaymentDate : resolveDayInMonth(year, month, paymentDay);
    const amt = i === 0 ? baseMonthly + remainder : baseMonthly;
    scheduledPaymentDates.push({ date: dt, amount: amt });
  }
  return scheduledPaymentDates;
}

/**
 * クレジットカード利用シミュレーション（純粋関数：実データを一切変更しない）
 */
export function simulateCardPurchase(
  data: AllFinancialData,
  input: SimulationInput,
  today: string,
  minimumHorizon = 3
): SimulationResult {
  const card = data.cards.find((c) => c.id === input.cardId);
  const cardName = card?.name ?? '直接払い';
  const scheduledPaymentDates = paymentSchedule(data, input);
  const count = scheduledPaymentDates.length;
  const firstYM = toYearMonth(input.firstPaymentDate);
  const simulatedEvents: CashflowEvent[] = [];
  for (const [i, { date: dt, amount: amt }] of scheduledPaymentDates.entries()) {
    const ym = toYearMonth(dt);
    simulatedEvents.push({
      uid: `sim-purchase-${input.cardId}-${i}`,
      date: dt,
      yearMonth: ym,
      title: `${cardName}（シミュレーション）`,
      subtitle: count > 1 ? `${count}回払い（${i + 1}回目・試算）` : '1回払いシミュレーション',
      category: card?.kind === 'paidy' ? 'paidy' : 'card',
      type: 'expense',
      amount: amt,
      isConfirmed: false,
      isCompleted: false,
      reflectedInBalance: false,
      affectsBalance: true,
      sourceType: 'cardBill',
      sourceId: -1,
      cardId: input.cardId,
      isSimulated: true,
    });
  }

  const horizonNeeded = Math.max(
    minimumHorizon,
    diffMonths(toYearMonth(today), addMonths(firstYM, count - 1))
  );
  // シミュレーション時は翌月・翌々月の引き落としによる残高不足も検知するため warningWindowDays=null
  const beforeProjection = calculateProjection(data, today, [], horizonNeeded, null);
  const afterProjection = calculateProjection(data, today, simulatedEvents, horizonNeeded, null);

  const existingBill = data.cardBills.find((b) => b.cardId === input.cardId && b.yearMonth === firstYM);
  const beforeBillAmount = existingBill?.amount ?? 0;
  const firstAddition = scheduledPaymentDates[0]?.amount ?? 0;
  const afterBillAmount = beforeBillAmount + firstAddition;

  const getBalanceAtDate = (proj: ProjectionResult, targetDate: string): number => {
    let bal = proj.currentBalance;
    for (const ev of proj.events) {
      if (ev.date < proj.today) continue;
      if (ev.date > targetDate) break;
      if (input.cardId !== 0 && ev.date === targetDate && ev.type === 'income') break;
      if (ev.affectsBalance) {
        bal = ev.balanceAfter;
      }
    }
    return bal;
  };

  const beforeBalanceAfterPayment = getBalanceAtDate(beforeProjection, input.firstPaymentDate);
  const afterBalanceAfterPayment = getBalanceAtDate(afterProjection, input.firstPaymentDate);

  return {
    beforeProjection,
    afterProjection,
    cardName,
    firstPaymentDate: input.firstPaymentDate,
    firstPaymentYearMonth: firstYM,
    monthlyAddition: firstAddition,
    beforeBillAmount,
    afterBillAmount,
    beforeBalanceAfterPayment,
    afterBalanceAfterPayment,
    hasShortfall: afterProjection.shortfalls.length > 0,
    firstShortfall: afterProjection.firstShortfall,
    spendableBefore: beforeProjection.spendable,
    spendableAfter: afterProjection.spendable,
    spendableDiffMonthEnd:
      afterProjection.spendable.untilMonthEnd - beforeProjection.spendable.untilMonthEnd,
    spendableDiffNextPayday:
      afterProjection.spendable.untilNextPayday - beforeProjection.spendable.untilNextPayday,
    isInstallmentEstimate: count > 1,
    scheduledPaymentDates,
  };
}
