export function confirmRemoval(name: string, detail: string): boolean {
  return window.confirm(`「${name}」を削除しますか？\n${detail}`);
}

export function confirmStatus(name: string, period: string, nextStatus: string): boolean {
  return window.confirm(`「${name}」（${period}）を「${nextStatus}」に変更しますか？`);
}

export function confirmPaidCount(name: string, nextCount: number): boolean {
  return window.confirm(`「${name}」の支払い済み回数を${nextCount}回に変更しますか？`);
}
