import { db, ensureInitialSettings, type ShikinDatabase } from './database';
import { findDueEventsForAutoReflect, generateCashflowEvents } from '../logic/cashflow';
import {
  addMonths,
  getNowISOJST,
  getTodayJST,
  isoToDateJST,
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
  const [cards, cardBills, installments, fixedCosts, fixedCostOverrides, incomes, incomeOverrides] =
    await Promise.all([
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
        postings: {},
        history: [
          ...(current.history ?? []),
          {
            date: today,
            title: '手動調整',
            delta: Math.round(amount) - (current.currentBalance ?? 0),
            balance: Math.round(amount),
          },
        ].slice(-100),
        bankName: bankName ?? current.bankName,
        currentBalance: Math.round(amount),
        balanceUpdatedAt: getNowISOJST(),
        balanceThrough: today,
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
    amount: number;
    date: string;
    isConfirmed: boolean;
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
        amount: ev.amount,
        isConfirmed: ev.isConfirmed,
        paymentDate: ev.date,
        isPaid: true,
        reflectedInBalance: true,
      });
    } else {
      await database.fixedCostOverrides.add({
        amount: ev.amount,
        isConfirmed: ev.isConfirmed,
        paymentDate: ev.date,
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
        amount: ev.amount,
        isConfirmed: ev.isConfirmed,
        payDate: ev.date,
        isReceived: true,
        reflectedInBalance: true,
      });
    } else {
      await database.incomeOverrides.add({
        amount: ev.amount,
        isConfirmed: ev.isConfirmed,
        payDate: ev.date,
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

      const postings = { ...allData.settings.postings };
      const history = [...(allData.settings.history ?? [])];
      let delta = 0;
      for (const ev of dueEvents) {
        const signed = ev.type === 'income' ? ev.amount : -ev.amount;
        delta += signed;
        postings[ev.uid] = { date: ev.date, month: ev.yearMonth, title: ev.title, signed, held: false };
        history.push({
          date: ev.date,
          title: ev.title + (ev.isConfirmed ? '' : '（概算）'),
          delta: signed,
          balance: allData.settings.currentBalance + delta,
        });
        await markEventReflectedInTx(ev, database);
      }

      // A Paidy aggregate may arrive after the individual installment was posted.
      // Reconcile the component in the same transaction as the aggregate.
      const aggregates = dueEvents.filter(
        (e) =>
          e.category === 'paidy' &&
          allData.cardBills.some((b) => b.id === e.sourceId && b.includesInstallments)
      );
      for (const aggregate of aggregates) {
        const components = generateCashflowEvents(
          { ...allData, installments: allData.installments.map((p) => ({ ...p, paidCount: 0 })) },
          aggregate.yearMonth,
          1
        ).filter((e) => e.sourceType === 'installment' && !e.affectsBalance);
        for (const component of components) {
          const previous = postings[component.uid];
          if (previous?.signed) {
            delta -= previous.signed;
            history.push({
              date: aggregate.date,
              title: component.title + ' 合算請求への振替',
              delta: -previous.signed,
              balance: allData.settings.currentBalance + delta,
            });
            postings[component.uid] = { ...previous, signed: 0 };
          }
          await markEventReflectedInTx(component, database);
        }
      }
      const newBalance = allData.settings.currentBalance + delta;
      await database.settings.put({
        ...allData.settings,
        currentBalance: newBalance,
        postings,
        history: history.slice(-100),
        balanceUpdatedAt: getNowISOJST(),
        balanceThrough: today,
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
  await database.transaction('rw', database.settings, async () => {
    await ensureInitialSettings(database);
    await database.settings.update('main', patch);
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
      inactive: card.inactive,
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
    const linked = await database.fixedCosts.filter((f) => f.cardId === cardId).toArray();
    for (const fc of linked) {
      if (fc.id !== undefined) {
        await database.fixedCosts.update(fc.id, { cardId: null });
      }
    }
  });
}

export type PastChoice = 'included' | 'apply';
// Called inside withPostingAdjustment. A new zero posting lets the existing
// reconciliation pass apply just the outstanding amount, including Paidy offsets.
async function recordPast(database: ShikinDatabase, month: string, uid: string, choice?: PastChoice) {
  if (!choice) return;
  const data = await loadAllData(database);
  const { settings } = data;
  const event = generateCashflowEvents(data, month, 1).find((e) => e.uid === uid);
  if (
    !event ||
    !event.affectsBalance ||
    settings.currentBalance === null ||
    event.reflectedInBalance ||
    settings.postings?.[uid]
  )
    return;
  await markEventReflectedInTx(event, database);
  if (choice === 'apply') {
    const postings = {
      ...settings.postings,
      [uid]: { month, date: event.date, title: event.title, signed: 0, held: false },
    };
    await database.settings.update('main', { postings });
  }
}

export async function upsertCardBill(
  bill: CardBill,
  database: ShikinDatabase = db,
  past?: PastChoice
): Promise<number> {
  return withPostingAdjustment(database, async () => {
    const old = await database.cardBills
      .where('[cardId+yearMonth]')
      .equals([bill.cardId, bill.yearMonth])
      .first();
    if (old && bill.id != null && old.id !== bill.id) throw Error('請求が重複しています');
    if (old && past && old.reflectedInBalance) return old.id!;
    if (old?.id && bill.id === undefined && old.reflectedInBalance && !bill.isPaid && !past) {
      // Concurrent form saves must never undo a posting made by another tab.
      // Explicit edits carry the existing ID.
      bill = { ...bill, isPaid: old.isPaid, reflectedInBalance: true };
    }
    const id = await database.cardBills.put({ ...old, ...bill, id: old?.id ?? bill.id });
    await recordPast(database, bill.yearMonth, 'cardBill-' + id, past);
    return id;
  });
}

export async function toggleCardBillPaid(
  billId: number,
  isPaid: boolean,
  reflectedInBalance: boolean,
  database: ShikinDatabase = db
) {
  return withPostingAdjustment(database, async () => {
    await database.cardBills.update(billId, {
      isPaid,
      reflectedInBalance: isPaid ? reflectedInBalance : false,
    });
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
  return withPostingAdjustment(database, async () => {
    if (plan.id !== undefined) {
      await database.installments.put(plan);
      return plan.id;
    }
    return database.installments.add(plan);
  });
}

export async function updateInstallmentPaidCount(
  planId: number,
  paidCount: number,
  database: ShikinDatabase = db
) {
  return withPostingAdjustment(database, async () => {
    const plan = await database.installments.get(planId);
    if (!plan) return;
    const clamped = Math.max(0, Math.min(plan.totalCount, paidCount));
    await database.installments.update(planId, { paidCount: clamped });
  });
}

export async function deleteInstallment(planId: number, database: ShikinDatabase = db) {
  await database.installments.delete(planId);
}

// --- 固定費 ---
export async function saveFixedCost(
  fc: FixedCost,
  database: ShikinDatabase = db,
  past?: PastChoice
): Promise<number> {
  return withPostingAdjustment(database, async () => {
    if (fc.id !== undefined) {
      await database.fixedCosts.put(fc);
      return fc.id;
    }
    const id = await database.fixedCosts.add(fc);
    const month = toYearMonth(fc.startDate);
    await recordPast(database, month, 'fixedCost-' + id + '-' + month, past);
    return id;
  });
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
  return withPostingAdjustment(database, async () => {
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
  });
}

export async function toggleFixedCostSkipped(
  fixedCostId: number,
  yearMonth: string,
  isSkipped: boolean,
  database: ShikinDatabase = db
) {
  return withPostingAdjustment(database, async () => {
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
  });
}

export async function toggleFixedCostPaid(
  fixedCostId: number,
  yearMonth: string,
  isPaid: boolean,
  reflectedInBalance: boolean,
  database: ShikinDatabase = db
) {
  return withPostingAdjustment(database, async () => {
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
  });
}

// --- アルバイト給料・臨時収入 ---
export async function saveIncome(
  inc: IncomeSource,
  database: ShikinDatabase = db,
  past?: PastChoice
): Promise<number> {
  return withPostingAdjustment(database, async () => {
    if (inc.id !== undefined) {
      await database.incomes.put(inc);
      return inc.id;
    }
    const id = await database.incomes.add(inc);
    const month = toYearMonth(inc.startDate);
    await recordPast(database, month, 'income-' + id + '-' + month, past);
    return id;
  });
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
  database: ShikinDatabase = db,
  past?: PastChoice
) {
  return withPostingAdjustment(database, async () => {
    const existing = await database.incomeOverrides
      .where('[incomeId+yearMonth]')
      .equals([incomeId, yearMonth])
      .first();

    if (existing?.reflectedInBalance && past) return;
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
    await recordPast(database, yearMonth, 'income-' + incomeId + '-' + yearMonth, past);
  });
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
  return withPostingAdjustment(database, async () => {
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
  });
}

export async function toggleIncomeReceived(
  incomeId: number,
  yearMonth: string,
  isReceived: boolean,
  reflectedInBalance: boolean,
  database: ShikinDatabase = db
) {
  return withPostingAdjustment(database, async () => {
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
  });
}

/** Explicit edits and their signed corrections commit together. Manual balances
 * supersede old postings. Never infer a past debit from a legacy paid flag. */
async function withPostingAdjustment<T>(database: ShikinDatabase, change: () => Promise<T>): Promise<T> {
  return database.transaction('rw', database.tables, async () => {
    // A paid flag from a manual reconciliation has no known delta. If a user
    // clears it on that day, keep it pending instead of re-debiting the account.
    const before = await database.settings.get('main');
    const cutoff = before?.balanceThrough ?? isoToDateJST(before?.balanceUpdatedAt ?? null);
    const protectedEvents =
      cutoff && before?.currentBalance != null
        ? generateCashflowEvents(await loadAllData(database), toYearMonth(cutoff), 1).filter(
            (e) => e.date === cutoff && e.reflectedInBalance && !before.postings?.[e.uid]
          )
        : [];
    const result = await change();
    const settings = await database.settings.get('main');
    if (!settings || settings.currentBalance === null || (!settings.postings && !protectedEvents.length))
      return result;
    const data = await loadAllData(database);
    const postings = settings.postings ?? {};
    const history = settings.history ?? [];
    let balance = settings.currentBalance;
    let changed = false;
    if (cutoff && protectedEvents.length) {
      const current = generateCashflowEvents(data, toYearMonth(cutoff), 1);
      for (const old of protectedEvents) {
        if (current.some((e) => e.uid === old.uid && e.date === cutoff && e.affectsBalance)) {
          postings[old.uid] = {
            month: old.yearMonth,
            date: old.date,
            title: old.title,
            signed: 0,
            held: true,
            manual: true,
          };
          changed = true;
        }
      }
    }
    // Include completed plans for corrections without exposing them as new forecasts.
    const plans = data.installments;
    data.installments = plans.map((p) => ({ ...p, paidCount: 0 }));
    const months = new Set(Object.values(postings).map((p) => p.month));
    for (const month of months) {
      const events = generateCashflowEvents(data, month, 1);
      for (const [uid, entry] of Object.entries(postings)) {
        if (entry.month !== month) continue;
        const event = events.find((e) => e.uid === uid);
        const skipped = data.fixedCostOverrides.some(
          (o) => o.isSkipped && uid === 'fixedCost-' + o.fixedCostId + '-' + o.yearMonth
        );
        if (!event && !skipped) continue;
        const reflected =
          event?.sourceType === 'installment'
            ? (plans.find((p) => p.id === event.sourceId)?.paidCount ?? 0) >=
              (event.installmentIndex ?? 1)
            : event?.isCompleted && event.reflectedInBalance;
        const covered =
          event?.sourceType === 'installment' &&
          !event.affectsBalance &&
          data.cardBills.some(
            (b) =>
              b.yearMonth === month &&
              b.includesInstallments &&
              b.isPaid &&
              b.reflectedInBalance &&
              data.cards.some((c) => c.id === b.cardId && c.kind === 'paidy')
          );
        if (entry.manual) {
          if (reflected || skipped || event?.date !== entry.date) {
            delete postings[uid];
            changed = true;
          }
          continue;
        }
        const signed =
          event && reflected && !covered ? (event.type === 'income' ? event.amount : -event.amount) : 0;
        const delta = signed - entry.signed;
        if (!delta && entry.held === !reflected) continue;
        balance += delta;
        history.push({
          date: getTodayJST(),
          title: entry.title + (!reflected ? ' 取消' : entry.held ? ' 再反映' : ' 差額'),
          delta,
          balance,
        });
        if (skipped) delete postings[uid];
        else postings[uid] = { ...entry, signed, held: !reflected };
        changed = true;
      }
    }
    if (changed)
      await database.settings.update('main', {
        postings,
        currentBalance: balance,
        history: history.slice(-100),
      });
    return result;
  });
}
