import React, { useEffect, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { updateBankBalance } from '../db/actions';
import { formatDateTimeJST } from '../logic/dateUtils';
import type { AppSettings } from '../types/models';

interface BalanceModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
}

export const BalanceModal: React.FC<BalanceModalProps> = ({ open, settings, onClose }) => {
  const [bankName, setBankName] = useState(settings.bankName);
  const [balanceStr, setBalanceStr] = useState('');
  const [markPastAsReflected, setMarkPastAsReflected] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setBankName(settings.bankName);
      setBalanceStr(settings.currentBalance !== null ? String(settings.currentBalance) : '');
      setMarkPastAsReflected(true);
      setError('');
    }
  }, [open, settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = balanceStr.replace(/[,¥\s]/g, '');
    if (cleaned === '' || Number.isNaN(Number(cleaned))) {
      setError('現在の口座残高を数字で入力してください');
      return;
    }
    await updateBankBalance(Number(cleaned), bankName.trim() || '七十七銀行', undefined, {
      markPastAsReflected,
    });
    onClose();
  };

  return (
    <BottomSheet open={open} title="口座残高を更新" onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="bank-name-input">
            口座名
          </label>
          <input
            id="bank-name-input"
            className="form-input"
            type="text"
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            placeholder="七十七銀行"
          />
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="bank-balance-input">
            実際の現在残高（円）
          </label>
          <input
            id="bank-balance-input"
            className="form-input"
            type="number"
            inputMode="numeric"
            value={balanceStr}
            onChange={(e) => {
              setBalanceStr(e.target.value);
              setError('');
            }}
            placeholder="例：125000"
            autoFocus
          />
          {settings.balanceUpdatedAt && (
            <span className="text-muted" style={{ fontSize: 12 }}>
              前回の更新：{formatDateTimeJST(settings.balanceUpdatedAt)}
            </span>
          )}
          {error && (
            <span className="text-danger" style={{ fontSize: 12 }}>
              {error}
            </span>
          )}
        </div>

        <div className="form-group">
          <div className="switch-row">
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>
                今日以前の予定は反映済みとして扱う
              </div>
              <div className="text-secondary" style={{ fontSize: 11 }}>
                ONにすると今日以前の入出金が二重計上されません
              </div>
            </div>
            <button
              type="button"
              className={`switch-toggle ${markPastAsReflected ? 'on' : ''}`}
              aria-label="今日以前の予定を反映済みにする"
              onClick={() => setMarkPastAsReflected((v) => !v)}
            />
          </div>
        </div>

        <div className="note-box" style={{ marginBottom: 14 }}>
          こよみ連携給与は自動加算されません。「今日以前の予定は反映済み」を選ぶと、その給与も入力した残高に含まれるものとして扱います。通常の入出金は予定日に自動反映されますが、実際の銀行残高とズレた場合はいつでもここから手動で上書きできます。
        </div>

        <button type="submit" className="btn btn-primary btn-block">
          この残高で保存する
        </button>
      </form>
    </BottomSheet>
  );
};
