import { db, ensureInitialSettings, type ShikinDatabase } from './database';
import { findDueEventsForAutoReflect, generateCashflowEvents } from '../logic/cashflow';
import {
  addMonths,
  getNowISOJST,
  getTodayJST,
  parseYearMonth,
  resolveDayInMonth,
  toYearMonth,
} from '../logic/dateUtils';
import type {
  AllFinancialData,
  AutoReflectResult,
  CardBill,
  CreditCard,
  FixedCost,
  IncomeSource,
  InstallmentPlan,
  ThemeMode,
} from '../types/models';

async function loadAllData(database: ShikinDatabase): Promise<AllFinancialData> {
  const settings = await ensureInitialSettings(database);
  const [
    cards,
    cardBills,
    installments,
    fixedCosts,
    fixedCostOverrides,
    incomes,
    incomeOverrides,
  ] = await Promise.all([
    database.cards.toArray(),
    database.cardBills.toArray(),
    database.installments.toArray(),
    database.fixedCosts.toArray(),
    database.fixedCostOverrides.toArray(),
    database.incomes.toArray(),
    database.incomeOverrides.toArray(),
  ]);
  return {
    settings,
    cards,
    cardBills,
    installments,
    fixedCosts,
    fixedCostOverrides,
    incomes,
    incomeOverrides,
  };
}

/**
 * 手動で銀行口座残高を更新する。
 * markPastAsReflected=true（デフォルト）の場合、今日以前の未反映予定を
 * 「残高反映済み」としてマークし、直後の自動反映による二重計上を防ぐ。
 */
export async function updateBankBalance(
  amount: number,
  bankName?: string,
  database: ShikinDatabase = db,
  options?: { markPastAsReflected?: boolean; today?: string }
) {
  const markPast = options?.markPastAsReflected ?? true;
  const today = options?.today ?? getTodayJST();

  await database.transaction(
    'rw',
    [
      database.settings,
      database.cards,
      database.cardBills,
      database.installments,
      database.fixedCosts,
      database.fixedCostOverrides,
      database.incomes,
      database.incomeOverrides,
    ],
    async () => {
      const current = await ensureInitialSettings(database);
      await database.settings.put({
        ...current,
        bankName: bankName ?? current.bankName,
        currentBalance: Math.round(amount),
        balanceUpdatedAt: getNowISOJST(),
        onboardingDismissed: true,
      });

      if (markPast) {
        const allData = await loadAllData(database);
        const startYM = addMonths(toYearMonth(today), -2);
        const events = generateCashflowEvents(allData, startYM, 4);
        const pastOrTodayDue = events.filter(
          (ev) => ev.date <= today && ev.affectsBalance && ev.amount > 0
        );
        for (const ev of pastOrTodayDue) {
          await markEventReflectedInTx(ev, database);
        }
      }
    }
  );
}

async function markEventReflectedInTx(
  ev: {
    sourceType: 'income' | 'cardBill' | 'installment' | 'fixedCost';
    sourceId: number;
    yearMonth: string;
    installmentIndex?: number;
  },
  database: ShikinDatabase
) {
  if (ev.sourceType === 'cardBill' && ev.sourceId > 0) {
    await database.cardBills.update(ev.sourceId, {
      isPaid: true,
      reflectedInBalance: true,
    });
  } else if (ev.sourceType === 'fixedCost') {
    const existing = await database.fixedCostOverrides
      .where('[fixedCostId+yearMonth]')
      .equals([ev.sourceId, ev.yearMonth])
      .first();
    if (existing && existing.id !== undefined) {
      await database.fixedCostOverrides.update(existing.id, {
        isPaid: true,
        reflectedInBalance: true,
      });
    } else {
      await database.fixedCostOverrides.add({
        fixedCostId: ev.sourceId,
        yearMonth: ev.yearMonth,
        isPaid: true,
        reflectedInBalance: true,
      });
    }
  } else if (ev.sourceType === 'income') {
    const existing = await database.incomeOverrides
      .where('[incomeId+yearMonth]')
      .equals([ev.sourceId, ev.yearMonth])
      .first();
    if (existing && existing.id !== undefined) {
      await database.incomeOverrides.update(existing.id, {
        isReceived: true,
        reflectedInBalance: true,
      });
    } else {
      await database.incomeOverrides.add({
        incomeId: ev.sourceId,
        yearMonth: ev.yearMonth,
        isReceived: true,
        reflectedInBalance: true,
      });
    }
  } else if (ev.sourceType === 'installment' && ev.installmentIndex !== undefined) {
    const plan = await database.installments.get(ev.sourceId);
    if (plan && ev.installmentIndex > plan.paidCount) {
      await database.installments.update(ev.sourceId, {
        paidCount: Math.min(plan.totalCount, ev.installmentIndex),
      });
    }
  }
}

/**
 * 予定日当日（date <= today）に達した未反映の入出金を自動的に現在残高へ反映する。
 * 概算（未確定）の予定もそのまま反映し、完了・残高反映済みフラグを立てて二重計上を防ぐ。
 */
export async function applyDueEventsToBalance(
  today: string = getTodayJST(),
  database: ShikinDatabase = db
): Promise<AutoReflectResult> {
  return database.transaction(
    'rw',
    [
      database.settings,
      database.cards,
      database.cardBills,
      database.installments,
      database.fixedCosts,
      database.fixedCostOverrides,
      database.incomes,
      database.incomeOverrides,
    ],
    async () => {
      const allData = await loadAllData(database);
      if (allData.settings.currentBalance === null) {
        return { appliedEvents: [], balanceDelta: 0, newBalance: 0 };
      }

      const dueEvents = findDueEventsForAutoReflect(allData, today);
      if (dueEvents.length === 0) {
        return {
          appliedEvents: [],
          balanceDelta: 0,
          newBalance: allData.settings.currentBalance,
        };
      }

      let delta = 0;
      for (const ev of dueEvents) {
        delta += ev.type === 'income' ? ev.amount : -ev.amount;
        await markEventReflectedInTx(ev, database);
      }

      const newBalance = allData.settings.currentBalance + delta;
      await database.settings.put({
        ...allData.settings,
        currentBalance: newBalance,
        balanceUpdatedAt: getNowISOJST(),
      });

      return {
        appliedEvents: dueEvents,
        balanceDelta: delta,
        newBalance,
      };
    }
  );
}

export async function updateSettingsFields(
  patch: Partial<{
    bankName: string;
    minReserveBalance: number;
    theme: ThemeMode;
    onboardingDismissed: boolean;
  }>,
  database: ShikinDatabase = db
) {
  const current = await ensureInitialSettings(database);
  await database.settings.put({
    ...current,
    ...patch,
  });
}

// --- クレジットカード・ペイディ ---
export async function saveCard(
  card: Omit<CreditCard, 'createdAt'> & { createdAt?: string },
  database: ShikinDatabase = db
): Promise<number> {
  if (card.id !== undefined) {
    await database.cards.update(card.id, {
      name: card.name,
      kind: card.kind,
      closingDay: card.closingDay,
      paymentDay: card.paymentDay,
      paymentMonthOffset: card.paymentMonthOffset,
      memo: card.memo,
    });
    return card.id;
  }
  return database.cards.add({
    ...card,
    createdAt: card.createdAt ?? getNowISOJST(),
  });
}

export async function deleteCard(cardId: number, database: ShikinDatabase = db) {
  await database.transaction(
    'rw',
    database.cards,
    database.cardBills,
    database.fixedCosts,
    async () => {
      await database.cards.delete(cardId);
      await database.cardBills.where('cardId').equals(cardId).delete();
      const linked = await database.fixedCosts.filter((f) => f.cardId === cardId).toArray();
      for (const fc of linked) {
        if (fc.id !== undefined) {
          await database.fixedCosts.update(fc.id, { cardId: null });
        }
      }
    }
  );
}

export async function upsertCardBill(
  bill: Omit<CardBill, 'id'> & { id?: number },
  database: ShikinDatabase = db
): Promise<number> {
  if (bill.id !== undefined) {
    await database.cardBills.put(bill as CardBill);
    return bill.id;
  }
  const existing = await database.cardBills
    .where('[cardId+yearMonth]')
    .equals([bill.cardId, bill.yearMonth])
    .first();
  if (existing && existing.id !== undefined) {
    await database.cardBills.put({ ...existing, ...bill, id: existing.id });
    return existing.id;
  }
  return database.cardBills.add(bill);
}

export async function toggleCardBillPaid(
  billId: number,
  isPaid: boolean,
  reflectedInBalance: boolean,
  database: ShikinDatabase = db
) {
  await database.cardBills.update(billId, {
    isPaid,
    reflectedInBalance: isPaid ? reflectedInBalance : false,
  });
}

export async function toggleCardBillConfirmed(
  billId: number,
  isConfirmed: boolean,
  database: ShikinDatabase = db
) {
  await database.cardBills.update(billId, { isConfirmed });
}

export async function deleteCardBill(billId: number, database: ShikinDatabase = db) {
  await database.cardBills.delete(billId);
}

// --- 分割払い（ペイディApple専用等） ---
export async function saveInstallment(
  plan: InstallmentPlan,
  database: ShikinDatabase = db
): Promise<number> {
  if (plan.id !== undefined) {
    await database.installments.put(plan);
    return plan.id;
  }
  return database.installments.add(plan);
}

export async function updateInstallmentPaidCount(
  planId: number,
  paidCount: number,
  database: ShikinDatabase = db
) {
  const plan = await database.installments.get(planId);
  if (!plan) return;
  const clamped = Math.max(0, Math.min(plan.totalCount, paidCount));
  await database.installments.update(planId, { paidCount: clamped });
}

export async function deleteInstallment(planId: number, database: ShikinDatabase = db) {
  await database.installments.delete(planId);
}

// --- 固定費 ---
export async function saveFixedCost(
  fc: FixedCost,
  database: ShikinDatabase = db
): Promise<number> {
  if (fc.id !== undefined) {
    await database.fixedCosts.put(fc);
    return fc.id;
  }
  return database.fixedCosts.add(fc);
}

export async function deleteFixedCost(fixedCostId: number, database: ShikinDatabase = db) {
  await database.transaction('rw', database.fixedCosts, database.fixedCostOverrides, async () => {
    await database.fixedCosts.delete(fixedCostId);
    await database.fixedCostOverrides.where('fixedCostId').equals(fixedCostId).delete();
  });
}

export async function editFixedCostWithScope(
  fixedCostId: number,
  targetYearMonth: string,
  scope: 'this_month_only' | 'this_and_future',
  patch: {
    amount: number;
    paymentDay: number;
    isConfirmed: boolean;
  },
  database: ShikinDatabase = db
) {
  const { year, month } = parseYearMonth(targetYearMonth);
  const resolvedDate = resolveDayInMonth(year, month, patch.paymentDay);

  if (scope === 'this_month_only') {
    const existing = await database.fixedCostOverrides
      .where('[fixedCostId+yearMonth]')
      .equals([fixedCostId, targetYearMonth])
      .first();

    if (existing && existing.id !== undefined) {
      await database.fixedCostOverrides.update(existing.id, {
        amount: patch.amount,
        paymentDate: resolvedDate,
        isConfirmed: patch.isConfirmed,
      });
    } else {
      await database.fixedCostOverrides.add({
        fixedCostId,
        yearMonth: targetYearMonth,
        amount: patch.amount,
        paymentDate: resolvedDate,
        isConfirmed: patch.isConfirmed,
        isPaid: false,
        reflectedInBalance: false,
      });
    }
  } else {
    await database.fixedCosts.update(fixedCostId, {
      amount: patch.amount,
      paymentDay: patch.paymentDay,
      isConfirmed: patch.isConfirmed,
    });
    const futureOverrides = await database.fixedCostOverrides
      .where('fixedCostId')
      .equals(fixedCostId)
      .filter((ov) => ov.yearMonth >= targetYearMonth && !ov.isPaid)
      .toArray();
    for (const ov of futureOverrides) {
      if (ov.id !== undefined) {
        const { year: oy, month: om } = parseYearMonth(ov.yearMonth);
        await database.fixedCostOverrides.update(ov.id, {
          amount: patch.amount,
          paymentDate: resolveDayInMonth(oy, om, patch.paymentDay),
          isConfirmed: patch.isConfirmed,
        });
      }
    }
  }
}

export async function toggleFixedCostSkipped(
  fixedCostId: number,
  yearMonth: string,
  isSkipped: boolean,
  database: ShikinDatabase = db
) {
  const existing = await database.fixedCostOverrides
    .where('[fixedCostId+yearMonth]')
    .equals([fixedCostId, yearMonth])
    .first();

  if (existing && existing.id !== undefined) {
    await database.fixedCostOverrides.update(existing.id, {
      isSkipped,
      isPaid: isSkipped ? false : existing.isPaid,
      reflectedInBalance: isSkipped ? false : existing.reflectedInBalance,
    });
  } else {
    await database.fixedCostOverrides.add({
      fixedCostId,
      yearMonth,
      isPaid: false,
      reflectedInBalance: false,
      isSkipped,
    });
  }
}

export async function toggleFixedCostPaid(
  fixedCostId: number,
  yearMonth: string,
  isPaid: boolean,
  reflectedInBalance: boolean,
  database: ShikinDatabase = db
) {
  const existing = await database.fixedCostOverrides
    .where('[fixedCostId+yearMonth]')
    .equals([fixedCostId, yearMonth])
    .first();

  if (existing && existing.id !== undefined) {
    await database.fixedCostOverrides.update(existing.id, {
      isPaid,
      reflectedInBalance: isPaid ? reflectedInBalance : false,
    });
  } else {
    await database.fixedCostOverrides.add({
      fixedCostId,
      yearMonth,
      isPaid,
      reflectedInBalance: isPaid ? reflectedInBalance : false,
    });
  }
}

// --- アルバイト給料・臨時収入 ---
export async function saveIncome(
  inc: IncomeSource,
  database: ShikinDatabase = db
): Promise<number> {
  if (inc.id !== undefined) {
    await database.incomes.put(inc);
    return inc.id;
  }
  return database.incomes.add(inc);
}

export async function deleteIncome(incomeId: number, database: ShikinDatabase = db) {
  await database.transaction('rw', database.incomes, database.incomeOverrides, async () => {
    await database.incomes.delete(incomeId);
    await database.incomeOverrides.where('incomeId').equals(incomeId).delete();
  });
}

/**
 * シフト制バイト等の月別給料を登録・更新する
 */
export async function upsertMonthlyIncome(
  incomeId: number,
  yearMonth: string,
  entry: {
    amount: number;
    payDate: string;
    isConfirmed: boolean;
    isReceived: boolean;
    reflectedInBalance: boolean;
  },
  database: ShikinDatabase = db
) {
  const existing = await database.incomeOverrides
    .where('[incomeId+yearMonth]')
    .equals([incomeId, yearMonth])
    .first();

  const payload = {
    incomeId,
    yearMonth,
    amount: Math.max(0, Math.round(entry.amount)),
    payDate: entry.payDate,
    isConfirmed: entry.isConfirmed,
    isReceived: entry.isReceived,
    reflectedInBalance: entry.isReceived ? entry.reflectedInBalance : false,
    isSkipped: false,
  };

  if (existing && existing.id !== undefined) {
    await database.incomeOverrides.put({ ...existing, ...payload, id: existing.id });
  } else {
    await database.incomeOverrides.add(payload);
  }
}

export async function toggleIncomeConfirmed(
  incomeId: number,
  yearMonth: string,
  isConfirmed: boolean,
  database: ShikinDatabase = db
) {
  const existing = await database.incomeOverrides
    .where('[incomeId+yearMonth]')
    .equals([incomeId, yearMonth])
    .first();

  if (existing && existing.id !== undefined) {
    await database.incomeOverrides.update(existing.id, { isConfirmed });
  } else {
    await database.incomeOverrides.add({
      incomeId,
      yearMonth,
      isConfirmed,
      isReceived: false,
      reflectedInBalance: false,
    });
  }
}

export async function editIncomeWithScope(
  incomeId: number,
  targetYearMonth: string,
  scope: 'this_month_only' | 'this_and_future',
  patch: {
    amount: number;
    payDay: number;
    isConfirmed: boolean;
  },
  database: ShikinDatabase = db
) {
  const { year, month } = parseYearMonth(targetYearMonth);
  const resolvedDate = resolveDayInMonth(year, month, patch.payDay);

  if (scope === 'this_month_only') {
    const existing = await database.incomeOverrides
      .where('[incomeId+yearMonth]')
      .equals([incomeId, targetYearMonth])
      .first();

    if (existing && existing.id !== undefined) {
      await database.incomeOverrides.update(existing.id, {
        amount: patch.amount,
        payDate: resolvedDate,
        isConfirmed: patch.isConfirmed,
      });
    } else {
      await database.incomeOverrides.add({
        incomeId,
        yearMonth: targetYearMonth,
        amount: patch.amount,
        payDate: resolvedDate,
        isConfirmed: patch.isConfirmed,
        isReceived: false,
        reflectedInBalance: false,
      });
    }
  } else {
    await database.incomes.update(incomeId, {
      amount: patch.amount,
      payDay: patch.payDay,
      isConfirmed: patch.isConfirmed,
    });
    const futureOverrides = await database.incomeOverrides
      .where('incomeId')
      .equals(incomeId)
      .filter((ov) => ov.yearMonth >= targetYearMonth && !ov.isReceived)
      .toArray();
    for (const ov of futureOverrides) {
      if (ov.id !== undefined) {
        const { year: oy, month: om } = parseYearMonth(ov.yearMonth);
        await database.incomeOverrides.update(ov.id, {
          amount: patch.amount,
          payDate: resolveDayInMonth(oy, om, patch.payDay),
          isConfirmed: patch.isConfirmed,
        });
      }
    }
  }
}

export async function toggleIncomeReceived(
  incomeId: number,
  yearMonth: string,
  isReceived: boolean,
  reflectedInBalance: boolean,
  database: ShikinDatabase = db
) {
  const existing = await database.incomeOverrides
    .where('[incomeId+yearMonth]')
    .equals([incomeId, yearMonth])
    .first();

  if (existing && existing.id !== undefined) {
    await database.incomeOverrides.update(existing.id, {
      isReceived,
      reflectedInBalance: isReceived ? reflectedInBalance : false,
    });
  } else {
    await database.incomeOverrides.add({
      incomeId,
      yearMonth,
      isReceived,
      reflectedInBalance: isReceived ? reflectedInBalance : false,
    });
  }
}
