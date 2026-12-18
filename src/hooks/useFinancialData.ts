import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { applyDueEventsToBalance } from '../db/actions';
import { db, DEFAULT_SETTINGS, ensureInitialSettings } from '../db/database';
import { calculateProjection } from '../logic/cashflow';
import { getTodayJST } from '../logic/dateUtils';
import type { AllFinancialData, AutoReflectResult } from '../types/models';

export function useFinancialData() {
  const [autoReflectedNotice, setAutoReflectedNotice] = useState<AutoReflectResult | null>(null);

  const settings = useLiveQuery(() => db.settings.get('main'), []) ?? DEFAULT_SETTINGS;
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? [];
  const cardBills = useLiveQuery(() => db.cardBills.toArray(), []) ?? [];
  const installments = useLiveQuery(() => db.installments.toArray(), []) ?? [];
  const fixedCosts = useLiveQuery(() => db.fixedCosts.toArray(), []) ?? [];
  const fixedCostOverrides = useLiveQuery(() => db.fixedCostOverrides.toArray(), []) ?? [];
  const incomes = useLiveQuery(() => db.incomes.toArray(), []) ?? [];
  const incomeOverrides = useLiveQuery(() => db.incomeOverrides.toArray(), []) ?? [];

  const payrolls = useLiveQuery(() => db.payrolls.toArray(), []) ?? [];
  const isLoaded =
    useLiveQuery(async () => {
      const s = await db.settings.get('main');
      return s !== undefined;
    }, []) ?? false;

  const [today, setToday] = useState(() => getTodayJST());
  useEffect(() => {
    const refresh = () => setToday(getTodayJST());
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);

  const data: AllFinancialData = useMemo(
    () => ({
      settings,
      cards,
      cardBills,
      installments,
      fixedCosts,
      fixedCostOverrides,
      incomes,
      incomeOverrides,
      payrolls,
    }),
    [settings, cards, cardBills, installments, fixedCosts, fixedCostOverrides, incomes, incomeOverrides, payrolls]
  );

  // Dexie serializes competing tabs. Observe edits as well as additions.
  useEffect(() => {
    if (!isLoaded) {
      void db.transaction('rw', db.settings, () => ensureInitialSettings()).catch(console.error);
      return;
    }
    if (data.settings.currentBalance === null) return;
    void applyDueEventsToBalance(today)
      .then((result) => {
        if (result.appliedEvents.length) setAutoReflectedNotice(result);
      })
      .catch(console.error);
  }, [today, settings, cards, cardBills, installments, fixedCosts, fixedCostOverrides, incomes, incomeOverrides, isLoaded]);

  const projection = useMemo(() => calculateProjection(data, today, [], 3, null), [data, today]);

  // テーマ適用（ライト／ダーク／システム）
  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = () => {
      if (settings.theme === 'system') {
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        root.setAttribute('data-theme', prefersDark ? 'dark' : 'silver');
      } else {
        root.setAttribute('data-theme', settings.theme);
      }
    };
    applyTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [settings.theme]);

  return {
    isLoaded,
    today,
    data,
    projection,
    autoReflectedNotice,
    dismissAutoReflectedNotice: () => setAutoReflectedNotice(null),
  };
}
