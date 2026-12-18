import { protect, type Snapshot } from './backup';
import type { LinkedPay } from '../logic/payroll';
import Dexie, { type Table } from 'dexie';
import { DEFAULT_BANK_NAME } from '../constants/presets';
import type {
  AppSettings,
  CardBill,
  CreditCard,
  FixedCost,
  FixedCostOverride,
  IncomeOverride,
  IncomeSource,
  InstallmentPlan,
} from '../types/models';

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'main',
  bankName: DEFAULT_BANK_NAME,
  currentBalance: null,
  balanceUpdatedAt: null,
  minReserveBalance: 0,
  theme: 'system',
  onboardingDismissed: false,
};

export class ShikinDatabase extends Dexie {
  settings!: Table<AppSettings, string>;
  cards!: Table<CreditCard, number>;
  cardBills!: Table<CardBill, number>;
  installments!: Table<InstallmentPlan, number>;
  fixedCosts!: Table<FixedCost, number>;
  fixedCostOverrides!: Table<FixedCostOverride, number>;
  incomes!: Table<IncomeSource, number>;
  incomeOverrides!: Table<IncomeOverride, number>;

  payrolls!: Table<LinkedPay,string>;
  recovery!: Table<Snapshot,string>;

  constructor(dbName = 'ShikinKanriPWA_DB') {
    super(dbName);
    this.version(1).stores({
      settings: 'id',
      cards: '++id, name, kind',
      cardBills: '++id, cardId, yearMonth, [cardId+yearMonth], paymentDate',
      installments: '++id, productName, startYearMonth',
      fixedCosts: '++id, name, paymentMethod, frequency',
      fixedCostOverrides: '++id, fixedCostId, yearMonth, [fixedCostId+yearMonth]',
      incomes: '++id, sourceName, frequency',
      incomeOverrides: '++id, incomeId, yearMonth, [incomeId+yearMonth]',
    });
    // Additive upgrade: Dexie rolls back both stores if the snapshot fails.
    this.version(2).stores({payrolls:'id, payDate', recovery:'id'})
      .upgrade(tx => protect(tx,'beforePhase4'));
  }
}

export const db = new ShikinDatabase();

export async function ensureInitialSettings(database: ShikinDatabase = db): Promise<AppSettings> {
  const existing = await database.settings.get('main');
  if (existing) {
    return existing;
  }
  await database.settings.put(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}
