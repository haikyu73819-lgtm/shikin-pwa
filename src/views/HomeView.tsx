import React from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Plus,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { EventRow } from '../components/EventRow';
import {
  toggleCardBillPaid,
  toggleFixedCostPaid,
  toggleIncomeReceived,
  updateInstallmentPaidCount,
} from '../db/actions';
import {
  formatCurrency,
  formatDateTimeJST,
  formatShortDate,
} from '../logic/dateUtils';
import type {
  AllFinancialData,
  AutoReflectResult,
  ProjectedEvent,
  ProjectionResult,
} from '../types/models';

interface HomeViewProps {
  data: AllFinancialData;
  projection: ProjectionResult;
  autoReflectedNotice: AutoReflectResult | null;
  onDismissAutoReflectedNotice: () => void;
  onOpenBalanceModal: () => void;
  onNavigateTab: (tab: 'home' | 'calendar' | 'payments' | 'simulation' | 'settings') => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  data,
  projection,
  autoReflectedNotice,
  onDismissAutoReflectedNotice,
  onOpenBalanceModal,
  onNavigateTab,
}) => {
  const { settings } = data;
  const { firstShortfall, spendable, nextWithdrawal } = projection;
  const hasBalance = settings.currentBalance !== null;

  const upcomingEvents = projection.events
    .filter((ev) => ev.date >= projection.today && ev.affectsBalance && !ev.isCompleted)
    .slice(0, 8);

  const handleToggleEvent = async (ev: ProjectedEvent) => {
    const nextCompleted = !ev.isCompleted;
    if (ev.sourceType === 'cardBill' && ev.sourceId > 0) {
      await toggleCardBillPaid(ev.sourceId, nextCompleted, nextCompleted);
    } else if (ev.sourceType === 'fixedCost') {
      await toggleFixedCostPaid(ev.sourceId, ev.yearMonth, nextCompleted, nextCompleted);
    } else if (ev.sourceType === 'income') {
      await toggleIncomeReceived(ev.sourceId, ev.yearMonth, nextCompleted, nextCompleted);
    } else if (ev.sourceType === 'installment' && ev.installmentIndex !== undefined) {
      const targetPlan = data.installments.find((p) => p.id === ev.sourceId);
      if (targetPlan && targetPlan.id !== undefined) {
        const nextCount = nextCompleted
          ? ev.installmentIndex
          : Math.max(0, ev.installmentIndex - 1);
        await updateInstallmentPaidCount(targetPlan.id, nextCount);
      }
    }
  };

  return (
    <>
      {/* 予定日当日の自動残高反映お知らせ */}
      {autoReflectedNotice && autoReflectedNotice.appliedEvents.length > 0 && (
        <div className="card card-accent" style={{ padding: 14 }}>
          <div className="section-header" style={{ marginBottom: 6 }}>
            <h2 className="section-title" style={{ fontSize: 14 }}>
              <CheckCircle2 size={16} color="var(--income)" /> 予定日当日の入出金を残高へ自動反映しました
            </h2>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              aria-label="お知らせを閉じる"
              onClick={onDismissAutoReflectedNotice}
            >
              <X size={15} />
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            {autoReflectedNotice.appliedEvents.map((ev) => (
              <div
                key={ev.uid}
                style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}
              >
                <span className="text-secondary">
                  {formatShortDate(ev.date)} {ev.title}
                  {!ev.isConfirmed ? '（概算）' : ''}
                </span>
                <strong className={ev.type === 'income' ? 'text-income' : 'text-expense'}>
                  {formatCurrency(ev.type === 'income' ? ev.amount : -ev.amount, true)}
                </strong>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 初回未設定時のオンボーディング案内 */}
      {!hasBalance && (
        <div className="card card-accent">
          <div className="section-header" style={{ marginBottom: 6 }}>
            <h2 className="section-title">
              <Sparkles size={16} color="var(--accent)" /> まずは現在残高を登録しましょう
            </h2>
          </div>
          <p className="text-secondary" style={{ margin: '0 0 12px', fontSize: 13 }}>
            {settings.bankName}の現在の残高を登録すると、今後の給料・引き落とし予定から
            「自由に使える金額」や「残高不足の警告」を自動計算します。
          </p>
          <div className="grid-2">
            <button type="button" className="btn btn-primary" onClick={onOpenBalanceModal}>
              <Wallet size={16} /> 残高を登録
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onNavigateTab('payments')}
            >
              <Plus size={16} /> 予定を登録
            </button>
          </div>
        </div>
      )}

      {/* 残高不足警告バナー */}
      {hasBalance && firstShortfall && (
        <div className="card card-danger" role="alert">
          <div className="section-header" style={{ marginBottom: 8 }}>
            <h2 className="section-title text-danger">
              <AlertTriangle size={18} /> 残高不足の予測があります
            </h2>
            <span className="badge badge-danger">{formatShortDate(firstShortfall.date)}</span>
          </div>
          <div className="grid-2" style={{ marginBottom: 10 }}>
            <div className="stat-tile" style={{ background: 'var(--bg-card)' }}>
              <span className="stat-label">不足金額</span>
              <span className="amount-lg text-danger">
                {formatCurrency(firstShortfall.shortfallAmount)}
              </span>
            </div>
            <div className="stat-tile" style={{ background: 'var(--bg-card)' }}>
              <span className="stat-label">当日までに必要な入金額</span>
              <span className="amount-lg text-danger">
                {formatCurrency(firstShortfall.requiredDeposit)}
              </span>
            </div>
          </div>
          <div style={{ fontSize: 13 }}>
            <div>
              <strong>原因となる支払い：</strong>
              {firstShortfall.causeEvent.title}（{formatCurrency(firstShortfall.causeEvent.amount)}）
            </div>
            {settings.minReserveBalance > 0 && (
              <div className="text-secondary" style={{ fontSize: 12, marginTop: 4 }}>
                ※最低維持残高（{formatCurrency(settings.minReserveBalance)}）を保つには{' '}
                {formatCurrency(firstShortfall.requiredDepositWithReserve)} 必要です。
              </div>
            )}
          </div>
        </div>
      )}

      {/* メイン残高カード（実残高） */}
      <div className="card card-accent">
        <div className="section-header" style={{ marginBottom: 4 }}>
          <span className="stat-label" style={{ fontSize: 13 }}>
            {settings.bankName}（現在残高）
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenBalanceModal}>
            <Edit3 size={13} /> 残高を更新
          </button>
        </div>

        <div className="amount-xl" style={{ margin: '6px 0 8px' }}>
          {hasBalance ? formatCurrency(settings.currentBalance!) : '未登録'}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
            fontSize: 12,
          }}
          className="text-secondary"
        >
          <span>最終更新：{formatDateTimeJST(settings.balanceUpdatedAt)}</span>
          <span>
            月末予測残高：
            <strong className={projection.monthEndBalance < 0 ? 'text-danger' : 'text-primary'}>
              {formatCurrency(projection.monthEndBalance)}
            </strong>
          </span>
        </div>
      </div>

      {/* 自由に使える金額 */}
      <div className="card">
        <div className="section-header">
          <h2 className="section-title">自由に使える金額（予測）</h2>
          {settings.minReserveBalance > 0 && (
            <span className="badge badge-accent">
              維持残高 {formatCurrency(settings.minReserveBalance)}
            </span>
          )}
        </div>

        <div className="grid-2" style={{ marginBottom: 10 }}>
          <div className="stat-tile">
            <span className="stat-label">次の給料日まで</span>
            <span className="amount-lg text-income">
              {hasBalance ? formatCurrency(spendable.untilNextPayday) : '—'}
            </span>
            {spendable.dailyUntilNextPayday !== null && hasBalance && (
              <span className="text-secondary" style={{ fontSize: 11 }}>
                1日あたり {formatCurrency(spendable.dailyUntilNextPayday)}
                {spendable.daysUntilNextPayday !== null
                  ? `（あと${spendable.daysUntilNextPayday}日）`
                  : ''}
              </span>
            )}
          </div>

          <div className="stat-tile">
            <span className="stat-label">今月末まで</span>
            <span className="amount-lg">
              {hasBalance ? formatCurrency(spendable.untilMonthEnd) : '—'}
            </span>
            <span className="text-secondary" style={{ fontSize: 11 }}>
              途中で残高不足にならない上限
            </span>
          </div>
        </div>

        <div className="note-box">
          未登録の生活費（食費・日用品など）は含まれないため、登録済み予定に基づく目安です。
        </div>
      </div>

      {/* 次の給料日 & 次の引き落とし日 */}
      <div className="grid-2">
        <div className="card" style={{ padding: 14 }}>
          <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <ArrowDownLeft size={14} color="var(--income)" /> 次の給料日
          </div>
          {spendable.nextPaydayDate ? (
            <>
              <div style={{ fontSize: 14, fontWeight: 700, marginTop: 6 }}>
                {formatShortDate(spendable.nextPaydayDate)}
              </div>
              <div
                className={`amount-md ${
                  spendable.nextPaydayConfirmed ? 'text-income' : 'text-tentative'
                }`}
                style={{ marginTop: 2 }}
              >
                {formatCurrency(spendable.nextPaydayAmount ?? 0, true)}
              </div>
              <div className="text-secondary" style={{ fontSize: 11, marginTop: 2 }}>
                {spendable.nextPaydayTitle}
                {!spendable.nextPaydayConfirmed && '（概算）'}
              </div>
            </>
          ) : (
            <div className="text-muted" style={{ fontSize: 13, marginTop: 8 }}>
              予定なし
            </div>
          )}
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <ArrowUpRight size={14} color="var(--expense)" /> 次の引き落とし
          </div>
          {nextWithdrawal ? (
            <>
              <div style={{ fontSize: 14, fontWeight: 700, marginTop: 6 }}>
                {formatShortDate(nextWithdrawal.date)}
              </div>
              <div
                className={`amount-md ${
                  nextWithdrawal.isConfirmed ? 'text-expense' : 'text-tentative'
                }`}
                style={{ marginTop: 2 }}
              >
                {formatCurrency(-nextWithdrawal.amount, true)}
              </div>
              <div
                className="text-secondary"
                style={{
                  fontSize: 11,
                  marginTop: 2,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {nextWithdrawal.title}
                {!nextWithdrawal.isConfirmed && '（概算）'}
              </div>
            </>
          ) : (
            <div className="text-muted" style={{ fontSize: 13, marginTop: 8 }}>
              予定なし
            </div>
          )}
        </div>
      </div>

      {/* 今月の入出金総額サマリー */}
      <div className="card" style={{ padding: 14 }}>
        <div className="grid-3">
          <div className="stat-tile">
            <span className="stat-label">今月の入金予定</span>
            <span className="amount-sm text-income">
              {formatCurrency(projection.monthIncomeTotal, true)}
            </span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">今月の出金予定</span>
            <span className="amount-sm text-expense">
              {formatCurrency(-projection.monthExpenseTotal, true)}
            </span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">月末予測残高</span>
            <span className={`amount-sm ${projection.monthEndBalance < 0 ? 'text-danger' : ''}`}>
              {hasBalance ? formatCurrency(projection.monthEndBalance) : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* 直近の入出金予定 */}
      <div className="card">
        <div className="section-header">
          <h2 className="section-title">
            <CalendarClock size={16} color="var(--accent)" /> 直近の入出金予定
          </h2>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigateTab('payments')}
          >
            管理する
          </button>
        </div>

        {upcomingEvents.length === 0 ? (
          <div className="empty-state">
            今後の予定はまだ登録されていません。
            <br />
            「支払い」タブからカード・固定費・給料を登録できます。
          </div>
        ) : (
          <div className="event-list">
            {upcomingEvents.map((ev) => (
              <EventRow
                key={ev.uid}
                event={ev}
                showDate
                showBalanceAfter={hasBalance}
                onToggleComplete={handleToggleEvent}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
};
