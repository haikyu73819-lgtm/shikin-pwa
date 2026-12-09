import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PaymentsView } from '../views/PaymentsView';
import * as actions from '../db/actions';
import { DEFAULT_SETTINGS } from '../db/database';
import type { AllFinancialData } from '../types/models';

const data: AllFinancialData = {
  settings: DEFAULT_SETTINGS,
  cards: [{id: 1, name: 'テストカード', kind: 'credit', closingDay: 31, paymentDay: 20, paymentMonthOffset: 1, createdAt: '2026-12-01'}],
  cardBills: [{id: 2, cardId: 1, yearMonth: '2026-12', amount: 500, paymentDate: '2026-12-20', isPaid: false, isConfirmed: true, reflectedInBalance: false}],
  installments: [], fixedCosts: [], fixedCostOverrides: [], incomes: [], incomeOverrides: [],
};
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('削除と支払い変更はキャンセルでき、承認後だけ書き込む', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const remove = vi.spyOn(actions, 'deleteCard').mockResolvedValue(undefined);
  const change = vi.spyOn(actions, 'toggleCardBillPaid').mockResolvedValue(undefined);
  render(<PaymentsView data={data} today="2026-12-01" />);
  const del = screen.getByRole('button', {name: 'カードを削除'});
  const pay = screen.getByRole('button', {name: '済へ'});
  fireEvent.click(del);
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('テストカード'));
  fireEvent.click(pay);
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('支払い済み'));
  expect(remove).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(pay);
  fireEvent.click(del);
  expect(change).toHaveBeenCalledWith(2, true, true);
  expect(remove).toHaveBeenCalledWith(1);
});

it('金額だけの編集は確認なしで保存できる', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const save = vi.spyOn(actions, 'upsertCardBill').mockResolvedValue(2);
  render(<PaymentsView data={data} today="2026-12-01" />);
  fireEvent.click(screen.getByRole('button', {name: '金額を編集'}));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByRole('spinbutton'), {target: {value: '700'}});
  await act(async () => { fireEvent.submit(dialog.querySelector('form')!); });
  expect(confirm).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledWith(expect.objectContaining({amount: 700, isPaid: false}));
});
