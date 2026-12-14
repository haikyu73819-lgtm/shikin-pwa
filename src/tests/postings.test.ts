import { it, expect, afterEach } from 'vitest';
import { DEFAULT_SETTINGS, ShikinDatabase } from '../db/database';
import {
  applyDueEventsToBalance as apply,
  updateBankBalance,
  saveCard,
  saveInstallment,
  upsertCardBill,
  toggleCardBillPaid,
  saveIncome,
  upsertMonthlyIncome,
  deleteIncome,
  deleteCardBill,
  saveFixedCost,
  toggleFixedCostSkipped,
  editFixedCostWithScope,
  deleteFixedCost,
} from '../db/actions';

const db = new ShikinDatabase('posting-test');
const balance = async () => (await db.settings.get('main'))?.currentBalance;
const seed = () =>
  db.settings.put({
    ...DEFAULT_SETTINGS,
    currentBalance: 10000,
    balanceUpdatedAt: '2026-01-01T00:00:00Z',
  });
afterEach(async () => {
  await db.delete();
});

it('長期未起動・同時起動・概算給与の訂正と再読込', async () => {
  await db.open();
  await seed();
  const id = await saveIncome(
    {
      sourceName: '給与',
      amount: 100,
      payDay: 2,
      frequency: 'monthly',
      startDate: '2026-01-01',
      isConfirmed: false,
    },
    db
  );
  await Promise.all([apply('2026-06-04', db), apply('2026-06-04', db)]);
  expect(await balance()).toBe(10600);
  const entry = {
    amount: 300,
    payDate: '2026-02-02',
    isReceived: true,
    reflectedInBalance: true,
    isConfirmed: true,
  };
  await upsertMonthlyIncome(id, '2026-02', entry, db);
  await upsertMonthlyIncome(id, '2026-02', entry, db);
  db.close();
  await db.open();
  expect(await balance()).toBe(10800);
  await deleteIncome(id, db);
  expect(await db.incomeOverrides.count()).toBe(0);
  expect(await balance()).toBe(10800);
});
it('請求差額・取消・再反映と手動調整の境界', async () => {
  await db.open();
  await seed();
  const cardId = await saveCard(
    { name: 'カード', kind: 'credit', closingDay: 31, paymentDay: 3, paymentMonthOffset: 1 },
    db
  );
  const bill = {
    cardId,
    amount: 500,
    paymentDate: '2026-01-03',
    yearMonth: '2026-01',
    isPaid: false,
    isConfirmed: false,
    reflectedInBalance: false,
  };
  const id = await upsertCardBill(bill, db);
  await apply('2026-01-03', db);
  const paid = { ...bill, id, amount: 800, isConfirmed: true, isPaid: true, reflectedInBalance: true };
  await upsertCardBill(paid, db);
  expect(await balance()).toBe(9200);
  await toggleCardBillPaid(id, false, false, db);
  await apply('2026-12-14', db);
  expect(await balance()).toBe(10000);
  await toggleCardBillPaid(id, true, true, db);
  expect(await balance()).toBe(9200);
  await updateBankBalance(2000, undefined, db);
  await upsertCardBill({ ...paid, amount: 900 }, db);
  expect(await balance()).toBe(2000);
  await deleteCardBill(id, db);
  expect(await db.cardBills.count()).toBe(0);
});
it('固定費の反映後に月別変更とスキップを実行', async () => {
  await db.open();
  await seed();
  const id = await saveFixedCost(
    {
      name: '通信費',
      paymentMethod: 'bank',
      paymentDay: 2,
      frequency: 'monthly',
      startDate: '2026-01-01',
      amount: 500,
      isConfirmed: false,
    },
    db
  );
  await apply('2026-01-02', db);
  await editFixedCostWithScope(
    id,
    '2026-01',
    'this_month_only',
    { amount: 700, paymentDay: 2, isConfirmed: true },
    db
  );
  expect(await balance()).toBe(9300);
  await toggleFixedCostSkipped(id, '2026-01', true, db);
  expect(await balance()).toBe(10000);
  await deleteFixedCost(id, db);
  expect(await db.fixedCostOverrides.count()).toBe(0);
});

it('分割の自動引落後に届いたペイディ合算請求の重複を除く', async () => {
  await db.open();
  await seed();
  const cardId = await saveCard(
    { name: 'ペイディ', kind: 'paidy', closingDay: 31, paymentDay: 3, paymentMonthOffset: 1 },
    db
  );
  await saveInstallment(
    {
      providerName: 'ペイディ',
      productName: '端末',
      totalAmount: 1000,
      monthlyAmount: 500,
      totalCount: 2,
      paidCount: 0,
      paymentDay: 3,
      startYearMonth: '2026-01',
    },
    db
  );
  await apply('2026-01-03', db);
  expect(await balance()).toBe(9500);
  const id = await upsertCardBill(
    {
      cardId,
      amount: 800,
      paymentDate: '2026-01-03',
      yearMonth: '2026-01',
      includesInstallments: true,
      isPaid: false,
      isConfirmed: true,
      reflectedInBalance: false,
    },
    db
  );
  await apply('2026-01-03', db);
  expect(await balance()).toBe(9200);
  await toggleCardBillPaid(id, false, false, db);
  expect(await balance()).toBe(9500);
  await toggleCardBillPaid(id, true, true, db);
  expect(await balance()).toBe(9200);
});

it('手動調整した当日に旧データを未払いに戻しても自動で再引落ししない', async () => {
  await db.open();
  await seed();
  const cardId = await saveCard(
    { name: 'カード', kind: 'credit', closingDay: 31, paymentDay: 3, paymentMonthOffset: 1 },
    db
  );
  const id = await upsertCardBill(
    {
      cardId,
      amount: 800,
      paymentDate: '2026-01-03',
      yearMonth: '2026-01',
      isPaid: false,
      isConfirmed: true,
      reflectedInBalance: false,
    },
    db
  );
  await updateBankBalance(1500, undefined, db, { today: '2026-01-03' });
  await toggleCardBillPaid(id, false, false, db);
  expect((await apply('2026-01-03', db)).appliedEvents).toHaveLength(0);
  await toggleCardBillPaid(id, true, true, db);
  expect(await balance()).toBe(1500);
});
