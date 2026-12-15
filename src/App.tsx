import type { Gap } from './logic/planner';
import React, { useEffect, useState } from 'react';
import { TrendingUp, Calendar, CreditCard, Home, Settings } from 'lucide-react';
import { BalanceModal } from './components/BalanceModal';
import { useFinancialData } from './hooks/useFinancialData';
import { formatShortDate } from './logic/dateUtils';
import { CalendarView } from './views/CalendarView';
import { HomeView } from './views/HomeView';
import { PaymentsView, type PaymentSubTab } from './views/PaymentsView';
import { SettingsView } from './views/SettingsView';
import { SimulationView } from './views/SimulationView';

type TabKey = 'home' | 'calendar' | 'payments' | 'simulation' | 'settings';

const TAB_TITLES: Record<TabKey, string> = {
  home: '資金予定ノート',
  calendar: 'カレンダー',
  payments: '支払い・収入管理',
  simulation: 'シミュレーション',
  settings: '設定',
};

export const App: React.FC = () => {
  const { today, data, projection, autoReflectedNotice, dismissAutoReflectedNotice } =
    useFinancialData();
  const [target, setTarget] = useState<Gap>();
  const [ids, setIds] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [paymentsSubTab, setPaymentsSubTab] = useState<PaymentSubTab>('cards');
  const [balanceModalOpen, setBalanceModalOpen] = useState(false);

  useEffect(() => {
    if (activeTab !== 'payments') setTarget(undefined);
    if (activeTab !== 'simulation') setIds([]);
    document.scrollingElement?.scrollTo?.(0, 0);
  }, [activeTab]);

  function openGap(item: Gap) {
    setTarget(item);
    navigateToPayments(item.kind === 'card' ? 'cards' : 'income');
  }
  const navigateToPayments = (sub: PaymentSubTab) => {
    setPaymentsSubTab(sub);
    setActiveTab('payments');
  };

  return (
    <div className="app contrast">
      <header>
        <div className="brand">
          <div className="logo">
            <svg viewBox="0 0 28 30" fill="none" stroke="currentColor" strokeWidth="1.3">
              <path d="M4 8 10 14 14 4 18 14 24 8 21 22H7zM7 26h14" />
            </svg>
          </div>
          <div>
            <h1>{TAB_TITLES[activeTab]}</h1>
            <p>
              {formatShortDate(today)} ・ {data.settings.bankName}
            </p>
          </div>
        </div>
        <button aria-label="設定を開く" onClick={() => setActiveTab('settings')}>
          <Settings size={21} />
        </button>
      </header>

      <main>
        {activeTab === 'home' && (
          <HomeView
            openGap={openGap}
            simulate={(items) => {
              setIds(items);
              setActiveTab('simulation');
            }}
            data={data}
            projection={projection}
            autoReflectedNotice={autoReflectedNotice}
            onDismissAutoReflectedNotice={dismissAutoReflectedNotice}
            onOpenBalanceModal={() => setBalanceModalOpen(true)}
            onNavigateTab={setActiveTab}
          />
        )}
        {activeTab === 'calendar' && <CalendarView data={data} projection={projection} />}
        {activeTab === 'payments' && (
          <PaymentsView
            target={target}
            key={paymentsSubTab}
            data={data}
            today={today}
            initialSubTab={paymentsSubTab}
          />
        )}
        {activeTab === 'simulation' && (
          <SimulationView
            openGap={openGap}
            initial={ids}
            data={data}
            today={today}
            onGoToPayments={() => navigateToPayments('cards')}
          />
        )}
        {activeTab === 'settings' && (
          <SettingsView
            data={data}
            onOpenBalanceModal={() => setBalanceModalOpen(true)}
            onNavigatePayments={navigateToPayments}
          />
        )}
      </main>

      <BalanceModal
        open={balanceModalOpen}
        settings={data.settings}
        onClose={() => setBalanceModalOpen(false)}
      />

      <nav className="nav" aria-label="メインナビゲーション">
        <button
          type="button"
          className={`nav-item ${activeTab === 'home' ? 'active' : ''}`}
          aria-current={activeTab === 'home' ? 'page' : undefined}
          onClick={() => setActiveTab('home')}
        >
          <Home size={20} />
          <span>ホーム</span>
        </button>
        <button
          type="button"
          className={`nav-item ${activeTab === 'calendar' ? 'active' : ''}`}
          aria-current={activeTab === 'calendar' ? 'page' : undefined}
          onClick={() => setActiveTab('calendar')}
        >
          <Calendar size={20} />
          <span>カレンダー</span>
        </button>
        <button
          type="button"
          className={`nav-item ${activeTab === 'payments' ? 'active' : ''}`}
          aria-current={activeTab === 'payments' ? 'page' : undefined}
          onClick={() => setActiveTab('payments')}
        >
          <CreditCard size={20} />
          <span>支払い</span>
        </button>
        <button
          type="button"
          className={`nav-item ${activeTab === 'simulation' ? 'active' : ''}`}
          aria-current={activeTab === 'simulation' ? 'page' : undefined}
          aria-label="シミュレーション"
          onClick={() => setActiveTab('simulation')}
        >
          <TrendingUp size={20} />
          <span>購入試算</span>
        </button>
        <button
          type="button"
          className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`}
          aria-current={activeTab === 'settings' ? 'page' : undefined}
          onClick={() => setActiveTab('settings')}
        >
          <Settings size={20} />
          <span>設定</span>
        </button>
      </nav>
    </div>
  );
};

export default App;
