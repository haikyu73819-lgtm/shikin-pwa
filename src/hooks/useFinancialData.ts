import { useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_SETTINGS, ensureInitialSettings } from '../db/database';
import { calculateProjection } from '../logic/cashflow';
import { getTodayJST } from '../logic/dateUtils';
import type { AllFinancialData } from '../types/models';

export function useFinancialData() {
  useEffect(() => {
    ensureInitialSettings().catch(console.error);
  }, []);

  const settings = useLiveQuery(() => db.settings.get('main'), []) ?? DEFAULT_SETTINGS;
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? [];
  const cardBills = useLiveQuery(() => db.cardBills.toArray(), []) ?? [];
  const installments = useLiveQuery(() => db.installments.toArray(), []) ?? [];
  const fixedCosts = useLiveQuery(() => db.fixedCosts.toArray(), []) ?? [];
  const fixedCostOverrides = useLiveQuery(() => db.fixedCostOverrides.toArray(), []) ?? [];
  const incomes = useLiveQuery(() => db.incomes.toArray(), []) ?? [];
  const incomeOverrides = useLiveQuery(() => db.incomeOverrides.toArray(), []) ?? [];

  const isLoaded = useLiveQuery(async () => {
    const s = await db.settings.get('main');
    return s !== undefined;
  }, []) ?? false;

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
    }),
    [
      settings,
      cards,
      cardBills,
      installments,
      fixedCosts,
      fixedCostOverrides,
      incomes,
      incomeOverrides,
    ]
  );

  const today = getTodayJST();

  const projection = useMemo(() => calculateProjection(data, today), [data, today]);

  // テーマ適用（ライト／ダーク／システム）
  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = () => {
      if (settings.theme === 'system') {
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        root.setAttribute('data-theme', prefersDark ? 'dark' : 'light');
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
  };
}
