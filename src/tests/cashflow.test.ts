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
  applyDueEventsToBalance,
  editFixedCostWithScope,
  saveCard,
  saveFixedCost,
  saveIncome,
  toggleFixedCostSkipped,
  updateBankBalance,
  upsertCardBill,
  upsertMonthlyIncome,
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
  it('2月末からの月末払いは3月31日に戻り、引き落とし直後には同日の給料を含めない', () => {
    const data = createEmptyData(10000);
    data.cards.push({ id: 1, name: '月末カード', kind: 'credit', closingDay: 31, paymentDay: 31,
      paymentMonthOffset: 1, createdAt: '2027-01-01T00:00:00Z' });
    data.incomes.push({ id: 2, sourceName: '給料', amount: 8000, payDay: 28, frequency: 'once',
      startDate: '2027-02-28', isConfirmed: true });
    const result = simulateCardPurchase(data, {cardId: 1, amount: 6000, purchaseDate: '2027-01-15',
      installmentCount: 2, firstPaymentDate: '2027-02-28'}, '2027-01-15');
    expect(result.afterBalanceAfterPayment).toBe(7000);
    expect(result.scheduledPaymentDates).toEqual([{date: '2027-02-28', amount: 3000}, {date: '2027-03-31', amount: 3000}]);
  });

  it('開始日よりも前の固定費・給料を初月の予定に含めない', () => {
    const data = createEmptyData();
    data.fixedCosts.push({id: 1, name: '月会費', amount: 1000, paymentDay: 5, paymentMethod: 'bank',
      frequency: 'monthly', startDate: '2027-02-10', isConfirmed: true});
    data.incomes.push({id: 2, sourceName: '給料', amount: 2000, payDay: 8, frequency: 'monthly',
      startDate: '2027-02-10', isConfirmed: true});
    expect(generateCashflowEvents(data, '2027-02', 2).map(e => e.date)).toEqual(['2027-03-05','2027-03-08']);
  });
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
    data.incomes.push({
      id: 100,
      sourceName: 'アルバイトの給料',
      amount: 80000,
      amountMode: 'fixed',
      payDay: 20,
      frequency: 'monthly',
      startDate: '2026-12-01',
      isConfirmed: true,
    });

    const proj = calculateProjection(data, '2026-12-08');
    expect(proj.monthEndBalance).toBe(65000);
    expect(proj.firstShortfall).not.toBeNull();
    expect(proj.firstShortfall?.date).toBe('2026-12-20');
    expect(proj.firstShortfall?.shortfallAmount).toBe(15000);
    expect(proj.firstShortfall?.requiredDeposit).toBe(15000);
    expect(proj.firstShortfall?.causeEvent.title).toBe('PayPayカード（VISA）');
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
    expect(jan?.amount).toBe(7000);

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
      paidCount: 23,
    });

    const metrics = getInstallmentMetrics(data.installments[0]);
    expect(metrics.remainingCount).toBe(1);
    expect(metrics.remainingAmount).toBe(5000);
    expect(metrics.endYearMonth).toBe('2026-12');
    expect(metrics.isCompleted).toBe(false);

    const events = generateCashflowEvents(data, '2026-12', 2);
    expect(events.filter((e) => e.sourceType === 'installment')).toHaveLength(1);
    expect(events[0].yearMonth).toBe('2026-12');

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
      amount: 12000,
      paymentDate: '2026-12-10',
      isConfirmed: true,
      isPaid: false,
      reflectedInBalance: false,
      includesInstallments: true,
    });

    const proj = calculateProjection(data, '2026-12-08');
    expect(proj.monthEndBalance).toBe(88000);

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
      reflectedInBalance: true,
    });

    const proj = calculateProjection(data, '2026-12-08');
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
    expect(proj.monthEndBalance).toBe(45000);
    const povoEvent = proj.events.find((e) => e.title === 'povo');
    expect(povoEvent?.affectsBalance).toBe(false);
    expect(povoEvent?.excludedReason).toContain('二重計上防止');
  });

  it('7. 月末・2月（うるう年含む）・年末の日付処理', () => {
    expect(resolveDayInMonth(2026, 2, 31)).toBe('2026-02-28');
    expect(resolveDayInMonth(2028, 2, 31)).toBe('2028-02-29');
    expect(resolveDayInMonth(2026, 4, 31)).toBe('2026-04-30');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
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
    expect(sim.afterBillAmount).toBe(30000);
    expect(sim.isInstallmentEstimate).toBe(true);
    expect(sim.hasShortfall).toBe(true);
    expect(JSON.stringify(data)).toBe(snapshotBefore);
  });

  it('9. アプリ再起動後のIndexedDBデータ保持と初回起動時に架空データが入らないこと', async () => {
    const dbName = `TestDB_Persist_${Date.now()}`;
    const db1 = new ShikinDatabase(dbName);
    const initial = await ensureInitialSettings(db1);

    expect(initial.currentBalance).toBeNull();
    expect(await db1.cards.count()).toBe(0);
    expect(await db1.fixedCosts.count()).toBe(0);
    expect(await db1.incomes.count()).toBe(0);

    await updateBankBalance(123456, '七十七銀行', db1, { today: '2026-12-08' });
    await saveIncome(
      {
        sourceName: 'アルバイトA',
        amount: 0,
        amountMode: 'per_month',
        payDay: 10,
        frequency: 'monthly',
        startDate: '2026-12-01',
        isConfirmed: false,
      },
      db1
    );
    db1.close();

    const db2 = new ShikinDatabase(dbName);
    const settingsAfter = await db2.settings.get('main');
    const incomesAfter = await db2.incomes.toArray();

    expect(settingsAfter?.currentBalance).toBe(123456);
    expect(settingsAfter?.bankName).toBe('七十七銀行');
    expect(incomesAfter).toHaveLength(1);
    expect(incomesAfter[0].sourceName).toBe('アルバイトA');

    await db2.delete();
  });

  it('10. シフト制バイト給料：給料日は毎月10日固定で、未登録の翌月へ金額を自動コピーしない', async () => {
    const testDb = new ShikinDatabase(`TestDB_Shift_${Date.now()}`);
    await ensureInitialSettings(testDb);
    const incId = await saveIncome(
      {
        sourceName: 'アルバイトの給料',
        amount: 0,
        amountMode: 'per_month',
        payDay: 10,
        frequency: 'monthly',
        startDate: '2026-12-01',
        isConfirmed: false,
      },
      testDb
    );

    // 2026-12のみ給料53,000円（概算）を登録
    await upsertMonthlyIncome(
      incId,
      '2026-12',
      {
        amount: 53000,
        payDate: '2026-12-10',
        isConfirmed: false,
        isReceived: false,
        reflectedInBalance: false,
      },
      testDb
    );

    const data: AllFinancialData = {
      settings: (await testDb.settings.get('main'))!,
      cards: [],
      cardBills: [],
      installments: [],
      fixedCosts: [],
      fixedCostOverrides: [],
      incomes: await testDb.incomes.toArray(),
      incomeOverrides: await testDb.incomeOverrides.toArray(),
    };

    const events = generateCashflowEvents(data, '2026-12', 3);
    // 12月分だけ生成され、1月・2月へ勝手にコピーされないこと
    expect(events).toHaveLength(1);
    expect(events[0].date).toBe('2026-12-10');
    expect(events[0].amount).toBe(53000);
    expect(events[0].isConfirmed).toBe(false);

    await testDb.delete();
  });

  it('11. 予定日当日の自動残高反映（概算も反映・二重計上防止・手動更新との共存）', async () => {
    const testDb = new ShikinDatabase(`TestDB_AutoReflect_${Date.now()}`);
    await ensureInitialSettings(testDb);

    // 12/8時点で残高 10,670円 を登録
    await testDb.settings.put({
      ...DEFAULT_SETTINGS,
      currentBalance: 10670,
      balanceUpdatedAt: '2026-12-08T09:00:00.000Z', // JST 2026-12-08
      onboardingDismissed: true,
    });

    // 12/10の概算バイト給料 +53,000円
    const incId = await saveIncome(
      {
        sourceName: 'アルバイトの給料',
        amount: 0,
        amountMode: 'per_month',
        payDay: 10,
        frequency: 'monthly',
        startDate: '2026-12-01',
        isConfirmed: false,
      },
      testDb
    );
    await upsertMonthlyIncome(
      incId,
      '2026-12',
      {
        amount: 53000,
        payDate: '2026-12-10',
        isConfirmed: false, // 概算
        isReceived: false,
        reflectedInBalance: false,
      },
      testDb
    );

    // 12/10のカード引き落とし -15,000円
    const cardId = await saveCard(
      {
        name: 'PayPayカード（VISA）',
        kind: 'credit',
        closingDay: 31,
        paymentDay: 10,
        paymentMonthOffset: 1,
      },
      testDb
    );
    await upsertCardBill(
      {
        cardId,
        yearMonth: '2026-12',
        amount: 15000,
        paymentDate: '2026-12-10',
        isConfirmed: true,
        isPaid: false,
        reflectedInBalance: false,
      },
      testDb
    );

    // 12/10のカード経由固定費（二重計上防止のため残高から引かれないこと）
    await saveFixedCost(
      {
        name: 'povo',
        amount: 2700,
        paymentDay: 10,
        paymentMethod: 'card',
        cardId,
        frequency: 'monthly',
        startDate: '2026-12-01',
        isConfirmed: true,
      },
      testDb
    );

    // 12/9時点ではまだ自動反映されない
    const resBefore = await applyDueEventsToBalance('2026-12-09', testDb);
    expect(resBefore.appliedEvents).toHaveLength(0);
    expect((await testDb.settings.get('main'))?.currentBalance).toBe(10670);

    // 12/10当日になると、概算給料(+53,000)とカード引落(-15,000)が自動反映され、カード経由固定費は除外される
    const resOnDay = await applyDueEventsToBalance('2026-12-10', testDb);
    expect(resOnDay.appliedEvents).toHaveLength(2);
    expect(resOnDay.balanceDelta).toBe(38000);
    expect(resOnDay.newBalance).toBe(48670);
    expect((await testDb.settings.get('main'))?.currentBalance).toBe(48670);

    // もう一度同日に実行しても二重反映されない
    const resSecond = await applyDueEventsToBalance('2026-12-10', testDb);
    expect(resSecond.appliedEvents).toHaveLength(0);
    expect((await testDb.settings.get('main'))?.currentBalance).toBe(48670);

    // 手動で残高を 50,000円 に上書き修正しても問題なく反映され、二重計上されない
    await updateBankBalance(50000, '七十七銀行', testDb, { today: '2026-12-10' });
    const resAfterManual = await applyDueEventsToBalance('2026-12-10', testDb);
    expect(resAfterManual.appliedEvents).toHaveLength(0);
    expect((await testDb.settings.get('main'))?.currentBalance).toBe(50000);

    await testDb.delete();
  });

  it('12. 残高不足警告は今日から30日以内に限定し、2〜3か月先の未登録給料によるノイズ警告を出さない', () => {
    const data = createEmptyData(5000);
    // 毎月27日に銀行引き落としの固定費 2,200円（12/27→2800円, 1/27→600円, 2/27→-1600円）
    data.fixedCosts.push({
      id: 99,
      name: 'povo',
      amount: 2200,
      paymentDay: 27,
      paymentMethod: 'bank',
      frequency: 'monthly',
      startDate: '2026-12-01',
      isConfirmed: true,
    });

    // 12/8時点では30日以内（〜1/7）は残高プラスなので警告を出さない
    const proj = calculateProjection(data, '2026-12-08');
    expect(proj.firstShortfall).toBeNull();

    // 2/1時点（2/27が30日以内に入る）では残高不足を正しく警告する
    const dataFeb = createEmptyData(600);
    dataFeb.fixedCosts.push(...data.fixedCosts);
    const projFeb = calculateProjection(dataFeb, '2027-02-01');
    expect(projFeb.firstShortfall).not.toBeNull();
    expect(projFeb.firstShortfall?.date).toBe('2027-02-27');
    expect(projFeb.firstShortfall?.shortfallAmount).toBe(1600);
  });

  it('13. カード・ペイディ払いの固定費でも deductFromBalance=true なら残高計算・当日自動反映に含まれる', async () => {
    const testDb = new ShikinDatabase(`TestDB_Deduct_${Date.now()}`);
    await ensureInitialSettings(testDb);
    await testDb.settings.put({
      ...DEFAULT_SETTINGS,
      currentBalance: 10000,
      balanceUpdatedAt: '2026-12-08T09:00:00.000Z',
      onboardingDismissed: true,
    });
    const paidyId = await saveCard(
      {
        name: 'ペイディ',
        kind: 'paidy',
        closingDay: 31,
        paymentDay: 27,
        paymentMonthOffset: 1,
      },
      testDb
    );
    await saveFixedCost(
      {
        name: 'povo',
        amount: 2200,
        paymentDay: 27,
        paymentMethod: 'card',
        cardId: paidyId,
        deductFromBalance: true,
        frequency: 'monthly',
        startDate: '2026-12-01',
        isConfirmed: true,
      },
      testDb
    );

    const res = await applyDueEventsToBalance('2026-12-27', testDb);
    expect(res.appliedEvents).toHaveLength(1);
    expect(res.balanceDelta).toBe(-2200);
    expect(res.newBalance).toBe(7800);
    await testDb.delete();
  });

  it('14. 「次の引き落とし」が同じ日に複数ある場合、その日の合計金額と件数を返す', () => {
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
      id: 10,
      cardId: 1,
      yearMonth: '2026-12',
      amount: 45330,
      paymentDate: '2026-12-27',
      isConfirmed: true,
      isPaid: false,
      reflectedInBalance: false,
    });
    data.fixedCosts.push({
      id: 20,
      name: 'povo',
      amount: 2200,
      paymentDay: 27,
      paymentMethod: 'bank',
      frequency: 'monthly',
      startDate: '2026-12-01',
      isConfirmed: true,
    });

    const proj = calculateProjection(data, '2026-12-08');
    expect(proj.nextWithdrawal).not.toBeNull();
    expect(proj.nextWithdrawal?.date).toBe('2026-12-27');
    expect(proj.nextWithdrawal?.amount).toBe(47530); // 45,330 + 2,200
    expect(proj.nextWithdrawal?.title).toContain('ほか1件');
  });

  it('15. 固定費の「今月スキップ」でその月だけ予定・残高計算から除外され、翌月は復活する', async () => {
    const testDb = new ShikinDatabase(`TestDB_Skip_${Date.now()}`);
    await ensureInitialSettings(testDb);
    const fcId = await saveFixedCost(
      {
        name: '通学定期',
        amount: 8000,
        paymentDay: 1,
        paymentMethod: 'cash',
        frequency: 'monthly',
        startDate: '2026-12-01',
        isConfirmed: true,
      },
      testDb
    );

    // 2027-02（春休み）だけスキップ
    await toggleFixedCostSkipped(fcId, '2027-02', true, testDb);

    const data: AllFinancialData = {
      settings: { ...DEFAULT_SETTINGS, currentBalance: 30000 },
      cards: [],
      cardBills: [],
      installments: [],
      fixedCosts: await testDb.fixedCosts.toArray(),
      fixedCostOverrides: await testDb.fixedCostOverrides.toArray(),
      incomes: [],
      incomeOverrides: [],
    };

    const events = generateCashflowEvents(data, '2027-01', 3);
    const yms = events.map((e) => e.yearMonth);
    expect(yms).toEqual(['2027-01', '2027-03']); // 2月だけスキップ、3月は復活
    expect(events[0].subtitle).toBe('現金払い');
    expect(events[0].affectsBalance).toBe(true);

    await testDb.delete();
  });

  it('16. 3か月ごと（quarterly）・6か月ごと（semiannual）の定期券などが正しく生成される', () => {
    const data = createEmptyData(50000);
    data.fixedCosts.push({
      id: 101,
      name: '通学定期（3か月）',
      amount: 22000,
      paymentDay: 1,
      paymentMethod: 'cash',
      frequency: 'quarterly',
      startDate: '2026-12-01',
      isConfirmed: true,
    });
    const events = generateCashflowEvents(data, '2026-12', 7);
    expect(events.map((e) => e.yearMonth)).toEqual(['2026-12', '2027-03', '2027-06']);
  });
});
