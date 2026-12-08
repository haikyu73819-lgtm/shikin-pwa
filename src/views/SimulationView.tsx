import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Calculator, CheckCircle2, Info } from 'lucide-react';
import { simulateCardPurchase } from '../logic/cashflow';
import {
  estimateFirstPaymentDate,
  formatCurrency,
  formatShortDate,
  formatYearMonthJP,
} from '../logic/dateUtils';
import type { AllFinancialData } from '../types/models';

interface SimulationViewProps {
  data: AllFinancialData;
  today: string;
  onGoToPayments: () => void;
}

const INSTALLMENT_OPTIONS = [1, 2, 3, 6, 10, 12, 24];
const QUICK_AMOUNTS = [3000, 5000, 10000, 30000, 50000];

export const SimulationView: React.FC<SimulationViewProps> = ({
  data,
  today,
  onGoToPayments,
}) => {
  const [selectedCardId, setSelectedCardId] = useState<number>(data.cards[0]?.id ?? 0);
  const [amountStr, setAmountStr] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(today);
  const [installmentCount, setInstallmentCount] = useState(1);
  const [firstPaymentDate, setFirstPaymentDate] = useState(today);

  const selectedCard = useMemo(
    () => data.cards.find((c) => c.id === selectedCardId) ?? data.cards[0] ?? null,
    [data.cards, selectedCardId]
  );

  useEffect(() => {
    if (purchaseDate && selectedCard && selectedCard.id !== undefined) {
      if (selectedCardId !== selectedCard.id) {
        setSelectedCardId(selectedCard.id);
      }
      const estimated = estimateFirstPaymentDate(
        purchaseDate,
        selectedCard.closingDay,
        selectedCard.paymentDay,
        selectedCard.paymentMonthOffset
      );
      setFirstPaymentDate(estimated);
    }
  }, [selectedCard, purchaseDate]);

  const numericAmount = Number(amountStr);
  const invalidAmount = !Number.isSafeInteger(numericAmount) || numericAmount <= 0;
  const invalidDate = !purchaseDate || !firstPaymentDate || purchaseDate < today || firstPaymentDate < purchaseDate;

  const result = useMemo(() => {
    if (!selectedCard || selectedCard.id === undefined || invalidAmount || invalidDate) return null;
    return simulateCardPurchase(
      data,
      {
        cardId: selectedCard.id,
        amount: numericAmount,
        purchaseDate,
        installmentCount,
        firstPaymentDate,
      },
      today
    );
  }, [data, selectedCard, numericAmount, purchaseDate, installmentCount, firstPaymentDate, today, invalidAmount, invalidDate]);

  if (data.cards.length === 0) {
    return (
      <div className="card">
        <div className="empty-state">
          <Calculator size={28} color="var(--accent)" style={{ marginBottom: 8 }} />
          <div>シミュレーションを使うには、先にカードまたはペイディを登録してください。</div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 14 }}
            onClick={onGoToPayments}
          >
            支払い画面でカードを登録する
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="card">
        <div className="section-header">
          <h2 className="section-title">
            <Calculator size={16} color="var(--accent)" /> カード利用シミュレーション
          </h2>
          <span className="badge badge-accent">データ変更なし</span>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="sim-card">
            利用するカード
          </label>
          <select
            id="sim-card"
            className="form-select"
            value={selectedCard?.id ?? ''}
            onChange={(e) => setSelectedCardId(Number(e.target.value))}
          >
            {data.cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="sim-amount">
            購入予定金額（円）
          </label>
          <input
            id="sim-amount"
            className="form-input"
            type="number"
            inputMode="numeric"
            min={0}
            value={amountStr}
            onChange={(e) => setAmountStr(e.target.value)}
            placeholder="例：15000"
          />
          <div className="chip-row" style={{ marginTop: 6 }}>
            {QUICK_AMOUNTS.map((v) => (
              <button
                key={v}
                type="button"
                className="chip"
                onClick={() => setAmountStr(String(v))}
              >
                +¥{v.toLocaleString('ja-JP')}
              </button>
            ))}
          </div>
        </div>

        <div className="grid-2">
          <div className="form-group">
            <label className="form-label" htmlFor="sim-purchase-date">
              購入予定日
            </label>
            <input
              id="sim-purchase-date"
              className="form-input"
              type="date"
              value={purchaseDate}
              min={today}
              onChange={(e) => setPurchaseDate(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="sim-count">
              支払回数
            </label>
            <select
              id="sim-count"
              className="form-select"
              value={installmentCount}
              onChange={(e) => setInstallmentCount(Number(e.target.value))}
            >
              {INSTALLMENT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? '1回払い' : `${n}回払い`}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-group" style={{ marginBottom: 4 }}>
          <label className="form-label" htmlFor="sim-pay-date">
            初回引き落とし予定日（締め日から自動計算・変更可）
          </label>
          <input
            id="sim-pay-date"
            className="form-input"
            type="date"
            value={firstPaymentDate}
            min={purchaseDate || today}
            onChange={(e) => setFirstPaymentDate(e.target.value)}
          />
          {invalidDate && <p role="status" className="text-danger">購入予定日は今日以降、引き落とし日は購入日以降を選んでください。</p>}
          {amountStr && invalidAmount && <p role="status" className="text-danger">購入金額は1円以上の整数で入力してください。</p>}
        </div>
      </div>

      {/* シミュレーション結果 */}
      {result && (
        <div className={`card ${result.hasShortfall ? 'card-danger' : 'card-accent'}`}>
          <div className="section-header">
            <h2 className="section-title">
              {result.hasShortfall ? (
                <>
                  <AlertTriangle size={18} color="var(--danger)" />
                  <span className="text-danger">残高不足が発生します</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={18} color="var(--income)" />
                  <span>残高不足は発生しません</span>
                </>
              )}
            </h2>
            <span className="badge badge-accent">
              {formatShortDate(result.firstPaymentDate)}
            </span>
          </div>

          {result.isInstallmentEstimate && (
            <div className="note-box" style={{ marginBottom: 12, display: 'flex', gap: 6 }}>
              <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                分割手数料を含まない概算です（初回{' '}
                {formatCurrency(result.monthlyAddition)}／計{installmentCount}回）。
              </span>
            </div>
          )}

          {/* 請求予定額の変化 */}
          <div className="stat-tile" style={{ background: 'var(--bg-card)', marginBottom: 10 }}>
            <span className="stat-label">
              {result.cardName}（{formatYearMonthJP(result.firstPaymentYearMonth)}）の請求予定額
            </span>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                marginTop: 4,
              }}
            >
              <span className="amount-md text-secondary">
                {formatCurrency(result.beforeBillAmount)}
              </span>
              <ArrowRight size={16} color="var(--text-muted)" />
              <span className="amount-lg text-expense">
                {formatCurrency(result.afterBillAmount)}
              </span>
            </div>
          </div>

          {/* 引き落とし後の予測残高 */}
          <div className="stat-tile" style={{ background: 'var(--bg-card)', marginBottom: 10 }}>
            <span className="stat-label">
              {formatShortDate(result.firstPaymentDate)}の引き落とし直後の予測残高（同日の入金前）
            </span>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                marginTop: 4,
              }}
            >
              <span className="amount-md text-secondary">
                {formatCurrency(result.beforeBalanceAfterPayment)}
              </span>
              <ArrowRight size={16} color="var(--text-muted)" />
              <span
                className={`amount-lg ${
                  result.afterBalanceAfterPayment < 0 ? 'text-danger' : 'text-income'
                }`}
              >
                {formatCurrency(result.afterBalanceAfterPayment)}
              </span>
            </div>
          </div>

          {result.isInstallmentEstimate && (
            <details className="payment-preview">
              <summary>各回の引き落とし日と金額（全{installmentCount}回）</summary>
              <ol>
                {result.scheduledPaymentDates.map((payment, index) => (
                  <li key={payment.date}>
                    <span>{index + 1}回目　<time dateTime={payment.date}>{payment.date.replace(/-/g, '/')}</time></span>
                    <strong>{formatCurrency(payment.amount)}</strong>
                  </li>
                ))}
              </ol>
            </details>
          )}
          {/* 自由に使える金額の変化 */}
          <div className="grid-2" style={{ marginBottom: result.firstShortfall ? 10 : 0 }}>
            <div className="stat-tile" style={{ background: 'var(--bg-card)' }}>
              <span className="stat-label">今月末まで使える金額</span>
              <div className="amount-md">
                {formatCurrency(result.spendableAfter.untilMonthEnd)}
              </div>
              <span
                className={
                  result.spendableDiffMonthEnd < 0 ? 'text-expense' : 'text-secondary'
                }
                style={{ fontSize: 11 }}
              >
                変化：{formatCurrency(result.spendableDiffMonthEnd, true)}
              </span>
            </div>
            <div className="stat-tile" style={{ background: 'var(--bg-card)' }}>
              <span className="stat-label">次の給料日まで</span>
              <div className="amount-md">
                {formatCurrency(result.spendableAfter.untilNextPayday)}
              </div>
              <span
                className={
                  result.spendableDiffNextPayday < 0 ? 'text-expense' : 'text-secondary'
                }
                style={{ fontSize: 11 }}
              >
                変化：{formatCurrency(result.spendableDiffNextPayday, true)}
              </span>
            </div>
          </div>

          {result.firstShortfall && (
            <div
              style={{
                background: 'var(--bg-card)',
                border: '1px solid var(--danger-border)',
                borderRadius: 12,
                padding: 12,
                fontSize: 13,
              }}
            >
              <strong className="text-danger">
                {formatShortDate(result.firstShortfall.date)} に{' '}
                {formatCurrency(result.firstShortfall.shortfallAmount)} 不足する見込みです
              </strong>
              <div className="text-secondary" style={{ fontSize: 12, marginTop: 4 }}>
                原因：{result.firstShortfall.causeEvent.title}（当日までに{' '}
                {formatCurrency(result.firstShortfall.requiredDeposit)} の入金が必要）
              </div>
            </div>
          )}

          <div className="note-box" style={{ marginTop: 12 }}>
            ※この画面の試算はシミュレーション専用です。実際の登録データには一切反映されません。
          </div>
        </div>
      )}
    </>
  );
};
