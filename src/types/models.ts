export interface Wish {
  id: string;
  name: string;
  amount?: number;
  url?: string;
  purchased: boolean;
}
export type ThemeMode = 'light' | 'dark' | 'system';

export interface AppSettings {
  id: 'main';
  wishes?: Wish[];
  bankName: string;
  currentBalance: number | null; // 初回は null（未登録）
  balanceUpdatedAt: string | null; // ISO文字列
  minReserveBalance: number;
  theme: ThemeMode;
  // Only automatic postings after the latest manual reconciliation are reversible.
  balanceThrough?: string;
  postings?: Record<
    string,
    { date: string; title: string; signed: number; held: boolean; manual?: boolean; month: string }
  >;
  history?: { date: string; title: string; delta: number; balance: number }[];
  onboardingDismissed: boolean;
}

export type CardKind = 'credit' | 'paidy';

export interface CreditCard {
  id?: number;
  name: string;
  kind: CardKind;
  inactive?: boolean;
  closingDay: number | null; // 1-31（31は月末扱い）
  paymentDay: number; // 1-31（31は月末扱い）
  paymentMonthOffset: 1 | 2; // 1: 翌月払い, 2: 翌々月払い
  memo?: string;
  createdAt: string;
}

export interface CardBill {
  id?: number;
  cardId: number;
  yearMonth: string; // 'YYYY-MM' (引き落とし対象月)
  amount: number;
  paymentDate: string; // 'YYYY-MM-DD'
  isConfirmed: boolean; // true: 確定, false: 概算
  isPaid: boolean;
  reflectedInBalance: boolean; // 支払い済みが現在残高に反映済みか
  includesInstallments?: boolean; // ペイディ合計請求額にiPhone分割払いを含む場合 true（二重計上防止）
  memo?: string;
}

export interface InstallmentPlan {
  id?: number;
  productName: string;
  providerName: string;
  totalAmount: number;
  monthlyAmount: number;
  startYearMonth: string; // 'YYYY-MM'
  paymentDay: number; // 1-31
  totalCount: number;
  paidCount: number;
  memo?: string;
}

export type FixedCostPaymentMethod = 'bank' | 'cash' | 'card';
export type FixedCostFrequency = 'monthly' | 'quarterly' | 'semiannual' | 'yearly' | 'once';

export interface FixedCost {
  id?: number;
  name: string;
  amount: number;
  paymentDay: number; // 1-31
  paymentMethod: FixedCostPaymentMethod;
  cardId?: number | null;
  deductFromBalance?: boolean; // カード・ペイディ払いでも請求額と分けて残高から自動引き落としする場合 true
  frequency: FixedCostFrequency;
  startDate: string; // 'YYYY-MM-DD'
  endDate?: string | null; // 'YYYY-MM-DD'
  isConfirmed: boolean;
  memo?: string;
}

export interface FixedCostOverride {
  id?: number;
  fixedCostId: number;
  yearMonth: string; // 'YYYY-MM'
  amount?: number;
  paymentDate?: string;
  isConfirmed?: boolean;
  isPaid: boolean;
  reflectedInBalance: boolean;
  isSkipped?: boolean;
}

export type IncomeFrequency = 'monthly' | 'once';
export type IncomeAmountMode = 'per_month' | 'fixed';

export interface IncomeSource {
  id?: number;
  sourceName: string;
  amount: number; // amountMode==='per_month' の場合は 0（月ごとに incomeOverrides へ登録）
  amountMode?: IncomeAmountMode; // 'per_month': シフト制（月ごとに金額登録・自動コピーなし）, 'fixed': 毎月固定額
  payDay: number; // 1-31
  frequency: IncomeFrequency;
  startDate: string; // 'YYYY-MM-DD'
  endDate?: string | null;
  isConfirmed: boolean; // true: 確定, false: 概算
  memo?: string;
}

export interface IncomeOverride {
  id?: number;
  incomeId: number;
  yearMonth: string; // 'YYYY-MM'
  amount?: number;
  payDate?: string;
  isConfirmed?: boolean;
  isReceived: boolean;
  reflectedInBalance: boolean;
  isSkipped?: boolean;
}

export type CashflowCategory = 'income' | 'card' | 'paidy' | 'installment' | 'fixed_cost';

export interface CashflowEvent {
  uid: string;
  date: string; // 'YYYY-MM-DD'
  yearMonth: string; // 'YYYY-MM'
  title: string;
  subtitle?: string;
  category: CashflowCategory;
  type: 'income' | 'expense';
  amount: number;
  isConfirmed: boolean;
  isCompleted: boolean; // 支払い済み or 入金済み
  reflectedInBalance: boolean; // 口座残高に反映済み
  affectsBalance: boolean; // 今後の口座残高予測に計算するか
  excludedReason?: string; // 二重計上防止・反映済みの理由
  sourceType: 'income' | 'cardBill' | 'installment' | 'fixedCost';
  sourceId: number;
  installmentIndex?: number; // 何回目の支払いか（1-based）
  cardId?: number | null;
  isSimulated?: boolean;
}

export interface ProjectedEvent extends CashflowEvent {
  balanceBefore: number;
  balanceAfter: number;
  isShortfall: boolean;
}

export interface ShortfallWarning {
  date: string; // 残高不足になる予定日
  shortfallAmount: number; // 不足金額（0を下回った分の絶対値）
  projectedBalance: number; // その時点の予測残高（負数）
  causeEvent: ProjectedEvent; // 原因となる支払い
  requiredDeposit: number; // その日までに必要な入金額（残高0にするため）
  requiredDepositWithReserve: number; // 最低維持残高も保つために必要な入金額
}

export interface SpendableSummary {
  untilNextPayday: number;
  untilMonthEnd: number;
  dailyUntilNextPayday: number | null;
  daysUntilNextPayday: number | null;
  nextPaydayDate: string | null;
  nextPaydayAmount: number | null;
  nextPaydayTitle: string | null;
  nextPaydayConfirmed: boolean | null;
  minReserveBalance: number;
}

export interface ProjectionResult {
  today: string;
  currentBalance: number;
  events: ProjectedEvent[];
  shortfalls: ShortfallWarning[];
  firstShortfall: ShortfallWarning | null;
  monthIncomeTotal: number;
  monthExpenseTotal: number;
  monthEndBalance: number;
  nextWithdrawal: ProjectedEvent | null;
  spendable: SpendableSummary;
  dailyEndingBalance: Record<string, number>;
}

export interface SimulationInput {
  cardId: number;
  amount: number;
  purchaseDate: string; // 'YYYY-MM-DD'
  installmentCount: number; // 1, 2, 3, 6, 12...
  firstPaymentDate: string; // 'YYYY-MM-DD'
}

export interface SimulationResult {
  beforeProjection: ProjectionResult;
  afterProjection: ProjectionResult;
  cardName: string;
  firstPaymentDate: string;
  firstPaymentYearMonth: string;
  monthlyAddition: number;
  beforeBillAmount: number;
  afterBillAmount: number;
  beforeBalanceAfterPayment: number;
  afterBalanceAfterPayment: number;
  hasShortfall: boolean;
  firstShortfall: ShortfallWarning | null;
  spendableBefore: SpendableSummary;
  spendableAfter: SpendableSummary;
  spendableDiffMonthEnd: number;
  spendableDiffNextPayday: number;
  isInstallmentEstimate: boolean; // 分割手数料を含まない概算表示フラグ
  scheduledPaymentDates: { date: string; amount: number }[];
}

export interface AllFinancialData {
  settings: AppSettings;
  cards: CreditCard[];
  cardBills: CardBill[];
  installments: InstallmentPlan[];
  fixedCosts: FixedCost[];
  fixedCostOverrides: FixedCostOverride[];
  incomes: IncomeSource[];
  incomeOverrides: IncomeOverride[];
}

export interface AutoReflectResult {
  appliedEvents: CashflowEvent[];
  balanceDelta: number;
  newBalance: number;
}
