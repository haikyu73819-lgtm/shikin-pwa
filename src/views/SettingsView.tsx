import { PayrollPanel } from '../components/PayrollPanel';
import { iconNames, IconSetControl } from '../components/PaymentImage';
import React, { useState } from 'react';
import { ChevronRight, CreditCard, Moon, Repeat, ShieldCheck, Sun, Monitor, Wallet } from 'lucide-react';
import { updateSettingsFields } from '../db/actions';
import { formatCurrency, formatDateTimeJST } from '../logic/dateUtils';
import type { AllFinancialData, ThemeMode } from '../types/models';
import type { PaymentSubTab } from './PaymentsView';

interface SettingsViewProps {
  data: AllFinancialData;
  onOpenBalanceModal: () => void;
  onNavigatePayments: (subTab: PaymentSubTab) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  data,
  onOpenBalanceModal,
  onNavigatePayments,
}) => {
  const { settings } = data;
  const [icon, setIcon] = useState(1);
  const [message, setMessage] = useState('');
  const [reserveInput, setReserveInput] = useState(String(settings.minReserveBalance));
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSaveReserve = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Math.max(0, Math.round(Number(reserveInput) || 0));
    await updateSettingsFields({ minReserveBalance: val });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleThemeChange = async (theme: ThemeMode) => {
    await updateSettingsFields({ theme });
  };

  return (
    <>
      {/* 口座残高 */}
      <div className="card">
        <div className="section-header">
          <h2 className="section-title">
            <Wallet size={16} color="var(--accent)" /> 口座残高
          </h2>
          <button type="button" className="btn btn-primary btn-sm" onClick={onOpenBalanceModal}>
            残高を修正
          </button>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span className="text-secondary" style={{ fontSize: 13 }}>
            {settings.bankName}
          </span>
          <span className="amount-lg">
            {settings.currentBalance !== null ? formatCurrency(settings.currentBalance) : '未登録'}
          </span>
        </div>
        <div className="text-muted" style={{ fontSize: 12, marginTop: 4 }}>
          最終更新：{formatDateTimeJST(settings.balanceUpdatedAt)}
        </div>
      </div>

      <PayrollPanel data={data}/>
      {/* 最低維持残高 */}
      <div className="card">
        <div className="section-header">
          <h2 className="section-title">最低維持残高</h2>
          {savedNotice && <span className="badge badge-income">保存しました</span>}
        </div>
        <form onSubmit={handleSaveReserve}>
          <div className="form-group" style={{ marginBottom: 10 }}>
            <label className="form-label" htmlFor="min-reserve">
              口座に最低限残しておきたい金額（円）
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="min-reserve"
                className="form-input"
                type="number"
                inputMode="numeric"
                min={0}
                value={reserveInput}
                onChange={(e) => setReserveInput(e.target.value)}
                placeholder="0"
              />
              <button type="submit" className="btn btn-primary" style={{ flexShrink: 0 }}>
                保存
              </button>
            </div>
          </div>
          <div className="text-secondary" style={{ fontSize: 12 }}>
            設定した金額を差し引いて「自由に使える金額」を計算します。
          </div>
        </form>
      </div>

      {/* 各項目の管理ショートカット */}
      <div className="card">
        <div className="section-header">
          <h2 className="section-title">登録項目の設定</h2>
        </div>
        <div className="event-list">
          <button
            type="button"
            className="event-row"
            style={{ width: '100%', textAlign: 'left' }}
            onClick={() => onNavigatePayments('income')}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Wallet size={18} color="var(--income)" />
              <div>
                <div style={{ fontWeight: 600 }}>給料日の設定</div>
                <div className="text-secondary" style={{ fontSize: 12 }}>
                  登録中：{data.incomes.length}件
                </div>
              </div>
            </div>
            <ChevronRight size={18} color="var(--text-muted)" />
          </button>

          <button
            type="button"
            className="event-row"
            style={{ width: '100%', textAlign: 'left' }}
            onClick={() => onNavigatePayments('cards')}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <CreditCard size={18} color="var(--accent)" />
              <div>
                <div style={{ fontWeight: 600 }}>カード・ペイディ情報の設定</div>
                <div className="text-secondary" style={{ fontSize: 12 }}>
                  登録中：{data.cards.length}件
                </div>
              </div>
            </div>
            <ChevronRight size={18} color="var(--text-muted)" />
          </button>

          <button
            type="button"
            className="event-row"
            style={{ width: '100%', textAlign: 'left' }}
            onClick={() => onNavigatePayments('fixed')}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Repeat size={18} color="var(--accent)" />
              <div>
                <div style={{ fontWeight: 600 }}>固定費・サブスクの設定</div>
                <div className="text-secondary" style={{ fontSize: 12 }}>
                  登録中：{data.fixedCosts.length}件
                </div>
              </div>
            </div>
            <ChevronRight size={18} color="var(--text-muted)" />
          </button>
        </div>
      </div>

      {/* テーマ設定 */}
      <div className="card">
        <div className="section-header">
          <h2 className="section-title">テーマ設定</h2>
        </div>
        <div className="segmented">
          <button
            type="button"
            className={`segmented-btn ${settings.theme === 'light' ? 'active' : ''}`}
            onClick={() => handleThemeChange('light')}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            <Sun size={14} /> ライト
          </button>
          <button
            type="button"
            className={`segmented-btn ${settings.theme === 'dark' ? 'active' : ''}`}
            onClick={() => handleThemeChange('dark')}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            <Moon size={14} /> ダーク
          </button>
          <button
            type="button"
            className={`segmented-btn ${settings.theme === 'system' ? 'active' : ''}`}
            onClick={() => handleThemeChange('system')}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            <Monitor size={14} /> 自動
          </button>
        </div>
      </div>

      <section className="card">
        <h2 className="section-title">支払いアイコン</h2>
        <select
          aria-label="アイコンの種類"
          className="form-select"
          value={icon}
          onChange={(e) => {
            setIcon(+e.target.value);
            setMessage('');
          }}
        >
          {iconNames.map((name, i) => (
            <option key={name} value={i + 1}>
              {name}
            </option>
          ))}
        </select>
        <p className="muted">
          画像はこの端末だけに保存されます。未登録の場合は項目名のみ表示します。
          <br />
          PNG、JPEG、WebP（500KB以下）
        </p>
        <input
          aria-label="アイコン画像"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          style={{ maxWidth: '100%' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (file.size > 500000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
              return setMessage('形式とサイズを確認してください');
            const reader = new FileReader();
            reader.onload = () => {
              try {
                localStorage.setItem('shikin-icon-' + icon, String(reader.result));
                setMessage('登録しました');
              } catch {
                setMessage('端末の空き容量を確認してください');
              }
            };
            reader.readAsDataURL(file);
          }}
        />
        <p role="status">{message}</p>
        <button
          className="btn btn-secondary"
          onClick={() => {
            localStorage.removeItem('shikin-icon-' + icon);
            setMessage('個別画像を解除しました');
          }}
        >
          個別画像を解除
        </button>
        <IconSetControl />
      </section>
      <section className="card">
        <h2 className="section-title">データ管理 · 反映履歴</h2>
        <p className="muted">
          更新後の自動反映と手動調整を最新100件まで表示します。自動反映分は支払い画面で未払い・未入金に戻すと残高も戻り、再度「済」にするまで保留します。手動調整以前の分は対象外です。
        </p>
        {!settings.history?.length && <p>まだ履歴はありません</p>}
        {settings.history
          ?.slice()
          .reverse()
          .map((h, i) => (
            <div key={i} className="row">
              <span>
                {h.title}
                <div className="muted">{h.date}</div>
              </span>
              <div>
                {formatCurrency(h.delta, true)}
                <div className="muted">残高 {formatCurrency(h.balance)}</div>
              </div>
            </div>
          ))}
      </section>
      {/* プライバシー・保存方式 */}
      <div className="card">
        <div className="section-header" style={{ marginBottom: 6 }}>
          <h2 className="section-title">
            <ShieldCheck size={16} color="var(--accent)" /> データの保存について
          </h2>
        </div>
        <div className="text-secondary" style={{ fontSize: 12, lineHeight: 1.6 }}>
          すべての口座残高や予定データはこのiPhone内のIndexedDBにのみ保存され、外部サーバーへ送信されることはありません。銀行・カードの認証情報も一切保存しません。
        </div>
      </div>
    </>
  );
};
