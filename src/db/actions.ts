import { db, ensureInitialSettings, type ShikinDatabase } from './database';
import { getNowISOJST, parseYearMonth, resolveDayInMonth } from '../logic/dateUtils';
import type {
  CardBill,
  CreditCard,
  FixedCost,
  IncomeSource,
  InstallmentPlan,
  ThemeMode,
} from '../types/models';

export async function updateBankBalance(
  amount: number,
  bankName?: string,
  database: ShikinDatabase = db
) {
  const current = await ensureInitialSettings(database);
  await database.settings.put({
    ...current,
    bankName: bankName ?? current.bankName,
    currentBalance: Math.round(amount),
    balanceUpdatedAt: getNowISOJST(),
    onboardingDismissed: true,
  });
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
  await database.transaction('rw', database.cards, database.cardBills, database.fixedCosts, async () => {
    await database.cards.delete(cardId);
    await database.cardBills.where('cardId').equals(cardId).delete();
    // 紐づいていた固定費のcardIdをクリア
    const linked = await database.fixedCosts.filter((f) => f.cardId === cardId).toArray();
    for (const fc of linked) {
      if (fc.id !== undefined) {
        await database.fixedCosts.update(fc.id, { cardId: null });
      }
    }
  });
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

/**
 * 固定費の編集：「今月のみ変更」または「今月以降すべて変更」
 */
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
    // 今月以降すべて変更：親レコードを更新し、対象月以降の未払いOverride金額・日付も同期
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
 * 給料の編集：「今月のみ変更」または「今月以降すべて変更」
 */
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
