import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PaymentsView } from '../views/PaymentsView';
import { ConfirmationProvider } from '../components/confirmChange';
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

it('削除と支払い変更はキャンセルでき、承認後だけ書き込む', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const remove = vi.spyOn(actions, 'deleteCard').mockResolvedValue(undefined);
  const change = vi.spyOn(actions, 'toggleCardBillPaid').mockResolvedValue(undefined);
  render(<ConfirmationProvider><PaymentsView data={data} today="2026-12-01" /></ConfirmationProvider>);
  const del = screen.getByRole('button', {name: 'カードを削除'});
  const pay = screen.getByRole('button', {name: '済へ'});
  for (const [trigger, label] of [[del, 'テストカード'], [pay, '支払い済み']] as const) {
    fireEvent.click(trigger);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent(label);
    expect(remove).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(dialog).getByText('キャンセル')); });
    expect(remove).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  }
  fireEvent.click(pay);
  await act(async () => { fireEvent.click(screen.getByText('変更する')); });
  fireEvent.click(del);
  await act(async () => { fireEvent.click(screen.getByText('削除する')); });
  expect(change).toHaveBeenCalledWith(2, true, true);
  expect(remove).toHaveBeenCalledWith(1);
});

it('金額だけの編集は確認なしで保存できる', async () => {
  const save = vi.spyOn(actions, 'upsertCardBill').mockResolvedValue(2);
  render(<ConfirmationProvider><PaymentsView data={data} today="2026-12-01" /></ConfirmationProvider>);
  fireEvent.click(screen.getByRole('button', {name: '金額を編集'}));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByRole('spinbutton'), {target: {value: '700'}});
  await act(async () => { fireEvent.submit(dialog.querySelector('form')!); });
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(save).toHaveBeenCalledWith(expect.objectContaining({amount: 700, isPaid: false}));
});
