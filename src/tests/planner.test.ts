import { it, expect, afterEach, vi } from 'vitest';
const cryptoModule = 'node:crypto';
import { calculateProjection, simulateCardPurchase } from '../logic/cashflow';
import { recommendPlan, diagnose, gaps, summarize } from '../logic/planner';
import { ShikinDatabase, DEFAULT_SETTINGS } from '../db/database';
import {
  applyDueEventsToBalance,
  saveCard,
  saveIncome,
  upsertCardBill,
  upsertMonthlyIncome,
  toggleCardBillPaid,
  updateBankBalance,
} from '../db/actions';
import { exportBackup, restoreBackup } from '../db/backup';
import type { AllFinancialData, CardBill, CreditCard } from '../types/models';
const today = '2026-12-21';
const data = (): AllFinancialData => ({
  settings: {
    ...DEFAULT_SETTINGS,
    currentBalance: 10000,
    balanceThrough: today,
    minReserveBalance: 2000,
  },
  cards: [],
  cardBills: [],
  installments: [],
  fixedCosts: [],
  fixedCostOverrides: [],
  incomeOverrides: [],
  incomes: [
    {
      id: 1,
      sourceName: '給料',
      frequency: 'monthly',
      payDay: 25,
      startDate: '2026-12-01',
      amount: 5000,
      isConfirmed: true,
    },
  ],
});
const card: CreditCard = {
  id: 1,
  name: 'カード',
  kind: 'credit',
  createdAt: today,
  closingDay: 31,
  paymentDay: 25,
  paymentMonthOffset: 1,
};
const bill: CardBill = {
  cardId: 1,
  yearMonth: '2026-12',
  paymentDate: '2026-12-25',
  amount: 11000,
  isPaid: false,
  isConfirmed: true,
  reflectedInBalance: false,
};
const project = (d: AllFinancialData) => calculateProjection(d, today, [], 11, null);
it('今すぐ・維持残高ぎりぎり・給料日・翌々月・期間外', () => {
  const d = data(),
    p = project(d);
  expect(diagnose(d, p).label).toBe('金額未登録');
  expect(diagnose(d, p, 5000).label).toBe('今すぐ購入可能');
  expect(diagnose(d, p, 8000).label).toBe('余裕が少ない');
  expect(diagnose(d, p, 11000).date).toBe('2026-12-25');
  expect(diagnose(d, p, 20000).date).toBe('2027-02-25');
  expect(diagnose(d, p, 70000).label).toContain('難しい');
});
it('同日入金の前の不足を捉え、給料後の直接払いと診断が一致する', () => {
  const d = data();
  d.cards = [{ ...card, inactive: true }];
  d.cardBills = [bill];
  const p = project(d),
    rows = summarize(p, d);
  expect(rows[0]).toMatchObject({
    end: 4000,
    low: -1000,
    below: bill.paymentDate,
    short: bill.paymentDate,
  });
  const a = diagnose(d, p, 1500);
  expect(a.date).toBe(bill.paymentDate);
  const r = simulateCardPurchase(
    d,
    { amount: 1500, installmentCount: 1, purchaseDate: a.date!, firstPaymentDate: a.date!, cardId: 0 },
    today,
    11
  );
  expect(r.afterBalanceAfterPayment).toBe(a.low);
});
it('未登録・概算・確定0円・停止・月別給与と期間', () => {
  const d = data();
  d.cards = [{ ...card }];
  expect(gaps(d, today)).toHaveLength(12);
  expect(diagnose(d, project(d), 1).label).toContain('保留');
  d.cardBills = [{ ...bill, amount: 0 }];
  expect(gaps(d, today, 1)).toHaveLength(0);
  d.cards[0].inactive = true;
  d.incomes[0].isConfirmed = false;
  expect(diagnose(d, project(d), 100).provisional).toBe(true);
  d.incomes[0].amountMode = 'per_month';
  d.incomes[0].endDate = '2027-01-24';
  expect(gaps(d, today)).toHaveLength(1);
  d.incomeOverrides = [
    { incomeId: 1, yearMonth: '2026-12', amount: 0, isReceived: false, reflectedInBalance: false },
  ];
  expect(gaps(d, today)).toHaveLength(0);
});
it('年をまたいで分割が終わり、最終回の端数だけを計上', () => {
  const d = data();
  d.installments = [
    {
      id: 1,
      productName: '時計',
      providerName: '店',
      startYearMonth: '2026-12',
      monthlyAmount: 1500,
      totalAmount: 2800,
      paymentDay: 27,
      totalCount: 2,
      paidCount: 0,
    },
  ];
  for (const n of [3, 6, 12]) {
    const rows = summarize(project(d), d, n);
    expect(rows).toHaveLength(n);
    expect(rows[1]).toMatchObject({ month: '2027-01', expense: 1300 });
    expect(rows[2]).toMatchObject({ expense: 0, reduction: 1500 });
  }
});
const db = new ShikinDatabase('planner-tests');
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await db.delete();
});
it('過去の請求を一度だけ反映し訂正・取消・手動調整後の反映済み登録に対応', async () => {
  await db.open();
  await db.settings.put(data().settings);
  await saveCard({ ...card, id: undefined }, db);
  const past = { ...bill, paymentDate: '2026-12-15', amount: 300, isConfirmed: false };
  const id = await upsertCardBill(past, db, 'apply');
  await upsertCardBill(past, db, 'apply');
  expect((await db.settings.get('main'))?.currentBalance).toBe(9700);
  await upsertCardBill(
    { ...past, id, amount: 400, isConfirmed: true, isPaid: true, reflectedInBalance: true },
    db
  );
  expect((await db.settings.get('main'))?.currentBalance).toBe(9600);
  await toggleCardBillPaid(id, false, false, db);
  await applyDueEventsToBalance(today, db);
  expect((await db.settings.get('main'))?.currentBalance).toBe(10000);
  await updateBankBalance(9000, undefined, db, { today });
  await upsertCardBill({ ...past, yearMonth: '2026-11', paymentDate: '2026-11-15' }, db, 'included');
  expect((await db.settings.get('main'))?.currentBalance).toBe(9000);
});
it('過去の月別給与・欲しいもの・画像の復元、破損ファイルと容量エラーからの保護', async () => {
  vi.stubGlobal('crypto', (await import(cryptoModule)).webcrypto);
  vi.stubGlobal(
    'Image',
    class {
      decode() {
        return Promise.resolve();
      }
    }
  );
  await db.open();
  await db.settings.put({ ...data().settings, wishes: [{ id: 'a', name: '時計', purchased: false }] });
  const id = await saveIncome({ ...data().incomes[0], amountMode: 'per_month', payDay: 15 }, db);
  await upsertMonthlyIncome(
    id,
    '2026-12',
    {
      amount: 500,
      payDate: '2026-12-15',
      isReceived: false,
      reflectedInBalance: false,
      isConfirmed: false,
    },
    db,
    'apply'
  );
  localStorage.setItem('shikin-icon-1', 'data:image/png;base64,AAAA');
  const { text } = await exportBackup(db);
  await db.settings.update('main', { currentBalance: 42, wishes: [] });
  localStorage.clear();
  await expect(restoreBackup(text.replace('時計', '時計2'), db)).rejects.toThrow();
  expect((await db.settings.get('main'))?.currentBalance).toBe(42);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw Error('quota');
  });
  await expect(restoreBackup(text, db)).rejects.toThrow();
  expect((await db.settings.get('main'))?.currentBalance).toBe(42);
  await restoreBackup(text, db);
  await applyDueEventsToBalance(today, db);
  expect(await db.settings.get('main')).toMatchObject({
    currentBalance: 10500,
    wishes: [{ name: '時計' }],
  });
  expect(localStorage.getItem('shikin-icon-1')).toContain('AAAA');
});

it('手数料込み分割の初回と最終回までの最小値が試算に一致', () => {
  const d = data();
  const a = recommendPlan(d, today, 18300, 3, 0);
  if (!a || a.hold) throw Error('no recommendation');
  expect(a.date).toBe('2026-12-25');
  const r = simulateCardPurchase(
    d,
    {
      amount: 18300,
      installmentCount: 3,
      purchaseDate: a.date,
      firstPaymentDate: a.firstPaymentDate,
      cardId: 0,
    },
    today,
    11
  );
  expect(r.scheduledPaymentDates[2].date).toBe('2027-02-25');
  expect(
    Math.min(...r.afterProjection.events.filter((e) => e.date >= a.date).map((e) => e.balanceAfter))
  ).toBe(a.low);
  d.cards = [{ ...card }];
  expect(recommendPlan(d, today, 18300, 3, 1)?.hold).toBe(true);
});
