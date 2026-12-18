import React from 'react';
import { useConfirmation } from './confirmChange';
import { CheckCircle2, Circle, AlertTriangle } from 'lucide-react';
import { formatCurrency, formatShortDate } from '../logic/dateUtils';
import type { ProjectedEvent } from '../types/models';

interface EventRowProps {
  event: ProjectedEvent;
  showDate?: boolean;
  showBalanceAfter?: boolean;
  onToggleComplete?: (event: ProjectedEvent) => void;
}

export const EventRow: React.FC<EventRowProps> = ({
  event,
  showDate = true,
  showBalanceAfter = false,
  onToggleComplete,
}) => {
  const { confirmStatus, confirmPaidCount } = useConfirmation();
  const isIncome = event.type === 'income';
  const amountClass = !event.isConfirmed
    ? 'text-tentative'
    : isIncome
      ? 'text-income'
      : 'text-expense';

  const statusLabel = isIncome
    ? event.isCompleted
      ? '入金済'
      : '入金予定'
    : event.isCompleted
      ? '支払済'
      : '支払予定';

  return (
    <div
      className={`event-row ${event.isShortfall ? 'shortfall' : ''} ${
        event.isCompleted ? 'completed' : ''
      }`}
    >
      {onToggleComplete && event.sourceType !== 'koyomi' && (
        <button
          type="button"
          onClick={async () => {
            const nextStatus = isIncome
              ? (event.isCompleted ? '未入金' : '入金済み')
              : (event.isCompleted ? '未払い' : '支払い済み');
            const confirmed = event.sourceType === 'installment' && event.installmentIndex !== undefined
              ? await confirmPaidCount(event.title, event.installmentIndex - Number(event.isCompleted))
              : await confirmStatus(event.title, event.date, nextStatus);
            if (confirmed) onToggleComplete(event);
          }}
          aria-label={`${event.title}を${event.isCompleted ? '未完了' : '完了'}に切り替え`}
          style={{
            width: 32,
            height: 32,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            color: event.isCompleted ? 'var(--accent)' : 'var(--text-muted)',
          }}
        >
          {event.isCompleted ? <CheckCircle2 size={20} /> : <Circle size={20} />}
        </button>
      )}

      <div className="event-left">
        <div className="event-title">{event.title}</div>
        <div className="event-meta">
          {showDate && <span>{formatShortDate(event.date)}</span>}
          {event.subtitle && <span>{event.subtitle}</span>}
          {!event.isConfirmed && <span className="badge badge-tentative">概算</span>}
          <span
            className={`badge ${
              event.isCompleted
                ? 'badge-accent'
                : isIncome
                  ? 'badge-income'
                  : 'badge-expense'
            }`}
          >
            {statusLabel}
          </span>
          {event.excludedReason && (
            <span className="badge badge-tentative">{event.excludedReason}</span>
          )}
          {event.isShortfall && (
            <span className="badge badge-danger">
              <AlertTriangle size={11} /> 残高不足
            </span>
          )}
        </div>
      </div>

      <div className="event-right">
        <span className={`amount-md ${amountClass}`}>
          {formatCurrency(isIncome ? event.amount : -event.amount, true)}
        </span>
        {showBalanceAfter && event.affectsBalance && (
          <span
            className={event.balanceAfter < 0 ? 'text-danger' : 'text-muted'}
            style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
          >
            残高 {formatCurrency(event.balanceAfter)}
          </span>
        )}
      </div>
    </div>
  );
};
