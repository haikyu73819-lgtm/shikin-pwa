/**
 * 日本時間（Asia/Tokyo）ベースの日付・通貨ユーティリティ
 * 月末（31日指定の2月・4月など）や年またぎ（12月→1月）を正確に処理します。
 */

export function getTodayJST(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now); // 'YYYY-MM-DD'
}

export function isoToDateJST(isoString: string | null): string | null {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return getTodayJST(date);
}

export function getNowISOJST(now: Date = new Date()): string {
  return now.toISOString();
}

export function formatDateTimeJST(isoString: string | null): string {
  if (!isoString) return '未更新';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '未更新';
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getDaysInMonth(year: number, month: number): number {
  // month: 1-12
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * 指定された年月に存在しない日付（例：2月30日、4月31日）をその月の末日に丸める
 */
export function resolveDayInMonth(year: number, month: number, desiredDay: number): string {
  const safeDay = Math.max(1, Math.min(desiredDay, getDaysInMonth(year, month)));
  return `${year}-${pad2(month)}-${pad2(safeDay)}`;
}

export function parseYearMonth(yearMonth: string): { year: number; month: number } {
  const [y, m] = yearMonth.split('-').map(Number);
  return { year: y, month: m };
}

export function toYearMonth(dateStr: string): string {
  return dateStr.slice(0, 7);
}

export function addMonths(yearMonth: string, offset: number): string {
  const { year, month } = parseYearMonth(yearMonth);
  const totalMonths = year * 12 + (month - 1) + offset;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (((totalMonths % 12) + 12) % 12) + 1;
  return `${nextYear}-${pad2(nextMonth)}`;
}

export function diffMonths(fromYM: string, toYM: string): number {
  const a = parseYearMonth(fromYM);
  const b = parseYearMonth(toYM);
  return (b.year - a.year) * 12 + (b.month - a.month);
}

export function getMonthEndDate(yearMonth: string): string {
  const { year, month } = parseYearMonth(yearMonth);
  return resolveDayInMonth(year, month, 31);
}

export function getMonthStartDate(yearMonth: string): string {
  return `${yearMonth}-01`;
}

export function diffDays(fromDate: string, toDate: string): number {
  const [fy, fm, fd] = fromDate.split('-').map(Number);
  const [ty, tm, td] = toDate.split('-').map(Number);
  const a = Date.UTC(fy, fm - 1, fd);
  const b = Date.UTC(ty, tm - 1, td);
  return Math.round((b - a) / 86400000);
}

export function formatCurrency(amount: number, showSign = false): string {
  const abs = Math.abs(Math.round(amount));
  const formatted = new Intl.NumberFormat('ja-JP').format(abs);
  if (amount < 0) return `-¥${formatted}`;
  if (showSign && amount > 0) return `+¥${formatted}`;
  return `¥${formatted}`;
}

export function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const wd = weekdays[dt.getUTCDay()];
  return `${m}/${d}（${wd}）`;
}

export function formatYearMonthJP(yearMonth: string): string {
  const { year, month } = parseYearMonth(yearMonth);
  return `${year}年${month}月`;
}

export function getCalendarGrid(yearMonth: string): { date: string; inMonth: boolean }[] {
  const { year, month } = parseYearMonth(yearMonth);
  const firstDayOfWeek = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=日
  const daysInMonth = getDaysInMonth(year, month);
  const prevYM = addMonths(yearMonth, -1);
  const { year: py, month: pm } = parseYearMonth(prevYM);
  const prevDays = getDaysInMonth(py, pm);

  const cells: { date: string; inMonth: boolean }[] = [];

  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    const d = prevDays - i;
    cells.push({ date: `${py}-${pad2(pm)}-${pad2(d)}`, inMonth: false });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ date: `${year}-${pad2(month)}-${pad2(d)}`, inMonth: true });
  }
  const nextYM = addMonths(yearMonth, 1);
  const { year: ny, month: nm } = parseYearMonth(nextYM);
  let nextDay = 1;
  while (cells.length % 7 !== 0) {
    cells.push({ date: `${ny}-${pad2(nm)}-${pad2(nextDay)}`, inMonth: false });
    nextDay++;
  }
  return cells;
}

/**
 * カードの締め日・引き落とし日から、購入日に対する初回引き落とし予定日を自動計算
 */
export function estimateFirstPaymentDate(
  purchaseDate: string,
  closingDay: number | null,
  paymentDay: number,
  paymentMonthOffset: 1 | 2 = 1
): string {
  const purchaseYM = toYearMonth(purchaseDate);
  const { year, month } = parseYearMonth(purchaseYM);
  const purchaseDay = Number(purchaseDate.split('-')[2]);

  let billingMonthOffset = paymentMonthOffset;
  if (closingDay !== null) {
    const actualClosingDay = Math.min(closingDay, getDaysInMonth(year, month));
    if (purchaseDay > actualClosingDay) {
      billingMonthOffset += 1;
    }
  }

  const targetYM = addMonths(purchaseYM, billingMonthOffset);
  const { year: ty, month: tm } = parseYearMonth(targetYM);
  return resolveDayInMonth(ty, tm, paymentDay);
}
