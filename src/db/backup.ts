import { db, type ShikinDatabase } from './database';
import { iconSetKey, parseIconSet } from '../components/PaymentImage';
import type { AllFinancialData } from '../types/models';

const keys = [iconSetKey, ...[1, 2, 3, 4, 5].map((i) => 'shikin-icon-' + i)];
function images() {
  return Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)]));
}
function replaceImages(values: ReturnType<typeof images>) {
  for (const k of keys) localStorage.removeItem(k);
  for (const k of keys) {
    const value = values[k];
    if (value !== null) localStorage.setItem(k, value);
  }
}
type Backup = {
  version: 1;
  created: string;
  rows: Omit<AllFinancialData, 'settings'> & { settings: AllFinancialData['settings'][] };
  images: ReturnType<typeof images>;
};
async function digest(payload: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
}
export async function exportBackup(database = db) {
  const rows = await database.transaction('r', database.tables, async () =>
    Object.fromEntries(await Promise.all(database.tables.map(async (t) => [t.name, await t.toArray()])))
  );
  const created = new Date().toISOString();
  const payload = JSON.stringify({ version: 1, created, rows, images: images() });
  return { created, text: JSON.stringify({ payload, checksum: await digest(payload) }) };
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('バックアップの形式または内容が正しくありません');
}
const int = (v: number) => Number.isSafeInteger(v);
const day = (v: number) => int(v) && v >= 1 && v <= 31;
const month = (v: string) => /^\d{4}-(0[1-9]|1[012])$/.test(v);
const date = (v: string) =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && new Date(v).toISOString().slice(0, 10) === v;
const str = (v: unknown) => typeof v === 'string';
const flag = (v: unknown) => typeof v === 'boolean';
const amount = (v: number) => int(v) && v >= 0;
export function validateRows(r: Backup['rows'], database: ShikinDatabase) {
  check(Object.keys(r).length === database.tables.length);
  for (const table of database.tables) {
    const rows = r[table.name as keyof typeof r];
    check(Array.isArray(rows) && new Set(rows.map((x) => x.id)).size === rows.length);
    if (table.name !== 'settings')
      for (const row of rows) check(typeof row.id === 'number' && int(row.id) && row.id > 0);
  }
  const [s] = r.settings;
  check(
    r.settings.length === 1 &&
      s.id === 'main' &&
      str(s.bankName) &&
      flag(s.onboardingDismissed) &&
      (s.currentBalance === null || int(s.currentBalance)) &&
      amount(s.minReserveBalance) &&
      ['system', 'dark', 'light'].includes(s.theme) &&
      (!s.balanceThrough || date(s.balanceThrough)) &&
      (s.balanceUpdatedAt === null || Number.isFinite(Date.parse(s.balanceUpdatedAt)))
  );
  check(s.history === undefined || Array.isArray(s.history));
  check(
    s.postings === undefined ||
      (s.postings && typeof s.postings === 'object' && !Array.isArray(s.postings))
  );
  if (s.history)
    for (const h of s.history) check(date(h.date) && int(h.balance) && int(h.delta) && str(h.title));
  if (s.postings)
    for (const p of Object.values(s.postings))
      check(date(p.date) && month(p.month) && str(p.title) && int(p.signed) && flag(p.held));
  if (s.wishes !== undefined) {
    check(Array.isArray(s.wishes) && new Set(s.wishes.map((x) => x.id)).size === s.wishes.length);
    for (const w of s.wishes)
      check(
        str(w.id) &&
          str(w.name) &&
          w.name.trim() &&
          flag(w.purchased) &&
          (w.amount === undefined || amount(w.amount)) &&
          (w.url === undefined || (str(w.url) && /^https?:\/\//i.test(w.url) && new URL(w.url).host))
      );
  }
  for (const c of r.cards)
    check(
      str(c.name) &&
        (c.inactive === undefined || flag(c.inactive)) &&
        ['paidy', 'credit'].includes(c.kind) &&
        day(c.paymentDay) &&
        (c.closingDay === null || day(c.closingDay)) &&
        [1, 2].includes(c.paymentMonthOffset)
    );
  for (const ids of [
    r.cardBills.map((b) => b.cardId + '-' + b.yearMonth),
    r.incomeOverrides.map((o) => o.incomeId + '-' + o.yearMonth),
    r.fixedCostOverrides.map((o) => o.fixedCostId + '-' + o.yearMonth),
  ])
    check(new Set(ids).size === ids.length);
  for (const b of r.cardBills)
    check(
      r.cards.some((c) => c.id === b.cardId) &&
        amount(b.amount) &&
        date(b.paymentDate) &&
        month(b.yearMonth) &&
        flag(b.isPaid) &&
        (b.includesInstallments === undefined || flag(b.includesInstallments)) &&
        flag(b.isConfirmed) &&
        flag(b.reflectedInBalance)
    );
  for (const i of r.installments)
    check(
      str(i.productName) &&
        str(i.providerName) &&
        month(i.startYearMonth) &&
        day(i.paymentDay) &&
        amount(i.totalAmount) &&
        amount(i.monthlyAmount) &&
        amount(i.paidCount) &&
        int(i.totalCount) &&
        i.totalCount > 0 &&
        i.paidCount <= i.totalCount
    );
  for (const f of [...r.fixedCosts, ...r.incomes])
    check(
      date(f.startDate) && (!f.endDate || date(f.endDate)) && amount(f.amount) && flag(f.isConfirmed)
    );
  for (const f of r.fixedCosts)
    check(
      str(f.name) &&
        day(f.paymentDay) &&
        ['monthly', 'quarterly', 'semiannual', 'yearly', 'once'].includes(f.frequency) &&
        ['cash', 'card', 'bank'].includes(f.paymentMethod)
    );
  for (const i of r.incomes)
    check(
      str(i.sourceName) &&
        day(i.payDay) &&
        ['monthly', 'once'].includes(i.frequency) &&
        (!i.amountMode || ['fixed', 'per_month'].includes(i.amountMode))
    );
  for (const o of [...r.fixedCostOverrides, ...r.incomeOverrides])
    check(
      month(o.yearMonth) &&
        (o.amount === undefined || amount(o.amount)) &&
        flag(o.reflectedInBalance) &&
        (o.isConfirmed === undefined || flag(o.isConfirmed)) &&
        (o.isSkipped === undefined || flag(o.isSkipped))
    );
  for (const o of r.fixedCostOverrides)
    check(
      r.fixedCosts.some((f) => f.id === o.fixedCostId) &&
        flag(o.isPaid) &&
        (!o.paymentDate || date(o.paymentDate))
    );
  for (const o of r.incomeOverrides)
    check(
      r.incomes.some((i) => i.id === o.incomeId) && flag(o.isReceived) && (!o.payDate || date(o.payDate))
    );
}
export async function readBackup(text: string, database = db): Promise<Backup> {
  const { payload, checksum } = JSON.parse(text);
  check(typeof payload === 'string' && (await digest(payload)) === checksum);
  const b: Backup = JSON.parse(payload);
  check(b.version === 1 && new Date(b.created).toISOString() === b.created);
  validateRows(b.rows, database);
  for (const k of keys) {
    const v = b.images[k];
    if (v === null) continue;
    check(str(v));
    const sources = k === iconSetKey ? parseIconSet(v).map((i) => i.src) : [v];
    for (const src of sources) {
      check(/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(src));
      const img = new Image();
      img.src = src;
      await img.decode();
    }
  }
  return b;
}
export async function restoreBackup(text: string, database = db) {
  const b = await readBackup(text, database);
  let old: ReturnType<typeof images> | undefined;
  try {
    await database.transaction('rw', database.tables, async () => {
      for (const t of database.tables) {
        await t.clear();
        await t.bulkAdd(b.rows[t.name as keyof Backup['rows']]);
      }
      // Keep storage writes synchronous so a quota error aborts the IndexedDB transaction.
      old = images();
      replaceImages(b.images);
    });
  } catch (e) {
    if (old) replaceImages(old);
    throw e;
  }
}
