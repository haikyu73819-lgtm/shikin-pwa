import { Outlook, Advice, price } from '../components/Planner';
import { gaps, recommendPlan, type Gap } from '../logic/planner';
import { addMonths, resolveDayInMonth, parseYearMonth } from '../logic/dateUtils';
function nextMonth(date: string) {
  const { year, month } = parseYearMonth(addMonths(toYearMonth(date), 1));
  return resolveDayInMonth(year, month, Number(date.slice(-2)));
}
import { calculateProjection } from '../logic/cashflow';
import { diffMonths, toYearMonth } from '../logic/dateUtils';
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
  initial?: string[];
  openGap: (item: Gap) => void;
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
  initial = [],
  openGap,
}) => {
  const [selectedCardId, setSelectedCardId] = useState<number>(
    initial.length ? 0 : (data.cards[0]?.id ?? 0)
  );

  const [ids, setIds] = useState(initial);
  const items = (data.settings.wishes ?? []).filter((x) => !x.purchased);
  const chosen = items.filter((x) => ids.includes(x.id));
  const [manual, setManual] = useState('');
  const [fee, setFee] = useState('');
  const amountStr = chosen.length
    ? chosen.some((x) => x.amount == null)
      ? ''
      : String(chosen.reduce((sum, x) => sum + x.amount!, 0))
    : manual;
  function setAmountStr(v: string) {
    setIds([]);
    setManual(v);
  }

  const [purchaseDate, setPurchaseDate] = useState(today);
  const [installmentCount, setInstallmentCount] = useState(1);
  const [firstPaymentDate, setFirstPaymentDate] = useState(today);

  const selectedCard = data.cards.find((c) => c.id === selectedCardId);
  const base = useMemo(() => calculateProjection(data, today, [], 11, null), [data, today]);
  const available = base.spendable.untilNextPayday;
  useEffect(() => {
    if (!selectedCard) setFirstPaymentDate(purchaseDate);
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
  const invalidAmount =
    !Number.isSafeInteger(numericAmount + Number(fee)) ||
    Number(fee) < 0 ||
    !Number.isSafeInteger(numericAmount) ||
    numericAmount <= 0;
  const invalidDate =
    !purchaseDate ||
    !firstPaymentDate ||
    firstPaymentDate > addMonths(toYearMonth(today), 120) + '-31' ||
    purchaseDate < today ||
    firstPaymentDate < purchaseDate;

  const results = useMemo(() => {
    if (invalidAmount || invalidDate || data.settings.currentBalance === null) return null;
    const count = installmentCount === 1 ? 3 : installmentCount;
    const laterPurchase = nextMonth(purchaseDate);
    const laterDate =
      selectedCard &&
      firstPaymentDate ===
        estimateFirstPaymentDate(
          purchaseDate,
          selectedCard.closingDay,
          selectedCard.paymentDay,
          selectedCard.paymentMonthOffset
        )
        ? estimateFirstPaymentDate(
            laterPurchase,
            selectedCard.closingDay,
            selectedCard.paymentDay,
            selectedCard.paymentMonthOffset
          )
        : nextMonth(firstPaymentDate);
    const horizon = Math.max(11, diffMonths(toYearMonth(today), toYearMonth(laterDate)) + count - 1);
    const simulate = (n: number, later = false) =>
      simulateCardPurchase(
        data,
        {
          cardId: selectedCard?.id ?? 0,
          amount: numericAmount + (n > 1 ? Number(fee) : 0),
          purchaseDate: later ? laterPurchase : purchaseDate,
          installmentCount: n,
          firstPaymentDate: later ? laterDate : firstPaymentDate,
        },
        today,
        horizon
      );
    return {
      single: simulate(1),
      parts: simulate(count),
      later: simulate(installmentCount, true),
      laterPurchase,
      horizon,
      count,
    };
  }, [
    data,
    invalidAmount,
    invalidDate,
    today,
    purchaseDate,
    firstPaymentDate,
    selectedCard,
    installmentCount,
    numericAmount,
    fee,
  ]);
  const result = installmentCount === 1 ? results?.single : results?.parts;

  const advice = useMemo(
    () =>
      results && (selectedCard || installmentCount > 1)
        ? recommendPlan(
            data,
            today,
            numericAmount + (installmentCount > 1 ? Number(fee) : 0),
            installmentCount,
            selectedCardId
          )
        : null,
    [results, data, today, numericAmount, fee, installmentCount, selectedCardId, selectedCard]
  );
  const incomplete = gaps(data, today, (results?.horizon ?? 11) + 1).length > 0;
  const minimum = (p: ReturnType<typeof calculateProjection>) =>
    p.events.reduce((m, e) => Math.min(m, e.balanceAfter), p.currentBalance);

  return (
    <>
      <section className="pay-summary">
        <div className="eyebrow">自由に使える金額</div>
        <div className="pay-total">
          {data.settings.currentBalance === null ? '残高未登録' : formatCurrency(available)}
        </div>
      </section>
      <div className="card">
        <div className="section-header">
          <h2 className="section-title">
            <Calculator size={16} color="var(--accent)" /> 購入シミュレーション
          </h2>
          <span className="badge badge-accent">データ変更なし</span>
        </div>

        <div className="form-group">
          {items.length > 0 && (
            <details className="planner" open={!!chosen.length}>
              <summary>欲しいものから選択 · {chosen.length}件</summary>
              {items.map((w) => (
                <label className="wish-preview" key={w.id}>
                  <input
                    type="checkbox"
                    disabled={w.amount == null}
                    checked={ids.includes(w.id)}
                    onChange={(e) =>
                      setIds(e.target.checked ? [...ids, w.id] : ids.filter((id) => id !== w.id))
                    }
                  />
                  <span>{w.name}</span>
                  <strong>{price(w)}</strong>
                </label>
              ))}
              <small>金額未定の商品はリストで金額を登録してください。</small>
            </details>
          )}
          {chosen.length > 0 && (
            <p className="planner">
              {chosen.map((w) => w.name).join(' ＋ ')} · 合計 {formatCurrency(Number(amountStr))}
            </p>
          )}
          <label className="form-label" htmlFor="sim-card">
            支払い方法
          </label>
          <select
            id="sim-card"
            className="form-select"
            value={selectedCard?.id ?? 0}
            onChange={(e) => {
              setSelectedCardId(Number(e.target.value));
              setFee('');
            }}
          >
            <option value={0}>直接払い（カードなし）</option>
            {data.cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {!data.cards.length && (
          <button className="btn btn-secondary" onClick={onGoToPayments}>
            カードを登録
          </button>
        )}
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
              <button key={v} type="button" className="chip" onClick={() => setAmountStr(String(v))}>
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
              onChange={(e) => {
                setInstallmentCount(Number(e.target.value));
                setFee('');
              }}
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
            初回支払日（開始月・日を指定）
          </label>
          <input
            id="sim-pay-date"
            className="form-input"
            type="date"
            value={firstPaymentDate}
            min={purchaseDate || today}
            onChange={(e) => setFirstPaymentDate(e.target.value)}
          />
          <label className="form-label">
            分割手数料の総額（任意・比較用 {installmentCount === 1 ? 3 : installmentCount}回）
            <input
              className="form-input"
              type="number"
              inputMode="numeric"
              min="0"
              placeholder="空欄なら手数料を除外"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
            />
          </label>
          {!invalidAmount && (
            <div className="planner">
              <Advice data={data} projection={base} amount={numericAmount} />
            </div>
          )}
          {invalidDate && (
            <p role="status" className="text-danger">
              購入予定日は今日以降、初回支払日は購入日以降で10年以内を選んでください。
            </p>
          )}
          {amountStr && invalidAmount && (
            <p role="status" className="text-danger">
              購入金額は1円以上の整数で入力してください。
            </p>
          )}
        </div>
      </div>

      {/* シミュレーション結果 */}
      {data.settings.currentBalance === null && (
        <div className="callout">設定で口座残高を登録すると試算できます。</div>
      )}
      {results && result && (
        <section className="card">
          {advice !== null && (
            <div className="planner advice">
              <small>
                {result.cardName} · {installmentCount}回の買い時（初回日を自動計算）
              </small>
              {!advice ? (
                '12か月以内の購入は難しい'
              ) : advice.hold ? (
                '情報不足のため判定保留'
              ) : (
                <>
                  <b>
                    {advice.date} 以降
                    {advice.estimated || (installmentCount > 1 && !fee) ? '（暫定）' : ''}
                  </b>
                  <p>
                    初回 {advice.firstPaymentDate} · 購入後最低 {formatCurrency(advice.low)}
                    。最終支払月と今後12か月のうち、遅い方まで維持額を確保できます。
                  </p>
                  <button
                    className="chip"
                    onClick={() => {
                      setPurchaseDate(advice.date);
                      setFirstPaymentDate(advice.firstPaymentDate);
                    }}
                  >
                    この日で試算
                  </button>
                </>
              )}
            </div>
          )}
          <h2 className="section-title">最低予測残高</h2>
          <p className="muted">
            購入前 {formatCurrency(minimum(result.beforeProjection))} · 同じ初回支払日で比較
          </p>
          {[
            [results.single, '一括'],
            [results.parts, results.count + (fee ? '回払い（手数料込）' : '回払い（手数料別）')],
          ].map(([r, label]) => {
            if (typeof r === 'string') return null;
            return (
              <div key={String(label)} className="row">
                <span>
                  {String(label)}
                  {r.firstShortfall && <div className="negative">{r.firstShortfall.date} 不足</div>}
                </span>
                <strong>{formatCurrency(minimum(r.afterProjection))}</strong>
              </div>
            );
          })}
          <h3>購入後の月末残高 · {installmentCount}回払い</h3>
          <Outlook
            data={data}
            projection={result.afterProjection}
            before={result.beforeProjection}
            open={openGap}
          />
          <details className="planner">
            <summary>購入時期を比較 · {installmentCount}回払い</summary>
            {[result, results.later].map((r, i) => (
              <div className="plan-line" key={i}>
                <b>{i ? results.laterPurchase : purchaseDate} 購入</b>
                <p>
                  初回 {r.firstPaymentDate} ／ 最終 {r.scheduledPaymentDates[installmentCount - 1]?.date}
                  <br />
                  期間最低 {formatCurrency(minimum(r.afterProjection))}{' '}
                  {minimum(r.afterProjection) < data.settings.minReserveBalance && ' · 維持額未満'}
                  {r.firstShortfall && ' · ' + r.firstShortfall.date + ' 不足'}
                </p>
              </div>
            ))}
            <small>
              比較期間は今月から{results.horizon + 1}
              か月。手動指定した初回支払日は翌月の同日（月末調整）で比較します。
            </small>
          </details>
          {incomplete && <p className="negative">未登録の請求・収入を除いた試算です。</p>}
        </section>
      )}
      {result && (
        <div className={`card ${result.hasShortfall ? 'card-danger' : 'card-accent'}`}>
          <div className="section-header">
            <h2 className="section-title">
              {result.hasShortfall || result.afterProjection.currentBalance < 0 ? (
                <>
                  <AlertTriangle size={18} color="var(--danger)" />
                  <span className="text-danger">残高不足が発生します</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={18} color="var(--income)" />
                  <span>{incomplete ? '登録分での不足なし（判定保留）' : '試算上の残高不足なし'}</span>
                </>
              )}
            </h2>
            <span className="badge badge-accent">{formatShortDate(result.firstPaymentDate)}</span>
          </div>

          {result.afterProjection.currentBalance < 0 && (
            <p className="negative">
              {today} 現在 {formatCurrency(-result.afterProjection.currentBalance)} 不足しています
            </p>
          )}
          {result.isInstallmentEstimate && (
            <div className="note-box" style={{ marginBottom: 12, display: 'flex', gap: 6 }}>
              <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                {fee
                  ? '分割手数料 ' + formatCurrency(Number(fee)) + ' 込み'
                  : '分割手数料を含まない概算です'}
                （初回 {formatCurrency(result.monthlyAddition)}／計
                {installmentCount}回）。
              </span>
            </div>
          )}

          {selectedCard && (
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
                <span className="amount-lg text-expense">{formatCurrency(result.afterBillAmount)}</span>
              </div>
            </div>
          )}
          {/* 引き落とし後の予測残高 */}
          <div className="stat-tile" style={{ background: 'var(--bg-card)', marginBottom: 10 }}>
            <span className="stat-label">
              {formatShortDate(result.firstPaymentDate)}
              {selectedCard
                ? 'の引き落とし直後の予測残高（同日の入金前）'
                : 'の直接払い直後の予測残高（予定入出金後）'}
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
                    <span>
                      {index + 1}回目　
                      <time dateTime={payment.date}>{payment.date.replace(/-/g, '/')}</time>
                    </span>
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
              <div className="amount-md">{formatCurrency(result.spendableAfter.untilMonthEnd)}</div>
              <span
                className={result.spendableDiffMonthEnd < 0 ? 'text-expense' : 'text-secondary'}
                style={{ fontSize: 11 }}
              >
                変化：{formatCurrency(result.spendableDiffMonthEnd, true)}
              </span>
            </div>
            <div className="stat-tile" style={{ background: 'var(--bg-card)' }}>
              <span className="stat-label">次の給料日まで</span>
              <div className="amount-md">{formatCurrency(result.spendableAfter.untilNextPayday)}</div>
              <span
                className={result.spendableDiffNextPayday < 0 ? 'text-expense' : 'text-secondary'}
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
