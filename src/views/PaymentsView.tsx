import type { Gap } from '../logic/planner';
import { isoToDateJST } from '../logic/dateUtils';
function PastField() {
  return (
    <label className="form-group">
      過去の入出金
      <select name="past" className="form-select" defaultValue="" required>
        <option disabled value="">
          現在の残高に含まれていますか？
        </option>
        <option value="included">現在の残高に反映済み（変更なし）</option>
        <option value="apply">現在の残高に未反映（今すぐ反映）</option>
      </select>
    </label>
  );
}
function pastChoice(e: React.FormEvent) {
  const value = new FormData(e.currentTarget as HTMLFormElement).get('past');
  return value === 'included' || value === 'apply' ? value : undefined;
}
import { PaymentImage } from '../components/PaymentImage';
import { useConfirmation } from '../components/confirmChange';
import React, { useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CreditCard as CardIcon,
  Edit3,
  Plus,
  Repeat,
  Smartphone,
  Trash2,
  Wallet,
} from 'lucide-react';
import { BottomSheet } from '../components/BottomSheet';
import {
  CARD_PRESETS,
  FIXED_COST_PRESETS,
  INCOME_PRESETS,
  INSTALLMENT_PRESETS,
} from '../constants/presets';
import {
  deleteCard,
  deleteFixedCost,
  deleteIncome,
  deleteCardBill,
  deleteInstallment,
  editFixedCostWithScope,
  saveCard,
  saveFixedCost,
  saveIncome,
  saveInstallment,
  toggleCardBillConfirmed,
  toggleCardBillPaid,
  toggleFixedCostPaid,
  toggleFixedCostSkipped,
  toggleIncomeConfirmed,
  toggleIncomeReceived,
  updateInstallmentPaidCount,
  upsertCardBill,
  upsertMonthlyIncome,
} from '../db/actions';
import { getInstallmentMetrics } from '../logic/cashflow';
import {
  addMonths,
  diffMonths,
  formatCurrency,
  formatYearMonthJP,
  parseYearMonth,
  resolveDayInMonth,
  toYearMonth,
} from '../logic/dateUtils';
import type {
  AllFinancialData,
  CardBill,
  CardKind,
  CreditCard,
  FixedCost,
  FixedCostFrequency,
  FixedCostPaymentMethod,
  IncomeAmountMode,
  IncomeFrequency,
  IncomeOverride,
  IncomeSource,
  InstallmentPlan,
} from '../types/models';

export type PaymentSubTab = 'cards' | 'installments' | 'fixed' | 'income';

interface PaymentsViewProps {
  data: AllFinancialData;
  today: string;
  initialSubTab?: PaymentSubTab;
  target?: Gap;
}

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  data,
  today,
  initialSubTab = 'cards',
  target,
}) => {
  const { confirmRemoval, confirmStatus, confirmPaidCount } = useConfirmation();
  const [subTab, setSubTab] = useState<PaymentSubTab>(initialSubTab);
  const [targetYM, setTargetYM] = useState(() => target?.month ?? toYearMonth(today));
  const bills = data.cardBills.filter((b) => b.yearMonth === targetYM);

  // --- カード登録・編集モーダル ---
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [editingCardId, setEditingCardId] = useState<number | undefined>(undefined);
  const [cardName, setCardName] = useState('');
  const [cardKind, setCardKind] = useState<CardKind>('credit');
  const [closingDay, setClosingDay] = useState('31');
  const [paymentDay, setPaymentDay] = useState('27');
  const [paymentOffset, setPaymentOffset] = useState<1 | 2>(1);

  // --- カード月別請求額モーダル ---
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [billTargetCard, setBillTargetCard] = useState<CreditCard | null>(null);
  const [billAmount, setBillAmount] = useState('');
  const [billDate, setBillDate] = useState('');
  const [billConfirmed, setBillConfirmed] = useState(true);
  const [billPaid, setBillPaid] = useState(false);
  const [billReflected, setBillReflected] = useState(true);
  const [billIncludesInstallments, setBillIncludesInstallments] = useState(false);

  // --- 分割払いモーダル ---
  const [instModalOpen, setInstModalOpen] = useState(false);
  const [editingInstId, setEditingInstId] = useState<number | undefined>(undefined);
  const [instProduct, setInstProduct] = useState('');
  const [instProvider, setInstProvider] = useState('ペイディあと払いプランApple専用');
  const [instTotal, setInstTotal] = useState('');
  const [instMonthly, setInstMonthly] = useState('');
  const [instStartYM, setInstStartYM] = useState(() => toYearMonth(today));
  const [instPayDay, setInstPayDay] = useState('10');
  const [instTotalCount, setInstTotalCount] = useState('24');
  const [instPaidCount, setInstPaidCount] = useState('0');

  // --- 固定費モーダル ---
  const [fcModalOpen, setFcModalOpen] = useState(false);
  const [editingFc, setEditingFc] = useState<FixedCost | null>(null);
  const [fcScope, setFcScope] = useState<'this_month_only' | 'this_and_future'>('this_and_future');
  const [fcName, setFcName] = useState('');
  const [fcAmount, setFcAmount] = useState('');
  const [fcPayDay, setFcPayDay] = useState('1');
  const [fcMethod, setFcMethod] = useState<FixedCostPaymentMethod>('bank');
  const [fcCardId, setFcCardId] = useState<string>('');
  const [fcDeductFromBalance, setFcDeductFromBalance] = useState(false);
  const [showOtherMonthFixed, setShowOtherMonthFixed] = useState(false);
  const [fcFreq, setFcFreq] = useState<FixedCostFrequency>('monthly');
  const [fcStartDate, setFcStartDate] = useState(today);
  const [fcEndDate, setFcEndDate] = useState('');
  const [fcConfirmed, setFcConfirmed] = useState(true);

  // --- 給料先（基本情報）・臨時収入モーダル ---
  const [incModalOpen, setIncModalOpen] = useState(false);
  const [editingInc, setEditingInc] = useState<IncomeSource | null>(null);
  const [incName, setIncName] = useState('');
  const [incAmount, setIncAmount] = useState('');
  const [incAmountMode, setIncAmountMode] = useState<IncomeAmountMode>('per_month');
  const [incPayDay, setIncPayDay] = useState('10');
  const [incFreq, setIncFreq] = useState<IncomeFrequency>('monthly');
  const [incStartDate, setIncStartDate] = useState(today);
  const [incEndDate, setIncEndDate] = useState('');
  const [incConfirmed, setIncConfirmed] = useState(false);

  // --- 月別給料額登録モーダル（シフト制対応） ---
  const [monthlyIncModalOpen, setMonthlyIncModalOpen] = useState(false);
  const [monthlyIncTarget, setMonthlyIncTarget] = useState<IncomeSource | null>(null);
  const [monthlyIncAmount, setMonthlyIncAmount] = useState('');
  const [monthlyIncDate, setMonthlyIncDate] = useState('');
  const [monthlyIncConfirmed, setMonthlyIncConfirmed] = useState(false);
  const [monthlyIncReceived, setMonthlyIncReceived] = useState(false);
  const [monthlyIncReflected, setMonthlyIncReflected] = useState(true);

  // --- カード操作 ---
  const openNewCardModal = (presetName = '', presetKind: CardKind = 'credit') => {
    setEditingCardId(undefined);
    setInactive(false);
    setCardName(presetName);
    setCardKind(presetKind);
    setClosingDay('31');
    setPaymentDay(presetKind === 'paidy' ? '10' : '27');
    setPaymentOffset(1);
    setCardModalOpen(true);
  };

  const openEditCardModal = (card: CreditCard) => {
    setEditingCardId(card.id);
    setInactive(!!card.inactive);
    setCardName(card.name);
    setCardKind(card.kind);
    setClosingDay(card.closingDay !== null ? String(card.closingDay) : '');
    setPaymentDay(String(card.paymentDay));
    setPaymentOffset(card.paymentMonthOffset);
    setCardModalOpen(true);
  };

  const [inactive, setInactive] = useState(false);
  const cutoff = data.settings.balanceThrough ?? isoToDateJST(data.settings.balanceUpdatedAt) ?? today;
  const needsChoice = (date: string, amount: string) =>
    data.settings.currentBalance !== null &&
    date &&
    date < today &&
    date <= cutoff &&
    Number(amount) > 0;
  const pastBill =
    needsChoice(billDate, billAmount) &&
    !bills.some(
      (b) =>
        b.cardId === billTargetCard?.id &&
        (b.reflectedInBalance || (b.amount > 0 && b.paymentDate < today))
    );
  const pastIncome =
    needsChoice(monthlyIncDate, monthlyIncAmount) &&
    !data.incomeOverrides.some(
      (o) =>
        o.incomeId === monthlyIncTarget?.id &&
        o.yearMonth === targetYM &&
        (o.reflectedInBalance || (o.amount && (o.payDate ?? monthlyIncDate) < today))
    );
  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cardName.trim()) return;
    await saveCard({
      id: editingCardId,
      inactive,
      name: cardName.trim(),
      kind: cardKind,
      closingDay: closingDay ? Math.max(1, Math.min(31, Number(closingDay))) : null,
      paymentDay: Math.max(1, Math.min(31, Number(paymentDay) || 27)),
      paymentMonthOffset: paymentOffset,
    });
    setCardModalOpen(false);
  };

  const openBillModal = (card: CreditCard, existing?: CardBill) => {
    const { year, month } = parseYearMonth(targetYM);
    const defaultDt = resolveDayInMonth(year, month, card.paymentDay);
    setBillTargetCard(card);
    setBillAmount(existing ? String(existing.amount) : '');
    setBillDate(existing ? existing.paymentDate : defaultDt);
    setBillConfirmed(existing ? existing.isConfirmed : true);
    setBillPaid(existing ? existing.isPaid : false);
    setBillReflected(existing ? existing.reflectedInBalance : true);
    setBillIncludesInstallments(existing?.includesInstallments ?? false);
    setBillModalOpen(true);
  };

  const editingBill = bills.find((b) => b.cardId === billTargetCard?.id);
  const handleSaveBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!billTargetCard || billTargetCard.id === undefined) return;
    const amt = Math.max(0, Math.round(Number(billAmount) || 0));
    const bill: CardBill = {
      id: editingBill?.id,
      cardId: billTargetCard.id,
      yearMonth: targetYM,
      amount: amt,
      paymentDate: billDate,
      isConfirmed: billConfirmed,
      isPaid: pastBill ? false : billPaid,
      reflectedInBalance: !pastBill && billPaid ? billReflected : false,
      includesInstallments: billTargetCard.kind === 'paidy' ? billIncludesInstallments : false,
    };
    const past = pastChoice(e);
    if (past) await upsertCardBill(bill, undefined, past);
    else await upsertCardBill(bill);
    setBillModalOpen(false);
  };

  // --- 分割払い操作 ---
  const openNewInstModal = (productName = '', providerName = 'ペイディあと払いプランApple専用') => {
    setEditingInstId(undefined);
    setInstProduct(productName);
    setInstProvider(providerName);
    setInstTotal('');
    setInstMonthly('');
    setInstStartYM(toYearMonth(today));
    setInstPayDay('10');
    setInstTotalCount('24');
    setInstPaidCount('0');
    setInstModalOpen(true);
  };

  const openEditInstModal = (plan: InstallmentPlan) => {
    setEditingInstId(plan.id);
    setInstProduct(plan.productName);
    setInstProvider(plan.providerName);
    setInstTotal(String(plan.totalAmount));
    setInstMonthly(String(plan.monthlyAmount));
    setInstStartYM(plan.startYearMonth);
    setInstPayDay(String(plan.paymentDay));
    setInstTotalCount(String(plan.totalCount));
    setInstPaidCount(String(plan.paidCount));
    setInstModalOpen(true);
  };

  const handleSaveInst = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instProduct.trim()) return;
    const totalCount = Math.max(1, Math.round(Number(instTotalCount) || 1));
    const totalAmount = Math.max(0, Math.round(Number(instTotal) || 0));
    const monthlyAmount =
      Number(instMonthly) > 0 ? Math.round(Number(instMonthly)) : Math.round(totalAmount / totalCount);

    const paidCount = Math.max(0, Math.min(totalCount, Math.round(Number(instPaidCount) || 0)));
    const previous = data.installments.find((plan) => plan.id === editingInstId);
    if (
      previous &&
      previous.paidCount !== paidCount &&
      !(await confirmPaidCount(instProduct, paidCount))
    )
      return;

    await saveInstallment({
      id: editingInstId,
      productName: instProduct.trim(),
      providerName: instProvider.trim() || 'ペイディあと払いプランApple専用',
      totalAmount,
      monthlyAmount,
      startYearMonth: instStartYM,
      paymentDay: Math.max(1, Math.min(31, Number(instPayDay) || 10)),
      totalCount,
      paidCount,
    });
    setInstModalOpen(false);
  };

  // --- 固定費操作 ---
  const openNewFcModal = (
    name = '',
    method: FixedCostPaymentMethod = 'bank',
    freq: FixedCostFrequency = 'monthly'
  ) => {
    setEditingFc(null);
    setFcScope('this_and_future');
    setFcName(name);
    setFcAmount('');
    setFcPayDay('');
    setFcMethod(method);
    setFcCardId(data.cards[0]?.id ? String(data.cards[0].id) : '');
    setFcDeductFromBalance(false);
    setFcFreq(freq);
    setFcStartDate(today);
    setFcEndDate('');
    setFcConfirmed(true);
    setFcModalOpen(true);
  };

  const openEditFcModal = (fc: FixedCost) => {
    const ov = data.fixedCostOverrides.find((o) => o.fixedCostId === fc.id && o.yearMonth === targetYM);
    setEditingFc(fc);
    setFcScope('this_and_future');
    setFcName(fc.name);
    setFcAmount(String(ov?.amount ?? fc.amount));
    setFcPayDay(String(ov?.paymentDate ? Number(ov.paymentDate.split('-')[2]) : fc.paymentDay));
    setFcMethod(fc.paymentMethod);
    setFcCardId(fc.cardId ? String(fc.cardId) : '');
    setFcDeductFromBalance(Boolean(fc.deductFromBalance));
    setFcFreq(fc.frequency);
    setFcStartDate(fc.startDate);
    setFcEndDate(fc.endDate ?? '');
    setFcConfirmed(ov?.isConfirmed ?? fc.isConfirmed);
    setFcModalOpen(true);
  };

  const handleSaveFc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fcName.trim()) return;
    const amount = Math.max(0, Math.round(Number(fcAmount) || 0));
    const payDay = Math.max(1, Math.min(31, Number(fcPayDay) || 1));

    if (editingFc && editingFc.id !== undefined && editingFc.frequency !== 'once') {
      if (fcScope === 'this_month_only') {
        await editFixedCostWithScope(editingFc.id, targetYM, 'this_month_only', {
          amount,
          paymentDay: payDay,
          isConfirmed: fcConfirmed,
        });
      } else {
        await saveFixedCost({
          ...editingFc,
          name: fcName.trim(),
          amount,
          paymentDay: payDay,
          paymentMethod: fcMethod,
          cardId: fcMethod === 'card' && fcCardId ? Number(fcCardId) : null,
          deductFromBalance: fcMethod === 'card' ? fcDeductFromBalance : true,
          frequency: fcFreq,
          startDate: fcStartDate,
          endDate: fcEndDate || null,
          isConfirmed: fcConfirmed,
        });
        await editFixedCostWithScope(editingFc.id, targetYM, 'this_and_future', {
          amount,
          paymentDay: payDay,
          isConfirmed: fcConfirmed,
        });
      }
    } else {
      await saveFixedCost(
        {
          id: editingFc?.id,
          name: fcName.trim(),
          amount,
          paymentDay: payDay,
          paymentMethod: fcMethod,
          cardId: fcMethod === 'card' && fcCardId ? Number(fcCardId) : null,
          deductFromBalance: fcMethod === 'card' ? fcDeductFromBalance : true,
          frequency: fcFreq,
          startDate: fcStartDate,
          endDate: fcEndDate || null,
          isConfirmed: fcConfirmed,
        },
        undefined,
        pastChoice(e)
      );
    }
    setFcModalOpen(false);
  };

  // --- 給料先・臨時収入操作 ---
  const openNewIncModal = (name = '', freq: IncomeFrequency = 'monthly') => {
    setEditingInc(null);
    setIncName(name);
    setIncAmount('');
    setIncAmountMode('per_month'); // シフト制をデフォルト
    setIncPayDay('10');
    setIncFreq(freq);
    setIncStartDate(`${toYearMonth(today)}-01`);
    setIncEndDate('');
    setIncConfirmed(false);
    setIncModalOpen(true);
  };

  const openEditIncModal = (inc: IncomeSource) => {
    setEditingInc(inc);
    setIncName(inc.sourceName);
    setIncAmount(inc.amount > 0 ? String(inc.amount) : '');
    setIncAmountMode(inc.amountMode ?? (inc.frequency === 'monthly' ? 'fixed' : 'per_month'));
    setIncPayDay(String(inc.payDay));
    setIncFreq(inc.frequency);
    setIncStartDate(inc.startDate);
    setIncEndDate(inc.endDate ?? '');
    setIncConfirmed(inc.isConfirmed);
    setIncModalOpen(true);
  };

  const handleSaveInc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!incName.trim()) return;
    const isPerMonth = incFreq === 'monthly' && incAmountMode === 'per_month';
    const amount = isPerMonth ? 0 : Math.max(0, Math.round(Number(incAmount) || 0));
    const payDay = Math.max(1, Math.min(31, Number(incPayDay) || 10));

    await saveIncome(
      {
        id: editingInc?.id,
        sourceName: incName.trim(),
        amount,
        amountMode: incFreq === 'monthly' ? incAmountMode : undefined,
        payDay,
        frequency: incFreq,
        startDate: incStartDate,
        endDate: incEndDate || null,
        isConfirmed: incConfirmed,
      },
      undefined,
      pastChoice(e)
    );
    setIncModalOpen(false);
  };

  const openMonthlyIncModal = (inc: IncomeSource, existing?: IncomeOverride) => {
    const { year, month } = parseYearMonth(targetYM);
    const defaultDt =
      inc.frequency === 'once' ? inc.startDate : resolveDayInMonth(year, month, inc.payDay);
    const currentAmount =
      existing?.amount !== undefined
        ? String(existing.amount)
        : inc.amountMode === 'per_month'
          ? ''
          : String(inc.amount);

    setMonthlyIncTarget(inc);
    setMonthlyIncAmount(currentAmount);
    setMonthlyIncDate(existing?.payDate ?? defaultDt);
    setMonthlyIncConfirmed(existing?.isConfirmed ?? inc.isConfirmed);
    setMonthlyIncReceived(existing?.isReceived ?? false);
    setMonthlyIncReflected(existing?.reflectedInBalance ?? true);
    setMonthlyIncModalOpen(true);
  };

  React.useEffect(() => {
    if (!target) return;
    if (target.kind === 'card') {
      const c = data.cards.find((x) => x.id === target.id);
      if (c)
        openBillModal(
          c,
          bills.find((x) => x.cardId === c.id)
        );
    } else {
      const i = data.incomes.find((x) => x.id === target.id);
      if (i)
        openMonthlyIncModal(
          i,
          data.incomeOverrides.find((o) => o.incomeId === i.id && o.yearMonth === target.month)
        );
    }
  }, [target]);
  const handleSaveMonthlyInc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!monthlyIncTarget || monthlyIncTarget.id === undefined) return;
    const amt = Math.max(0, Math.round(Number(monthlyIncAmount) || 0));
    await upsertMonthlyIncome(
      monthlyIncTarget.id,
      targetYM,
      {
        amount: amt,
        payDate: monthlyIncDate,
        isConfirmed: monthlyIncConfirmed,
        isReceived: pastIncome ? false : monthlyIncReceived,
        reflectedInBalance: !pastIncome && monthlyIncReceived ? monthlyIncReflected : false,
      },
      undefined,
      pastChoice(e)
    );
    setMonthlyIncModalOpen(false);
  };

  return (
    <>
      {/* 4カテゴリ切替 */}
      <div className="segmented" role="tablist">
        <button
          type="button"
          className={`segmented-btn ${subTab === 'cards' ? 'active' : ''}`}
          onClick={() => setSubTab('cards')}
        >
          カード
        </button>
        <button
          type="button"
          className={`segmented-btn ${subTab === 'installments' ? 'active' : ''}`}
          onClick={() => setSubTab('installments')}
        >
          分割払い
        </button>
        <button
          type="button"
          className={`segmented-btn ${subTab === 'fixed' ? 'active' : ''}`}
          onClick={() => setSubTab('fixed')}
        >
          固定費
        </button>
        <button
          type="button"
          className={`segmented-btn ${subTab === 'income' ? 'active' : ''}`}
          onClick={() => setSubTab('income')}
        >
          給料・収入
        </button>
      </div>

      {/* 対象月セレクター（分割払い以外） */}
      {subTab !== 'installments' && (
        <div
          className="month"
          style={{
            padding: '0 2px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <button
            type="button"
            className="icon-btn"
            aria-label="前の月"
            onClick={() => setTargetYM((ym) => addMonths(ym, -1))}
          >
            <ChevronLeft size={18} />
          </button>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{formatYearMonthJP(targetYM)}</div>
            <div className="text-muted" style={{ fontSize: 11 }}>
              対象月
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="次の月"
            onClick={() => setTargetYM((ym) => addMonths(ym, 1))}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}

      {subTab === 'cards' && <section className="pay-summary">
        <div className="eyebrow">請求合計 · {formatYearMonthJP(targetYM)}</div>
        <div className="pay-total">{formatCurrency(bills.reduce((a,b)=>a+b.amount,0))}</div>
        <div className="muted">未払い {formatCurrency(bills.reduce((a,b)=>a+(b.isPaid?0:b.amount),0))} · 未確定 {bills.filter(b=>!b.isConfirmed).length} 件</div>
      </section>}
      {/* === 1. クレジットカード・ペイディ === */}
      {subTab === 'cards' && (
        <>
          <div className="card">
            <div className="section-header">
              <h2 className="section-title">
                <CardIcon size={16} color="var(--accent)" /> カード・ペイディ一覧
              </h2>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => openNewCardModal()}
              >
                <Plus size={14} /> 追加
              </button>
            </div>

            {data.cards.length === 0 ? (
              <div className="empty-state">
                管理するクレジットカードやペイディを追加してください。
                <div className="chip-row" style={{ justifyContent: 'center', marginTop: 12 }}>
                  {CARD_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      className="chip"
                      onClick={() => openNewCardModal(p.name, p.kind)}
                    >
                      <Plus size={12} /> {p.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="event-list">
                {data.cards.map((card) => {
                  const bill = data.cardBills.find(
                    (b) => b.cardId === card.id && b.yearMonth === targetYM
                  );
                  return (
                    <div
                      key={card.id} className="payment-entry"
                      style={{
                        padding: 14,
                        borderRadius: 14,
                        background: 'var(--bg-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div className="payment-label">
                          <PaymentImage name={card.name} />
                          <div style={{ fontWeight: 600 }}>{card.name}</div>
                          <div className="text-secondary" style={{ fontSize: 11 }}>
                            {card.closingDay
                              ? `${card.closingDay === 31 ? '月末' : `${card.closingDay}日`}締め`
                              : '締め日未設定'}
                            {' ／ '}
                            {card.paymentDay === 31 ? '月末' : `${card.paymentDay}日`}引き落とし
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label="カード設定を編集"
                            onClick={() => openEditCardModal(card)}
                          >
                            <Edit3 size={15} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label="カードを削除"
                            onClick={async () => {
                              if (card.id && await confirmRemoval(card.name, 'このカードの請求履歴も削除され、固定費との紐付けが解除されます。')) {
                                void deleteCard(card.id);
                              }
                            }}
                          >
                            <Trash2 size={15} color="var(--expense)" />
                          </button>
                        </div>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          background: 'var(--bg-card)',
                          padding: '10px 12px',
                          borderRadius: 12,
                        }}
                      >
                        <div>
                          <div className="text-muted" style={{ fontSize: 11 }}>
                            {formatYearMonthJP(targetYM)} の請求額
                          </div>
                          {bill ? (
                            <div
                              className={`amount-lg ${
                                !bill.isConfirmed ? 'text-tentative' : 'text-expense'
                              }`}
                            >
                              {formatCurrency(bill.amount)}
                            </div>
                          ) : (
                            <div className="text-muted" style={{ fontSize: 14, fontWeight: 600 }}>
                              {card.inactive?'利用停止中':'未登録'}
                            </div>
                          )}
                          {bill && (
                            <div className="chip-row" style={{ marginTop: 4 }}>
                              <span
                                className={`badge ${
                                  bill.isConfirmed ? 'badge-accent' : 'badge-tentative'
                                }`}
                              >
                                {bill.isConfirmed ? '確定' : '概算'}
                              </span>
                              <span
                                className={`badge ${
                                  bill.isPaid ? 'badge-income' : 'badge-expense'
                                }`}
                              >
                                {bill.isPaid ? '支払済' : '未払い'}
                              </span>
                              {bill.includesInstallments && (
                                <span className="badge badge-tentative">分割払い込み</span>
                              )}
                            </div>
                          )}
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => openBillModal(card, bill)}
                          >
                            {bill ? '金額を編集' : '請求額を登録'}
                          </button>
                          {bill && bill.id !== undefined && (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                style={{ flex: 1, padding: '0 8px' }}
                                onClick={() => toggleCardBillConfirmed(bill.id!, !bill.isConfirmed)}
                              >
                                {bill.isConfirmed ? '概算へ' : '確定へ'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                style={{ flex: 1, padding: '0 8px' }}
                                onClick={async () =>
                                  await confirmStatus(card.name, bill.paymentDate, bill.isPaid ? '未払い' : '支払い済み') &&
                                  toggleCardBillPaid(bill.id!, !bill.isPaid, !bill.isPaid)
                                }
                              >
                                {bill.isPaid ? '未払へ' : '済へ'}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {data.cards.length > 0 && (
            <div className="card" style={{ padding: 14 }}>
              <div className="stat-label" style={{ marginBottom: 8 }}>
                候補から素早く追加
              </div>
              <div className="chip-row">
                {CARD_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="chip"
                    onClick={() => openNewCardModal(p.name, p.kind)}
                  >
                    <Plus size={12} /> {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* === 2. 分割払い（ペイディApple専用等） === */}
      {subTab === 'installments' && (
        <div className="card">
          <div className="section-header">
            <h2 className="section-title">
              <Smartphone size={16} color="var(--accent)" /> 分割払い管理
            </h2>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => openNewInstModal()}
            >
              <Plus size={14} /> 追加
            </button>
          </div>

          {data.installments.length === 0 ? (
            <div className="empty-state">
              iPhone分割払いなどを登録すると、残り回数・残り金額・終了予定月を自動計算します。
              <div className="chip-row" style={{ justifyContent: 'center', marginTop: 12 }}>
                {INSTALLMENT_PRESETS.map((p) => (
                  <button
                    key={p.productName}
                    type="button"
                    className="chip"
                    onClick={() => openNewInstModal(p.productName, p.providerName)}
                  >
                    <Plus size={12} /> {p.providerName}（{p.productName}）
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="event-list">
              {data.installments.map((plan) => {
                const m = getInstallmentMetrics(plan);
                return (
                  <div
                    key={plan.id}
                    style={{
                      padding: 14,
                      borderRadius: 14,
                      background: 'var(--bg-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 8,
                      }}
                    >
                      <div className="payment-label">
                        <PaymentImage name={plan.providerName} />
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: 15 }}>{plan.productName}</strong>
                          {m.isCompleted && <span className="badge badge-income">完済</span>}
                        </div>
                        <div className="text-secondary" style={{ fontSize: 12 }}>
                          {plan.providerName} ／ 毎月{plan.paymentDay}日払い
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label="分割払いを編集"
                          onClick={() => openEditInstModal(plan)}
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label="分割払いを削除"
                          onClick={async () => {
                              if (plan.id && await confirmRemoval(plan.productName, '残りの分割払いも予定から削除されます。')) {
                                void deleteInstallment(plan.id);
                              }
                            }}
                        >
                          <Trash2 size={15} color="var(--expense)" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 12,
                          marginBottom: 4,
                        }}
                      >
                        <span>
                          完済後は月 {formatCurrency(plan.monthlyAmount)} 減<br/>進捗：{m.paidCount} / {plan.totalCount} 回（残り {m.remainingCount} 回）
                        </span>
                        <strong>{m.progressPercent}%</strong>
                      </div>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${m.progressPercent}%` }} />
                      </div>
                    </div>

                    <div className="grid-3">
                      <div className="stat-tile" style={{ background: 'var(--bg-card)' }}>
                        <span className="stat-label">毎月</span>
                        <span className="amount-sm">{formatCurrency(plan.monthlyAmount)}</span>
                      </div>
                      <div className="stat-tile" style={{ background: 'var(--bg-card)' }}>
                        <span className="stat-label">残り金額</span>
                        <span className="amount-sm text-expense">
                          {formatCurrency(m.remainingAmount)}
                        </span>
                      </div>
                      <div className="stat-tile" style={{ background: 'var(--bg-card)' }}>
                        <span className="stat-label">終了予定</span>
                        <span className="amount-sm">{formatYearMonthJP(m.endYearMonth)}</span>
                      </div>
                    </div>

                    {!m.isCompleted && plan.id !== undefined && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm btn-block"
                        onClick={async () => await confirmPaidCount(plan.productName, m.paidCount + 1) && updateInstallmentPaidCount(plan.id!, m.paidCount + 1)}
                      >
                        <Check size={14} /> 1回分を支払い済みにする（{m.paidCount + 1}/
                        {plan.totalCount}）
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* === 3. 固定費（povo・サブスク） === */}
      {subTab === 'fixed' && (
        <>
          <div className="card">
            <div className="section-header">
              <h2 className="section-title">
                <Repeat size={16} color="var(--accent)" /> 固定費・サブスク
              </h2>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => openNewFcModal()}
              >
                <Plus size={14} /> 追加
              </button>
            </div>

            {data.fixedCosts.length === 0 ? (
              <div className="empty-state">
                povoやサブスクリプションを登録できます。カード経由の支払いは二重計上を自動で防止します。
                <div className="chip-row" style={{ justifyContent: 'center', marginTop: 12 }}>
                  {FIXED_COST_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      className="chip"
                      onClick={() => openNewFcModal(p.name, p.paymentMethod, p.frequency)}
                    >
                      <Plus size={12} /> {p.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : (() => {
              const isScheduledInMonth = (fc: FixedCost) => {
                const startYM = toYearMonth(fc.startDate);
                const monthsSinceStart = diffMonths(startYM, targetYM);
                if (targetYM < startYM) return false;
                if (fc.endDate && targetYM > toYearMonth(fc.endDate)) return false;
                if (fc.frequency === 'once') return targetYM === startYM;
                if (fc.frequency === 'quarterly') return monthsSinceStart % 3 === 0;
                if (fc.frequency === 'semiannual') return monthsSinceStart % 6 === 0;
                if (fc.frequency === 'yearly') {
                  return parseYearMonth(targetYM).month === parseYearMonth(startYM).month;
                }
                return true;
              };

              const activeFixed = data.fixedCosts.filter(isScheduledInMonth);
              const otherMonthFixed = data.fixedCosts.filter((fc) => !isScheduledInMonth(fc));

              return (
                <>
                  {activeFixed.length === 0 ? (
                    <div className="empty-state">
                      {formatYearMonthJP(targetYM)} に予定されている固定費はありません
                    </div>
                  ) : (
                    <div className="event-list">
                      {activeFixed.map((fc) => {
                        const ov = data.fixedCostOverrides.find(
                          (o) => o.fixedCostId === fc.id && o.yearMonth === targetYM
                        );
                        const displayAmount = ov?.amount ?? fc.amount;
                        const isPaid = ov?.isPaid ?? false;
                        const isSkipped = ov?.isSkipped ?? false;
                        const cardName = fc.cardId
                          ? data.cards.find((c) => c.id === fc.cardId)?.name
                          : null;
                        const dayLabel = fc.paymentDay === 31 ? '月末' : `${fc.paymentDay}日`;
                        const freqLabel =
                          fc.frequency === 'monthly'
                            ? `毎月${dayLabel}`
                            : fc.frequency === 'quarterly'
                              ? `3か月ごと（${dayLabel}）`
                              : fc.frequency === 'semiannual'
                                ? `6か月ごと（${dayLabel}）`
                                : fc.frequency === 'yearly'
                                  ? `毎年（${Number(fc.startDate.slice(5, 7))}月${Number(fc.startDate.slice(8, 10))}日）`
                                  : `単発（${fc.startDate}）`;

                        const methodLabel =
                          fc.paymentMethod === 'card'
                            ? fc.deductFromBalance
                              ? `${cardName ?? 'カード・ペイディ'}払い（残高から自動引落）`
                              : `${cardName ?? 'カード・ペイディ'}経由（二重計上防止）`
                            : fc.paymentMethod === 'cash'
                              ? '現金払い（残高から自動引落）'
                              : `${data.settings.bankName} 直接引落`;

                        const affectsOwnBalance =
                          fc.paymentMethod === 'bank' ||
                          fc.paymentMethod === 'cash' ||
                          Boolean(fc.deductFromBalance);

                        return (
                          <div
                            key={fc.id}
                            style={{
                              padding: 14,
                              borderRadius: 14,
                              background: 'var(--bg-subtle)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 10,
                              opacity: isSkipped ? 0.65 : 1,
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                              }}
                            >
                              <div className="payment-label">
                                <PaymentImage name={fc.name} />
                                <div style={{ fontWeight: 700, fontSize: 15 }}>{fc.name}</div>
                                <div className="text-secondary" style={{ fontSize: 11 }}>
                                  {freqLabel} ／ {methodLabel}
                                </div>
                              </div>
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  aria-label="固定費を編集"
                                  onClick={() => openEditFcModal(fc)}
                                >
                                  <Edit3 size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  aria-label="固定費を削除"
                                  onClick={async () => {
                              if (fc.id && await confirmRemoval(fc.name, 'この固定費の月別設定も削除されます。')) {
                                void deleteFixedCost(fc.id);
                              }
                            }}
                                >
                                  <Trash2 size={15} color="var(--expense)" />
                                </button>
                              </div>
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                                background: 'var(--bg-card)',
                                padding: '10px 12px',
                                borderRadius: 12,
                              }}
                            >
                              <div>
                                <div className="text-muted" style={{ fontSize: 11 }}>
                                  {formatYearMonthJP(targetYM)} の予定額
                                </div>
                                {isSkipped ? (
                                  <div className="text-muted" style={{ fontSize: 14, fontWeight: 600 }}>
                                    今月はスキップ中
                                  </div>
                                ) : (
                                  <div className="amount-lg text-expense">
                                    {formatCurrency(displayAmount)}
                                  </div>
                                )}
                                <div className="chip-row" style={{ marginTop: 4 }}>
                                  {isSkipped ? (
                                    <span className="badge badge-tentative">今月は買わない</span>
                                  ) : (
                                    <>
                                      {affectsOwnBalance && (
                                        <span
                                          className={`badge ${
                                            isPaid ? 'badge-income' : 'badge-expense'
                                          }`}
                                        >
                                          {isPaid ? '支払済' : '支払予定'}
                                        </span>
                                      )}
                                      {!affectsOwnBalance && (
                                        <span className="badge badge-tentative">二重計上防止</span>
                                      )}
                                    </>
                                  )}
                                </div>
                              </div>

                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                {fc.id !== undefined && fc.frequency !== 'once' && (
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${
                                      isSkipped ? 'btn-primary' : 'btn-secondary'
                                    }`}
                                    onClick={() => toggleFixedCostSkipped(fc.id!, targetYM, !isSkipped)}
                                  >
                                    {isSkipped ? 'スキップ解除' : '今月スキップ'}
                                  </button>
                                )}
                                {!isSkipped && affectsOwnBalance && fc.id !== undefined && (
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={async () =>
                                      await confirmStatus(fc.name, targetYM, isPaid ? '未払い' : '支払い済み') &&
                                  toggleFixedCostPaid(fc.id!, targetYM, !isPaid, !isPaid)
                                    }
                                  >
                                    {isPaid ? '未払いへ戻す' : '支払済にする'}
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {otherMonthFixed.length > 0 && (
                    <div style={{ marginTop: 12 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm btn-block"
                        onClick={() => setShowOtherMonthFixed((v) => !v)}
                      >
                        {showOtherMonthFixed
                          ? `他の月の固定費を閉じる（${otherMonthFixed.length}件）`
                          : `他の月の固定費を見る（${otherMonthFixed.length}件）`}
                      </button>
                      {showOtherMonthFixed && (
                        <div className="event-list" style={{ marginTop: 8 }}>
                          {otherMonthFixed.map((fc) => (
                            <div
                              key={fc.id}
                              className="event-row"
                              style={{ justifyContent: 'space-between' }}
                            >
                              <div className="event-left payment-label">
                                <PaymentImage name={fc.name} />
                                <div className="event-title">{fc.name}</div>
                                <div className="event-meta">
                                  <span>
                                    {fc.frequency === 'yearly'
                                      ? `毎年 ${Number(fc.startDate.slice(5, 7))}月${Number(fc.startDate.slice(8, 10))}日`
                                      : fc.frequency === 'quarterly'
                                        ? `3か月ごと（開始 ${fc.startDate.slice(0, 7)}）`
                                        : fc.frequency === 'semiannual'
                                          ? `6か月ごと（開始 ${fc.startDate.slice(0, 7)}）`
                                          : `単発（${fc.startDate}）`}
                                  </span>
                                  <span>{formatCurrency(fc.amount)}</span>
                                </div>
                              </div>
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  aria-label="固定費を編集"
                                  onClick={() => openEditFcModal(fc)}
                                >
                                  <Edit3 size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  aria-label="固定費を削除"
                                  onClick={async () => {
                              if (fc.id && await confirmRemoval(fc.name, 'この固定費の月別設定も削除されます。')) {
                                void deleteFixedCost(fc.id);
                              }
                            }}
                                >
                                  <Trash2 size={15} color="var(--expense)" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              );
            })()}
          </div>

          {data.fixedCosts.length > 0 && (
            <div className="card" style={{ padding: 14 }}>
              <div className="stat-label" style={{ marginBottom: 8 }}>
                候補から素早く追加
              </div>
              <div className="chip-row">
                {FIXED_COST_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="chip"
                    onClick={() => openNewFcModal(p.name, p.paymentMethod, p.frequency)}
                  >
                    <Plus size={12} /> {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* === 4. アルバイト給料・臨時収入（シフト制対応） === */}
      {subTab === 'income' && (
        <>
          <div className="card">
            <div className="section-header">
              <h2 className="section-title">
                <Wallet size={16} color="var(--income)" /> 給料・臨時収入
              </h2>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => openNewIncModal()}
              >
                <Plus size={14} /> 追加
              </button>
            </div>

            {data.incomes.length === 0 ? (
              <div className="empty-state">
                バイト先と給料日（例：毎月10日）を登録し、毎月の給料額を月ごとに個別入力できます。
                <div className="chip-row" style={{ justifyContent: 'center', marginTop: 12 }}>
                  {INCOME_PRESETS.map((p) => (
                    <button
                      key={p.sourceName}
                      type="button"
                      className="chip"
                      onClick={() => openNewIncModal(p.sourceName, p.frequency)}
                    >
                      <Plus size={12} /> {p.sourceName}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="event-list">
                {data.incomes.map((inc) => {
                  const ov = data.incomeOverrides.find(
                    (o) => o.incomeId === inc.id && o.yearMonth === targetYM
                  );
                  const isPerMonth = inc.frequency === 'monthly' && inc.amountMode === 'per_month';
                  const hasEntryForMonth =
                    inc.frequency === 'once'
                      ? toYearMonth(inc.startDate) === targetYM
                      : isPerMonth
                        ? ov !== undefined && ov.amount !== undefined
                        : true;

                  const amount = ov?.amount ?? inc.amount;
                  const isConfirmed = ov?.isConfirmed ?? inc.isConfirmed;
                  const isReceived = ov?.isReceived ?? false;

                  return (
                    <div
                      key={inc.id}
                      style={{
                        padding: 14,
                        borderRadius: 14,
                        background: 'var(--bg-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 15 }}>{inc.sourceName}</div>
                          <div className="text-secondary" style={{ fontSize: 11 }}>
                            {inc.frequency === 'monthly'
                              ? `毎月${inc.payDay === 31 ? '月末' : `${inc.payDay}日`}払い・${
                                  isPerMonth ? 'シフト制（月ごと入力）' : '毎月固定額'
                                }`
                              : `臨時収入（${inc.startDate}）`}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label="給料先の設定を編集"
                            onClick={() => openEditIncModal(inc)}
                          >
                            <Edit3 size={15} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label="収入を削除"
                            onClick={async () => {
                              if (inc.id && await confirmRemoval(inc.sourceName, 'この入金の月別設定も削除されます。残高を戻す場合は先に未入金に変更してください。')) {
                                void deleteIncome(inc.id);
                              }
                            }}
                          >
                            <Trash2 size={15} color="var(--expense)" />
                          </button>
                        </div>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          background: 'var(--bg-card)',
                          padding: '10px 12px',
                          borderRadius: 12,
                        }}
                      >
                        <div>
                          <div className="text-muted" style={{ fontSize: 11 }}>
                            {formatYearMonthJP(targetYM)} の給料・入金額
                          </div>
                          {hasEntryForMonth ? (
                            <div
                              className={`amount-lg ${
                                isConfirmed ? 'text-income' : 'text-tentative'
                              }`}
                            >
                              {formatCurrency(amount, true)}
                            </div>
                          ) : (
                            <div className="text-muted" style={{ fontSize: 14, fontWeight: 600 }}>
                              未登録（自動コピーなし）
                            </div>
                          )}

                          {hasEntryForMonth && (
                            <div className="chip-row" style={{ marginTop: 4 }}>
                              <span
                                className={`badge ${
                                  isConfirmed ? 'badge-accent' : 'badge-tentative'
                                }`}
                              >
                                {isConfirmed ? '確定' : '概算'}
                              </span>
                              <span
                                className={`badge ${
                                  isReceived ? 'badge-income' : 'badge-tentative'
                                }`}
                              >
                                {isReceived ? '入金済' : '入金予定'}
                              </span>
                            </div>
                          )}
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => openMonthlyIncModal(inc, ov)}
                          >
                            {hasEntryForMonth ? '金額を編集' : '給料を登録'}
                          </button>
                          {hasEntryForMonth && inc.id !== undefined && (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                style={{ flex: 1, padding: '0 8px' }}
                                onClick={() =>
                                  toggleIncomeConfirmed(inc.id!, targetYM, !isConfirmed)
                                }
                              >
                                {isConfirmed ? '概算へ' : '確定へ'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                style={{ flex: 1, padding: '0 8px' }}
                                onClick={async () =>
                                  await confirmStatus(inc.sourceName, targetYM, isReceived ? '未入金' : '入金済み') &&
                                  toggleIncomeReceived(inc.id!, targetYM, !isReceived, !isReceived)
                                }
                              >
                                {isReceived ? '未入金へ' : '済へ'}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {data.incomes.length > 0 && (
            <div className="card" style={{ padding: 14 }}>
              <div className="stat-label" style={{ marginBottom: 8 }}>
                候補から素早く追加
              </div>
              <div className="chip-row">
                {INCOME_PRESETS.map((p) => (
                  <button
                    key={p.sourceName}
                    type="button"
                    className="chip"
                    onClick={() => openNewIncModal(p.sourceName, p.frequency)}
                  >
                    <Plus size={12} /> {p.sourceName}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* --- モーダル：カード登録・編集 --- */}
      <BottomSheet
        open={cardModalOpen}
        title={editingCardId ? 'カード情報を編集' : 'カード・ペイディを追加'}
        onClose={() => setCardModalOpen(false)}
      >
        <form onSubmit={handleSaveCard}>
          {!editingCardId && (
            <div className="form-group">
              <span className="form-label">初期登録候補から選択</span>
              <div className="chip-row">
                {CARD_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className={`chip ${cardName === p.name ? 'active' : ''}`}
                    onClick={() => {
                      setCardName(p.name);
                      setCardKind(p.kind);
                    }}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="form-group">
            <label className="form-label" htmlFor="card-name">
              カード・サービス名
            </label>
            <input
              id="card-name"
              className="form-input"
              required
              value={cardName}
              onChange={(e) => setCardName(e.target.value)}
              placeholder="例：PayPayカード（VISA）"
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="card-kind">
              種別
            </label>
            <select
              id="card-kind"
              className="form-select"
              value={cardKind}
              onChange={(e) => setCardKind(e.target.value as CardKind)}
            >
              <option value="credit">クレジットカード</option>
              <option value="paidy">ペイディ（後払い）</option>
            </select>
          </div>

          <div className="grid-2">
            <div className="form-group">
              <label className="form-label" htmlFor="card-closing">
                締め日（31=月末）
              </label>
              <input
                id="card-closing"
                className="form-input"
                type="number"
                min={1}
                max={31}
                value={closingDay}
                onChange={(e) => setClosingDay(e.target.value)}
                placeholder="31"
              />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="card-payday">
                引き落とし日（31=月末）
              </label>
              <input
                id="card-payday"
                className="form-input"
                type="number"
                min={1}
                max={31}
                required
                value={paymentDay}
                onChange={(e) => setPaymentDay(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="card-offset">
              引き落とし月（締め日基準）
            </label>
            <select
              id="card-offset"
              className="form-select"
              value={paymentOffset}
              onChange={(e) => setPaymentOffset(Number(e.target.value) as 1 | 2)}
            >
              <option value={1}>翌月払い（標準）</option>
              <option value={2}>翌々月払い</option>
            </select>
            <label className="row">
              <input
                type="checkbox"
                checked={inactive}
                onChange={(e) => setInactive(e.target.checked)}
              />
              利用停止中（未登録の警告を停止）
            </label>
          </div>

          <button type="submit" className="btn btn-primary btn-block">
            保存する
          </button>
        </form>
      </BottomSheet>

      {/* --- モーダル：月別請求額登録 --- */}
      <BottomSheet
        open={billModalOpen}
        title={`${billTargetCard?.name ?? ''}（${formatYearMonthJP(targetYM)}）`}
        onClose={() => setBillModalOpen(false)}
      >
        <form onSubmit={handleSaveBill}>
          <div className="form-group">
            <label className="form-label" htmlFor="bill-amount">
              請求金額（円）
            </label>
            <input
              id="bill-amount"
              className="form-input"
              type="number"
              inputMode="numeric"
              min={0}
              required
              value={billAmount}
              onChange={(e) => setBillAmount(e.target.value)}
              placeholder="例：32400"
              autoFocus
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="bill-date">
              引き落とし日
            </label>
            <input
              id="bill-date"
              className="form-input"
              type="date"
              required
              value={billDate}
              onChange={(e) => setBillDate(e.target.value)}
            />
          </div>

          <div className="form-group">
            <div className="switch-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>確定金額として扱う</div>
                <div className="text-secondary" style={{ fontSize: 11 }}>
                  OFFにすると「概算」としてグレー表示されます
                </div>
              </div>
              <button
                type="button"
                className={`switch-toggle ${billConfirmed ? 'on' : ''}`}
                aria-label="確定金額の切替"
                onClick={() => setBillConfirmed((v) => !v)}
              />
            </div>
          </div>

          {billTargetCard?.kind === 'paidy' && (
            <div className="form-group">
              <div className="switch-row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>iPhone分割払いを含む合計額</div>
                  <div className="text-secondary" style={{ fontSize: 11 }}>
                    ONにすると同月の分割払いとの二重計上を自動防止します
                  </div>
                </div>
                <button
                  type="button"
                  className={`switch-toggle ${billIncludesInstallments ? 'on' : ''}`}
                  aria-label="分割払い込みの切替"
                  onClick={() => setBillIncludesInstallments((v) => !v)}
                />
              </div>
            </div>
          )}

          {pastBill ? (
            <PastField />
          ) : (
            <>
              {' '}
              <div className="form-group">
                <div className="switch-row">
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>支払い済み</div>
                    <div className="text-secondary" style={{ fontSize: 11 }}>
                      引き落としが完了している場合はON
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`switch-toggle ${billPaid ? 'on' : ''}`}
                    aria-label="支払い済みの切替"
                    onClick={async () => {
                      if (
                        billTargetCard &&
                        (await confirmStatus(
                          billTargetCard.name,
                          targetYM,
                          billPaid ? '未払い' : '支払い済み'
                        ))
                      )
                        setBillPaid(!billPaid);
                    }}
                  />
                </div>
              </div>
              {billPaid && (
                <div className="form-group">
                  <div className="switch-row">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>口座残高に反映済み</div>
                      <div className="text-secondary" style={{ fontSize: 11 }}>
                        ONにすると今後の残高予測から二重引き落とししません
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`switch-toggle ${billReflected ? 'on' : ''}`}
                      aria-label="残高反映済みの切替"
                      onClick={() => setBillReflected((v) => !v)}
                    />
                  </div>
                </div>
              )}
            </>
          )}
          <button type="submit" className="btn btn-primary btn-block">
            請求額を保存
          </button>
          {editingBill?.id && (
            <button
              type="button"
              className="btn btn-secondary btn-block"
              onClick={async () => {
                if (
                  await confirmRemoval(
                    targetYM + ' の請求',
                    '現在残高は維持します。自動反映分を戻すには先に未払いへ変更してください。'
                  )
                ) {
                  await deleteCardBill(editingBill.id!);
                  setBillModalOpen(false);
                }
              }}
            >
              この月の請求を削除
            </button>
          )}
        </form>
      </BottomSheet>

      {/* --- モーダル：分割払い --- */}
      <BottomSheet
        open={instModalOpen}
        title={editingInstId ? '分割払いを編集' : '分割払いを登録'}
        onClose={() => setInstModalOpen(false)}
      >
        <form onSubmit={handleSaveInst}>
          <div className="form-group">
            <label className="form-label" htmlFor="inst-product">
              商品名
            </label>
            <input
              id="inst-product"
              className="form-input"
              required
              value={instProduct}
              onChange={(e) => setInstProduct(e.target.value)}
              placeholder="例：iPhone 分割払い"
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="inst-provider">
              サービス名
            </label>
            <input
              id="inst-provider"
              className="form-input"
              value={instProvider}
              onChange={(e) => setInstProvider(e.target.value)}
              placeholder="ペイディあと払いプランApple専用"
            />
          </div>

          <div className="grid-2">
            <div className="form-group">
              <label className="form-label" htmlFor="inst-total">
                購入総額（円）
              </label>
              <input
                id="inst-total"
                className="form-input"
                type="number"
                inputMode="numeric"
                required
                value={instTotal}
                onChange={(e) => setInstTotal(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="inst-monthly">
                毎月の支払額（円）
              </label>
              <input
                id="inst-monthly"
                className="form-input"
                type="number"
                inputMode="numeric"
                required
                value={instMonthly}
                onChange={(e) => setInstMonthly(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="form-group">
              <label className="form-label" htmlFor="inst-start">
                支払開始月
              </label>
              <input
                id="inst-start"
                className="form-input"
                type="month"
                required
                value={instStartYM}
                onChange={(e) => setInstStartYM(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="inst-day">
                毎月の支払日
              </label>
              <input
                id="inst-day"
                className="form-input"
                type="number"
                min={1}
                max={31}
                required
                value={instPayDay}
                onChange={(e) => setInstPayDay(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="form-group">
              <label className="form-label" htmlFor="inst-count">
                分割回数
              </label>
              <input
                id="inst-count"
                className="form-input"
                type="number"
                min={1}
                required
                value={instTotalCount}
                onChange={(e) => setInstTotalCount(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="inst-paid">
                支払い済み回数
              </label>
              <input
                id="inst-paid"
                className="form-input"
                type="number"
                min={0}
                required
                value={instPaidCount}
                onChange={(e) => setInstPaidCount(e.target.value)}
              />
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-block">
            分割払いを保存
          </button>
        </form>
      </BottomSheet>

      {/* --- モーダル：固定費 --- */}
      <BottomSheet
        open={fcModalOpen}
        title={editingFc ? '固定費を編集' : '固定費・サブスクを追加'}
        onClose={() => setFcModalOpen(false)}
      >
        <form onSubmit={handleSaveFc}>
          {editingFc && editingFc.frequency !== 'once' && (
            <div className="form-group">
              <span className="form-label">変更の適用範囲</span>
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-btn ${fcScope === 'this_month_only' ? 'active' : ''}`}
                  onClick={() => setFcScope('this_month_only')}
                >
                  {formatYearMonthJP(targetYM)}のみ変更
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${fcScope === 'this_and_future' ? 'active' : ''}`}
                  onClick={() => setFcScope('this_and_future')}
                >
                  今月以降すべて変更
                </button>
              </div>
            </div>
          )}

          <div className="form-group">
            <label className="form-label" htmlFor="fc-name">
              サービス名
            </label>
            <input
              id="fc-name"
              className="form-input"
              required
              value={fcName}
              onChange={(e) => setFcName(e.target.value)}
              placeholder="例：povo / Apple Music"
            />
          </div>

          <div className={fcFreq === 'once' ? '' : 'grid-2'}>
            <div className="form-group">
              <label className="form-label" htmlFor="fc-amount">
                金額（円）
              </label>
              <input
                id="fc-amount"
                className="form-input"
                type="number"
                inputMode="numeric"
                required
                value={fcAmount}
                onChange={(e) => setFcAmount(e.target.value)}
              />
            </div>
            {fcFreq !== 'once' && (
              <div className="form-group">
                <label className="form-label" htmlFor="fc-day">
                  支払日（31=月末）
                </label>
                <input
                  id="fc-day"
                  className="form-input"
                  type="number"
                  min={1}
                  max={31}
                  required
                  value={fcPayDay}
                  onChange={(e) => setFcPayDay(e.target.value)}
                  placeholder="例：12"
                />
              </div>
            )}
          </div>

          {(!editingFc || fcScope === 'this_and_future') && (
            <>
              <div className="form-group">
                <label className="form-label" htmlFor="fc-method">
                  支払方法（二重計上防止）
                </label>
                <select
                  id="fc-method"
                  className="form-select"
                  value={fcMethod}
                  onChange={(e) => setFcMethod(e.target.value as FixedCostPaymentMethod)}
                >
                  <option value="bank">{data.settings.bankName}から直接引き落とし</option>
                  <option value="cash">現金（口座残高から自動で引く）</option>
                  <option value="card">カード・ペイディ経由</option>
                </select>
              </div>

              {fcMethod === 'card' && data.cards.length > 0 && (
                <div className="form-group">
                  <label className="form-label" htmlFor="fc-card">
                    利用カード・ペイディ
                  </label>
                  <select
                    id="fc-card"
                    className="form-select"
                    value={fcCardId}
                    onChange={(e) => setFcCardId(e.target.value)}
                  >
                    <option value="">カード・ペイディ未指定</option>
                    {data.cards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {fcMethod === 'card' && (
                <div className="form-group">
                  <div className="switch-row">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>残高から自動で引き落とす</div>
                      <div className="text-secondary" style={{ fontSize: 11 }}>
                        カード・ペイディの請求額とは分けて管理する場合にON
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`switch-toggle ${fcDeductFromBalance ? 'on' : ''}`}
                      aria-label="残高から自動で引き落とす切替"
                      onClick={() => setFcDeductFromBalance((v) => !v)}
                    />
                  </div>
                </div>
              )}

              <div className="form-group">
                <label className="form-label" htmlFor="fc-freq">
                  繰り返し頻度
                </label>
                <select
                  id="fc-freq"
                  className="form-select"
                  value={fcFreq}
                  onChange={(e) => setFcFreq(e.target.value as FixedCostFrequency)}
                >
                  <option value="monthly">毎月</option>
                  <option value="quarterly">3か月ごと（定期券など）</option>
                  <option value="semiannual">6か月ごと（定期券など）</option>
                  <option value="yearly">毎年</option>
                  <option value="once">単発（飲み会・都度購入など）</option>
                </select>
              </div>

              <div className="grid-2">
                <div className="form-group">
                  <label className="form-label" htmlFor="fc-start">
                    {fcFreq === 'once' ? '支払日' : '開始日'}
                  </label>
                  <input
                    id="fc-start"
                    className="form-input"
                    type="date"
                    required
                    value={fcStartDate}
                    onChange={(e) => setFcStartDate(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="fc-end">
                    終了日（任意）
                  </label>
                  <input
                    id="fc-end"
                    className="form-input"
                    type="date"
                    value={fcEndDate}
                    onChange={(e) => setFcEndDate(e.target.value)}
                  />
                </div>
              </div>
            </>
          )}

          <div className="form-group">
            <div className="switch-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>確定金額</div>
                <div className="text-secondary" style={{ fontSize: 11 }}>
                  金額が変動する場合はOFF（概算）
                </div>
              </div>
              <button
                type="button"
                className={`switch-toggle ${fcConfirmed ? 'on' : ''}`}
                aria-label="固定費の確定切替"
                onClick={() => setFcConfirmed((v) => !v)}
              />
            </div>
          </div>

          {!editingFc &&
            fcFreq === 'once' &&
            (fcMethod !== 'card' || fcDeductFromBalance) &&
            needsChoice(fcStartDate, fcAmount) && <PastField />}
          <button type="submit" className="btn btn-primary btn-block">
            保存する
          </button>
        </form>
      </BottomSheet>

      {/* --- モーダル：給料先（基本情報）・臨時収入の登録・編集 --- */}
      <BottomSheet
        open={incModalOpen}
        title={editingInc ? '給料先・収入設定を編集' : '給料先・臨時収入を追加'}
        onClose={() => setIncModalOpen(false)}
      >
        <form onSubmit={handleSaveInc}>
          <div className="form-group">
            <label className="form-label" htmlFor="inc-name">
              アルバイト先・収入名
            </label>
            <input
              id="inc-name"
              className="form-input"
              required
              value={incName}
              onChange={(e) => setIncName(e.target.value)}
              placeholder="例：アルバイトの給料"
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="inc-freq">
              種別
            </label>
            <select
              id="inc-freq"
              className="form-select"
              value={incFreq}
              onChange={(e) => setIncFreq(e.target.value as IncomeFrequency)}
            >
              <option value="monthly">毎月の給料（給料日を固定）</option>
              <option value="once">臨時収入（単発）</option>
            </select>
          </div>

          {incFreq === 'monthly' && (
            <div className="form-group">
              <span className="form-label">毎月の金額の扱い</span>
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-btn ${incAmountMode === 'per_month' ? 'active' : ''}`}
                  onClick={() => setIncAmountMode('per_month')}
                >
                  シフト制（月ごと入力）
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${incAmountMode === 'fixed' ? 'active' : ''}`}
                  onClick={() => setIncAmountMode('fixed')}
                >
                  毎月固定額
                </button>
              </div>
              {incAmountMode === 'per_month' && (
                <span className="text-secondary" style={{ fontSize: 11 }}>
                  翌月へ金額を自動コピーせず、月ごとに「給料を登録」から入力します。
                </span>
              )}
            </div>
          )}

          <div className="grid-2">
            {(incFreq === 'once' || incAmountMode === 'fixed') && (
              <div className="form-group">
                <label className="form-label" htmlFor="inc-amount">
                  金額（円）
                </label>
                <input
                  id="inc-amount"
                  className="form-input"
                  type="number"
                  inputMode="numeric"
                  required
                  value={incAmount}
                  onChange={(e) => setIncAmount(e.target.value)}
                />
              </div>
            )}

            {incFreq === 'monthly' && (
              <div className="form-group">
                <label className="form-label" htmlFor="inc-day">
                  毎月の給料日（31=月末）
                </label>
                <input
                  id="inc-day"
                  className="form-input"
                  type="number"
                  min={1}
                  max={31}
                  required
                  value={incPayDay}
                  onChange={(e) => setIncPayDay(e.target.value)}
                />
              </div>
            )}
          </div>

          {incFreq === 'once' && (
            <div className="form-group">
              <label className="form-label" htmlFor="inc-start">
                入金日
              </label>
              <input
                id="inc-start"
                className="form-input"
                type="date"
                required
                value={incStartDate}
                onChange={(e) => setIncStartDate(e.target.value)}
              />
            </div>
          )}

          {incFreq === 'monthly' && (
            <div className="grid-2">
              <div className="form-group">
                <label className="form-label" htmlFor="inc-start-m">
                  開始日
                </label>
                <input
                  id="inc-start-m"
                  className="form-input"
                  type="date"
                  required
                  value={incStartDate}
                  onChange={(e) => setIncStartDate(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="inc-end">
                  終了日（任意）
                </label>
                <input
                  id="inc-end"
                  className="form-input"
                  type="date"
                  value={incEndDate}
                  onChange={(e) => setIncEndDate(e.target.value)}
                />
              </div>
            </div>
          )}

          {!editingInc && incFreq === 'once' && needsChoice(incStartDate, incAmount) && <PastField />}
          <button type="submit" className="btn btn-primary btn-block">
            保存する
          </button>
        </form>
      </BottomSheet>

      {/* --- モーダル：月別給料額の登録・編集 --- */}
      <BottomSheet
        open={monthlyIncModalOpen}
        title={`${monthlyIncTarget?.sourceName ?? ''}（${formatYearMonthJP(targetYM)}）`}
        onClose={() => setMonthlyIncModalOpen(false)}
      >
        <form onSubmit={handleSaveMonthlyInc}>
          <div className="form-group">
            <label className="form-label" htmlFor="m-inc-amount">
              この月の給料・入金額（円）
            </label>
            <input
              id="m-inc-amount"
              className="form-input"
              type="number"
              inputMode="numeric"
              min={0}
              required
              value={monthlyIncAmount}
              onChange={(e) => setMonthlyIncAmount(e.target.value)}
              placeholder="例：53000"
              autoFocus
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="m-inc-date">
              入金日（給料日）
            </label>
            <input
              id="m-inc-date"
              className="form-input"
              type="date"
              required
              value={monthlyIncDate}
              onChange={(e) => setMonthlyIncDate(e.target.value)}
            />
          </div>

          <div className="form-group">
            <div className="switch-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>確定金額として扱う</div>
                <div className="text-secondary" style={{ fontSize: 11 }}>
                  シフト確定前などはOFF（概算）にしておけます
                </div>
              </div>
              <button
                type="button"
                className={`switch-toggle ${monthlyIncConfirmed ? 'on' : ''}`}
                aria-label="給料確定の切替"
                onClick={() => setMonthlyIncConfirmed((v) => !v)}
              />
            </div>
          </div>

          {pastIncome ? (
            <PastField />
          ) : (
            <>
              {' '}
              <div className="form-group">
                <div className="switch-row">
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>入金済み</div>
                    <div className="text-secondary" style={{ fontSize: 11 }}>
                      予定日当日になると自動で現在残高にも反映されます
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`switch-toggle ${monthlyIncReceived ? 'on' : ''}`}
                    aria-label="入金済みの切替"
                    onClick={async () => {
                      if (
                        monthlyIncTarget &&
                        (await confirmStatus(
                          monthlyIncTarget.sourceName,
                          targetYM,
                          monthlyIncReceived ? '未入金' : '入金済み'
                        ))
                      )
                        setMonthlyIncReceived(!monthlyIncReceived);
                    }}
                  />
                </div>
              </div>
              {monthlyIncReceived && (
                <div className="form-group">
                  <div className="switch-row">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>口座残高に反映済み</div>
                      <div className="text-secondary" style={{ fontSize: 11 }}>
                        ONにすると今後の残高予測に二重加算されません
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`switch-toggle ${monthlyIncReflected ? 'on' : ''}`}
                      aria-label="残高反映済みの切替"
                      onClick={() => setMonthlyIncReflected((v) => !v)}
                    />
                  </div>
                </div>
              )}
            </>
          )}
          <button type="submit" className="btn btn-primary btn-block">
            この月の給料を保存
          </button>
        </form>
      </BottomSheet>
    </>
  );
};
