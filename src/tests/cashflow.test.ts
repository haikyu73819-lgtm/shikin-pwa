import { describe, expect, it } from 'vitest';
import {
  calculateProjection,
  generateCashflowEvents,
  getInstallmentMetrics,
  simulateCardPurchase,
} from '../logic/cashflow';
import {
  addMonths,
  estimateFirstPaymentDate,
  resolveDayInMonth,
} from '../logic/dateUtils';
import { DEFAULT_SETTINGS, ShikinDatabase, ensureInitialSettings } from '../db/database';
import {
  editFixedCostWithScope,
  saveCard,
  saveFixedCost,
  saveIncome,
  updateBankBalance,
  upsertCardBill,
} from '../db/actions';
import type { AllFinancialData } from '../types/models';

function createEmptyData(currentBalance: number | null = 50000): AllFinancialData {
  return {
    settings: {
      ...DEFAULT_SETTINGS,
      currentBalance,
      minReserveBalance: 0,
    },
    cards: [],
    cardBills: [],
    installments: [],
    fixedCosts: [],
    fixedCostOverrides: [],
    incomes: [],
    incomeOverrides: [],
  };
}

describe('資金管理ロジック：残高計算・警告・二重計上防止・シミュレーション', () => {
  it('1. 給料日前の残高不足：月末残高がプラスでも途中でマイナスになる場合は警告する（同日は出金優先）', () => {
    const data = createEmptyData(30000);
    data.cards.push({
      id: 1,
      name: 'PayPayカード（VISA）',
      kind: 'credit',
      closingDay: 31,
      paymentDay: 20,
      paymentMonthOffset: 1,
      createdAt: '2026-12-01T00:00:00Z',
    });
    data.cardBills.push({
      id: 10,
      cardId: 1,
      yearMonth: '2026-12',
      amount: 45000,
      paymentDate: '2026-12-20',
      isConfirmed: true,
      isPaid: false,
      reflectedInBalance: false,
    });
    // 給料日は同日20日だが、安全側に出金を先に計算するため残高不足が検知される
    data.incomes.push({
      id: 100,
      sourceName: 'アルバイトの給料',
      amount: 80000,
      payDay: 20,
      frequency: 'monthly',
      startDate: '2026-12-01',
      isConfirmed: true,
    });

    const proj = calculateProjection(data, '2026-12-08');
    expect(proj.monthEndBalance).toBe(65000); // 月末残高はプラス
    expect(proj.firstShortfall).not.toBeNull();
    expect(proj.firstShortfall?.date).toBe('2026-12-20');
    expect(proj.firstShortfall?.shortfallAmount).toBe(15000);
    expect(proj.firstShortfall?.requiredDeposit).toBe(15000);
    expect(proj.firstShortfall?.causeEvent.title).toBe('PayPayカード（VISA）');
    // 途中で不足するため、次の給料日まで自由に使える金額は0円
    expect(proj.spendable.untilNextPayday).toBe(0);
  });

  it('2. 固定費の翌月への反映と「今月のみ変更」/「今月以降すべて変更」', async () => {
    const testDb = new ShikinDatabase(`TestDB_Fixed_${Date.now()}`);
    await ensureInitialSettings(testDb);
    const fcId = await saveFixedCost(
      {
        name: 'ジム会費',
        amount: 7000,
        paymentDay: 27,
        paymentMethod: 'bank',
        frequency: 'monthly',
        startDate: '2026-12-01',
        isConfirmed: true,
      },
      testDb
    );

    // 今月のみ変更（2026-12を8000円に変更）
    await editFixedCostWithScope(
      fcId,
      '2026-12',
      'this_month_only',
      { amount: 8000, paymentDay: 27, isConfirmed: true },
      testDb
    );

    const data: AllFinancialData = {
      settings: (await testDb.settings.get('main'))!,
      cards: await testDb.cards.toArray(),
      cardBills: await testDb.cardBills.toArray(),
      installments: await testDb.installments.toArray(),
      fixedCosts: await testDb.fixedCosts.toArray(),
      fixedCostOverrides: await testDb.fixedCostOverrides.toArray(),
      incomes: await testDb.incomes.toArray(),
      incomeOverrides: await testDb.incomeOverrides.toArray(),
    };

    const events = generateCashflowEvents(data, '2026-12', 2);
    const dec = events.find((e) => e.yearMonth === '2026-12' && e.sourceId === fcId);
    const jan = events.find((e) => e.yearMonth === '2027-01' && e.sourceId === fcId);

    expect(dec?.amount).toBe(8000);
    expect(jan?.amount).toBe(7000); // 翌月は元の7000円が自動反映

    // 今月以降すべて変更（2027-01以降を9000円に変更）
    await editFixedCostWithScope(
      fcId,
      '2027-01',
      'this_and_future',
      { amount: 9000, paymentDay: 27, isConfirmed: true },
      testDb
    );

    const updatedData: AllFinancialData = {
      ...data,
      fixedCosts: await testDb.fixedCosts.toArray(),
      fixedCostOverrides: await testDb.fixedCostOverrides.toArray(),
    };
    const eventsAfter = generateCashflowEvents(updatedData, '2026-12', 3);
    expect(eventsAfter.find((e) => e.yearMonth === '2026-12')?.amount).toBe(8000);
    expect(eventsAfter.find((e) => e.yearMonth === '2027-01')?.amount).toBe(9000);
    expect(eventsAfter.find((e) => e.yearMonth === '2027-02')?.amount).toBe(9000);

    await testDb.delete();
  });

  it('3. 請求額の変更と確定・概算の切り替え', async () => {
    const testDb = new ShikinDatabase(`TestDB_Bill_${Date.now()}`);
    await ensureInitialSettings(testDb);
    const cardId = await saveCard(
      {
        name: 'ヨドバシのクレジットカード',
        kind: 'credit',
        closingDay: 31,
        paymentDay: 27,
        paymentMonthOffset: 1,
      },
      testDb
    );

    await upsertCardBill(
      {
        cardId,
        yearMonth: '2026-12',
        amount: 20000,
        paymentDate: '2026-12-27',
        isConfirmed: false,
        isPaid: false,
        reflectedInBalance: false,
      },
      testDb
    );

    // 請求額を確定金額へ更新
    await upsertCardBill(
      {
        cardId,
        yearMonth: '2026-12',
        amount: 24500,
        paymentDate: '2026-12-27',
        isConfirmed: true,
        isPaid: false,
        reflectedInBalance: false,
      },
      testDb
    );

    const bills = await testDb.cardBills.toArray();
    expect(bills).toHaveLength(1);
    expect(bills[0].amount).toBe(24500);
    expect(bills[0].isConfirmed).toBe(true);
    await testDb.delete();
  });

  it('4. 分割払いの自動計算・完済後の自動終了・ペイディ合計請求との二重計上防止', () => {
    const data = createEmptyData(100000);
    data.installments.push({
      id: 1,
      productName: 'iPhone 分割払い',
      providerName: 'ペイディあと払いプランApple専用',
      totalAmount: 120000,
      monthlyAmount: 5000,
      startYearMonth: '2025-01',
      paymentDay: 10,
      totalCount: 24,
      paidCount: 23, // 残り1回（2026-12が最終回）
    });

    const metrics = getInstallmentMetrics(data.installments[0]);
    expect(metrics.remainingCount).toBe(1);
    expect(metrics.remainingAmount).toBe(5000);
    expect(metrics.endYearMonth).toBe('2026-12');
    expect(metrics.isCompleted).toBe(false);

    // 2026-12は予定に含まれ、2027-01（完済後）は予定が生成されない
    const events = generateCashflowEvents(data, '2026-12', 2);
    expect(events.filter((e) => e.sourceType === 'installment')).toHaveLength(1);
    expect(events[0].yearMonth).toBe('2026-12');

    // ペイディ合計請求（分割払い込み）を登録すると、分割払いは二重計上防止で affectsBalance=false になる
    data.cards.push({
      id: 2,
      name: 'ペイディ',
      kind: 'paidy',
      closingDay: 31,
      paymentDay: 10,
      paymentMonthOffset: 1,
      createdAt: '2026-12-01T00:00:00Z',
    });
    data.cardBills.push({
      id: 20,
      cardId: 2,
      yearMonth: '2026-12',
      amount: 12000, // 5000円のiPhone分割を含む合計
      paymentDate: '2026-12-10',
      isConfirmed: true,
      isPaid: false,
      reflectedInBalance: false,
      includesInstallments: true,
    });

    const proj = calculateProjection(data, '2026-12-08');
    // 100000 - 12000 = 88000（5000円が二重に引かれないこと）
    expect(proj.monthEndBalance).toBe(88000);

    // 完済（paidCount === totalCount）後は予定を生成しない
    data.installments[0].paidCount = 24;
    const completedMetrics = getInstallmentMetrics(data.installments[0]);
    expect(completedMetrics.isCompleted).toBe(true);
    expect(completedMetrics.remainingAmount).toBe(0);
    const eventsCompleted = generateCashflowEvents(data, '2026-12', 2);
    expect(eventsCompleted.filter((e) => e.sourceType === 'installment')).toHaveLength(0);
  });

  it('5. 支払い済み項目（口座残高反映済み）の二重計上防止', () => {
    const data = createEmptyData(50000);
    data.cards.push({
      id: 1,
      name: 'PayPayカード（VISA）',
      kind: 'credit',
      closingDay: 31,
      paymentDay: 10,
      paymentMonthOffset: 1,
      createdAt: '2026-12-01T00:00:00Z',
    });
    data.cardBills.push({
      id: 11,
      cardId: 1,
      yearMonth: '2026-12',
      amount: 20000,
      paymentDate: '2026-12-10',
      isConfirmed: true,
      isPaid: true,
      reflectedInBalance: true, // すでに口座残高50000円に反映済み
    });

    const proj = calculateProjection(data, '2026-12-08');
    // 二重に引かれず50000円のまま
    expect(proj.monthEndBalance).toBe(50000);
  });

  it('6. カード経由の固定費の二重計上防止', () => {
    const data = createEmptyData(60000);
    data.cards.push({
      id: 1,
      name: 'PayPayカード（VISA）',
      kind: 'credit',
      closingDay: 31,
      paymentDay: 27,
      paymentMonthOffset: 1,
      createdAt: '2026-12-01T00:00:00Z',
    });
    data.cardBills.push({
      id: 12,
      cardId: 1,
      yearMonth: '2026-12',
      amount: 15000,
      paymentDate: '2026-12-27',
      isConfirmed: true,
      isPaid: false,
      reflectedInBalance: false,
    });
    // povoをカード経由の固定費として登録
    data.fixedCosts.push({
      id: 50,
      name: 'povo',
      amount: 2700,
      paymentDay: 15,
      paymentMethod: 'card',
      cardId: 1,
      frequency: 'monthly',
      startDate: '2026-12-01',
      isConfirmed: true,
    });

    const proj = calculateProjection(data, '2026-12-08');
    // カード請求15000円のみ引かれ、povoの2700円は銀行から二重計上されない
    expect(proj.monthEndBalance).toBe(45000);
    const povoEvent = proj.events.find((e) => e.title === 'povo');
    expect(povoEvent?.affectsBalance).toBe(false);
    expect(povoEvent?.excludedReason).toContain('二重計上防止');
  });

  it('7. 月末・2月（うるう年含む）・年末の日付処理', () => {
    expect(resolveDayInMonth(2026, 2, 31)).toBe('2026-02-28');
    expect(resolveDayInMonth(2028, 2, 31)).toBe('2028-02-29'); // うるう年
    expect(resolveDayInMonth(2026, 4, 31)).toBe('2026-04-30');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    // 12月の締め日超過購入が翌々月引き落としになるケース
    expect(estimateFirstPaymentDate('2026-12-20', 15, 10, 1)).toBe('2027-02-10');
  });

  it('8. シミュレーションが実際のデータに影響しないこと＆分割手数料概算フラグ', () => {
    const data = createEmptyData(40000);
    data.cards.push({
      id: 1,
      name: 'PayPayカード（VISA）',
      kind: 'credit',
      closingDay: 31,
      paymentDay: 27,
      paymentMonthOffset: 1,
      createdAt: '2026-12-01T00:00:00Z',
    });
    data.cardBills.push({
      id: 15,
      cardId: 1,
      yearMonth: '2027-01',
      amount: 10000,
      paymentDate: '2027-01-27',
      isConfirmed: true,
      isPaid: false,
      reflectedInBalance: false,
    });

    const snapshotBefore = JSON.stringify(data);

    const sim = simulateCardPurchase(
      data,
      {
        cardId: 1,
        amount: 60000,
        purchaseDate: '2026-12-10',
        installmentCount: 3,
        firstPaymentDate: '2027-01-27',
      },
      '2026-12-08'
    );

    expect(sim.beforeBillAmount).toBe(10000);
    expect(sim.afterBillAmount).toBe(30000); // 10000 + 20000
    expect(sim.isInstallmentEstimate).toBe(true);
    expect(sim.hasShortfall).toBe(true); // 40000 - (10000+20000) - 20000 - 20000 < 0
    // 実データは1ビットも変更されていないこと
    expect(JSON.stringify(data)).toBe(snapshotBefore);
  });

  it('9. アプリ再起動後のIndexedDBデータ保持と初回起動時に架空データが入らないこと', async () => {
    const dbName = `TestDB_Persist_${Date.now()}`;
    const db1 = new ShikinDatabase(dbName);
    const initial = await ensureInitialSettings(db1);

    // 初回起動時：架空の残高や支払日は登録されていないこと
    expect(initial.currentBalance).toBeNull();
    expect(await db1.cards.count()).toBe(0);
    expect(await db1.fixedCosts.count()).toBe(0);
    expect(await db1.incomes.count()).toBe(0);

    // ユーザーが自分でデータを登録
    await updateBankBalance(123456, '七十七銀行', db1);
    await saveIncome(
      {
        sourceName: 'アルバイトA',
        amount: 65000,
        payDay: 25,
        frequency: 'monthly',
        startDate: '2026-12-01',
        isConfirmed: false,
      },
      db1
    );
    db1.close();

    // アプリ再起動を模擬（新しいインスタンスで同じDBを開く）
    const db2 = new ShikinDatabase(dbName);
    const settingsAfter = await db2.settings.get('main');
    const incomesAfter = await db2.incomes.toArray();

    expect(settingsAfter?.currentBalance).toBe(123456);
    expect(settingsAfter?.bankName).toBe('七十七銀行');
    expect(incomesAfter).toHaveLength(1);
    expect(incomesAfter[0].sourceName).toBe('アルバイトA');

    await db2.delete();
  });
});
