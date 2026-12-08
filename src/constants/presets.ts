import type { CardKind, FixedCostFrequency, FixedCostPaymentMethod } from '../types/models';

/**
 * 初期登録候補プリセット
 * ※架空の金額や支払日は実データとして自動登録せず、
 *   ユーザーが自分で入力する際の候補ボタンとして利用します。
 */

export const DEFAULT_BANK_NAME = '七十七銀行';

export interface CardPreset {
  name: string;
  kind: CardKind;
  description: string;
}

export const CARD_PRESETS: CardPreset[] = [
  {
    name: 'PayPayカード（VISA）',
    kind: 'credit',
    description: 'クレジットカード',
  },
  {
    name: 'ヨドバシのクレジットカード',
    kind: 'credit',
    description: 'クレジットカード',
  },
  {
    name: 'ペイディ',
    kind: 'paidy',
    description: '通常の後払い利用分',
  },
];

export interface InstallmentPreset {
  productName: string;
  providerName: string;
  description: string;
}

export const INSTALLMENT_PRESETS: InstallmentPreset[] = [
  {
    productName: 'iPhone 分割払い',
    providerName: 'ペイディあと払いプランApple専用',
    description: '分割払い・残回数自動計算',
  },
];

export interface FixedCostPreset {
  name: string;
  paymentMethod: FixedCostPaymentMethod;
  frequency: FixedCostFrequency;
  description: string;
}

export const FIXED_COST_PRESETS: FixedCostPreset[] = [
  {
    name: '通学定期',
    paymentMethod: 'cash',
    frequency: 'monthly',
    description: '現金払い・買わない月はスキップ可',
  },
  {
    name: 'povo',
    paymentMethod: 'card',
    frequency: 'monthly',
    description: 'ペイディ・カード払い',
  },
  {
    name: '単発の出費',
    paymentMethod: 'cash',
    frequency: 'once',
    description: '飲み会・旅行・教材費など',
  },
  {
    name: 'その他のサブスクリプション・固定費',
    paymentMethod: 'card',
    frequency: 'monthly',
    description: '毎月のサブスク・定額サービス',
  },
];

export interface IncomePreset {
  sourceName: string;
  frequency: 'monthly' | 'once';
  description: string;
}

export const INCOME_PRESETS: IncomePreset[] = [
  {
    sourceName: 'アルバイトの給料',
    frequency: 'monthly',
    description: '毎月のバイト代（複数登録可）',
  },
  {
    sourceName: '臨時収入',
    frequency: 'once',
    description: '単発の入金予定',
  },
];
