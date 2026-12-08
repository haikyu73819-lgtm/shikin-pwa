import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { applyDueEventsToBalance } from '../db/actions';
import { db, DEFAULT_SETTINGS, ensureInitialSettings } from '../db/database';
import { calculateProjection } from '../logic/cashflow';
import { getTodayJST } from '../logic/dateUtils';
import type { AllFinancialData, AutoReflectResult } from '../types/models';

export function useFinancialData() {
  const [autoReflectedNotice, setAutoReflectedNotice] = useState<AutoReflectResult | null>(null);
  const reflectingRef = useRef(false);

  const settings = useLiveQuery(() => db.settings.get('main'), []) ?? DEFAULT_SETTINGS;
  const cards = useLiveQuery(() => db.cards.toArray(), []) ?? [];
  const cardBills = useLiveQuery(() => db.cardBills.toArray(), []) ?? [];
  const installments = useLiveQuery(() => db.installments.toArray(), []) ?? [];
  const fixedCosts = useLiveQuery(() => db.fixedCosts.toArray(), []) ?? [];
  const fixedCostOverrides = useLiveQuery(() => db.fixedCostOverrides.toArray(), []) ?? [];
  const incomes = useLiveQuery(() => db.incomes.toArray(), []) ?? [];
  const incomeOverrides = useLiveQuery(() => db.incomeOverrides.toArray(), []) ?? [];

  const isLoaded =
    useLiveQuery(async () => {
      const s = await db.settings.get('main');
      return s !== undefined;
    }, []) ?? false;

  const today = getTodayJST();

  // 初回設定の保証＋予定日当日の入出金を現在残高へ自動反映
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await ensureInitialSettings();
      if (reflectingRef.current) return;
      reflectingRef.current = true;
      try {
        const res = await applyDueEventsToBalance(today);
        if (!cancelled && res.appliedEvents.length > 0) {
          setAutoReflectedNotice(res);
        }
      } catch (err) {
        console.error(err);
      } finally {
        reflectingRef.current = false;
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [
    today,
    settings.currentBalance,
    cardBills.length,
    fixedCosts.length,
    incomes.length,
    incomeOverrides.length,
    installments.length,
  ]);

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
    autoReflectedNotice,
    dismissAutoReflectedNotice: () => setAutoReflectedNotice(null),
  };
}
