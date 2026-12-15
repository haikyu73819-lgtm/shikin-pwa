import { useState } from 'react';
import type { AllFinancialData, ProjectionResult, Wish } from '../types/models';
import { diagnose, summarize, type Gap } from '../logic/planner';
import { formatCurrency as yen, formatYearMonthJP as ym } from '../logic/dateUtils';
import { Forecast } from './Forecast';
import { BottomSheet } from './BottomSheet';
import { db } from '../db/database';
import { useConfirmation } from './confirmChange';

type Props = { data: AllFinancialData; projection: ProjectionResult };
export function GapButton({ item, open }: { item: Gap; open: (item: Gap) => void }) {
  return (
    <button className="gap-link" onClick={() => open(item)}>
      {ym(item.month)}の{item.name}が未登録です ›
    </button>
  );
}
export function Outlook({
  data,
  projection,
  open,
  before,
}: { open: (item: Gap) => void; before?: ProjectionResult } & Props) {
  const [period, setPeriod] = useState(3);
  const rows = summarize(projection, data, period);
  const allMissing = before
    ? []
    : summarize(projection, data)
        .slice(period)
        .flatMap((m) => m.missing);
  const base = before && summarize(before, data, period);
  return (
    <div className="planner">
      <div className="segmented">
        {[3, 6, 12].map((n) => (
          <button
            key={n}
            aria-pressed={period === n}
            className={'segmented-btn ' + (period === n ? 'active' : '')}
            onClick={() => setPeriod(n)}
          >
            {n}か月
          </button>
        ))}
      </div>
      <Forecast projection={projection} months={period} />
      <small>本日以降の月末見込み。未登録分は含みません。</small>
      {rows.some((m) => m.short || m.below) && (
        <p className="negative">
          {rows.find((m) => m.short || m.below)?.below || rows.find((m) => m.short)?.short}{' '}
          から残高に注意
        </p>
      )}
      <details>
        <summary>月別の収支と最低残高</summary>
        {base && <small>月末残高は購入前 → 購入後の順です。</small>}
        {!base && (
          <p>
            今月全体の予定　入金 {yen(projection.monthIncomeTotal)} ／ 出金{' '}
            {yen(projection.monthExpenseTotal)}
          </p>
        )}
        {rows.map((m, i) => (
          <div className="plan-line" key={m.month}>
            <div className="between">
              <b>{ym(m.month)}</b>
              <strong>
                {base && yen(base[i].end) + ' → '}
                {yen(m.end)}
              </strong>
            </div>
            <p>
              入金 {yen(m.income)}　出金 {yen(m.expense)}
              <br />
              最低 {yen(m.low)} ·{' '}
              {m.estimated ? '概算あり' : m.missing.length ? '未登録あり' : '登録分確定'}
              {base && '（試算を含む）'}
            </p>
            {m.short && <p className="negative">{m.short} 残高不足</p>}
            {m.below && data.settings.minReserveBalance > 0 && (
              <p className="negative">{m.below} 最低維持残高未満</p>
            )}
            {m.reduction > 0 && <p>完済で月額 {yen(m.reduction)} 減（分割分）</p>}
            {m.missing.map((x) => (
              <GapButton key={x.kind + x.id} item={x} open={open} />
            ))}
          </div>
        ))}
        {allMissing.length > 0 && <small>さらに先の未登録分は12か月表示で確認できます。</small>}
      </details>
    </div>
  );
}
export function Advice({ data, projection, amount }: { amount?: number } & Props) {
  const a = diagnose(data, projection, amount);
  return (
    <div className="advice">
      <small>買い時診断 · 直接一括 / 12か月{a.provisional ? ' · 概算を含む暫定結果' : ''}</small>
      <b>{a.label}</b>
      {a.date && (
        <p>
          {a.date} 以降 · 購入後最低 {yen(a.low!)}
        </p>
      )}
      <p>{a.reason}</p>
    </div>
  );
}
export async function changeWishes(change: (items: Wish[]) => Wish[]) {
  await db.transaction('rw', db.settings, async () => {
    const s = await db.settings.get('main');
    if (!s) throw Error();
    await db.settings.update('main', { wishes: change(s.wishes ?? []) });
  });
}
export const price = (w: Wish) => (w.amount == null ? '金額未定' : yen(w.amount));
export function Wishlist({ data, projection, simulate }: Props & { simulate: (ids: string[]) => void }) {
  const [show, setShow] = useState(false);
  const [done, setDone] = useState(false);
  const [draft, setDraft] = useState<Wish>();
  const [error, setError] = useState('');
  const wishes = data.settings.wishes ?? [];
  const waiting = wishes.filter((x) => !x.purchased);
  const { confirmRemoval } = useConfirmation();
  async function save(w: Wish, remove = false) {
    try {
      await changeWishes((items) =>
        remove
          ? items.filter((x) => x.id !== w.id)
          : items.some((x) => x.id === w.id)
            ? items.map((x) => (x.id === w.id ? w : x))
            : [w, ...items]
      );
      setDraft(undefined);
      setError('');
      return true;
    } catch {
      setError('保存できませんでした。空き容量を確認してください。');
    }
  }
  function list() {
    setShow(true);
    setDone(false);
    setError('');
    setDraft(undefined);
  }
  return (
    <section className="section planner">
      <div className="section-head">
        <h2>欲しいもの</h2>
        <button onClick={list}>一覧・追加 ›</button>
      </div>
      {waiting.length === 0 ? (
        <button className="btn btn-secondary" onClick={list}>
          ＋ 名前だけでメモ
        </button>
      ) : (
        waiting.slice(0, 2).map((w) => (
          <button key={w.id} className="wish-preview" onClick={list}>
            <span>{w.name}</span>
            <strong>{price(w)}</strong>
          </button>
        ))
      )}
      <BottomSheet open={show} title="欲しいものリスト" onClose={() => setShow(false)}>
        <div className="planner">
          <p>登録・購入済みへの変更では残高は変わりません。実際の支出は別途登録してください。</p>
          <form
            key={draft?.id ?? 'new'}
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fields = new FormData(form);
              const name = String(fields.get('name')).trim();
              const url = String(fields.get('url')).trim();
              const value = fields.get('price');
              if (
                !name ||
                (url && !/^https?:\/\//i.test(url)) ||
                (value && !Number.isSafeInteger(Number(value)))
              ) {
                setError('名前・金額・URL（http または https）を確認してください。');
                return;
              }
              void save({
                id: draft?.id ?? crypto.randomUUID(),
                name,
                url: url || undefined,
                amount: value ? Number(value) : undefined,
                purchased: draft?.purchased ?? false,
              }).then((saved) => {
                if (saved && !draft) {
                  form.reset();
                  setDone(false);
                }
              });
            }}
          >
            <label>
              名前
              <input className="form-input" required name="name" defaultValue={draft?.name} />
            </label>
            <div className="grid-2">
              <label>
                金額（任意）
                <input
                  className="form-input"
                  name="price"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  defaultValue={draft?.amount}
                />
              </label>
              <label>
                商品URL（任意）
                <input className="form-input" type="url" name="url" defaultValue={draft?.url} />
              </label>
            </div>
            <button className="btn btn-primary">{draft ? '変更を保存' : 'リストに追加'}</button>
            {draft && (
              <button type="button" className="btn btn-secondary" onClick={() => setDraft(undefined)}>
                キャンセル
              </button>
            )}
          </form>
          {error && <p role="alert">{error}</p>}
          <div className="segmented">
            {['検討中', '購入済み'].map((label, i) => (
              <button
                key={i}
                className={'segmented-btn ' + (done === !!i ? 'active' : '')}
                onClick={() => setDone(!!i)}
              >
                {label}
              </button>
            ))}
          </div>
          {!done && (
            <p>診断は1件ずつの結果です。まとめて購入する場合は試算画面で複数選択してください。</p>
          )}
          {wishes
            .filter((x) => x.purchased === done)
            .map((w) => (
              <article className="plan-line" key={w.id}>
                <div className="between">
                  <b>{w.name}</b>
                  <strong>{price(w)}</strong>
                </div>
                {w.url && (
                  <a href={w.url} rel="noopener noreferrer" target="_blank">
                    商品を見る ↗
                  </a>
                )}
                {!done && <Advice data={data} projection={projection} amount={w.amount} />}
                <div className="chip-row">
                  {!done && (
                    <button className="chip" onClick={() => simulate([w.id])}>
                      試算
                    </button>
                  )}
                  <button
                    className="chip"
                    onClick={() => {
                      setDraft(w);
                      document.querySelector('input[name=name]')?.scrollIntoView({ block: 'center' });
                    }}
                  >
                    編集
                  </button>
                  <button className="chip" onClick={() => save({ ...w, purchased: !done })}>
                    {done ? '検討中に戻す' : '購入済みにする'}
                  </button>
                  <button
                    className="chip"
                    onClick={async () => {
                      if (await confirmRemoval(w.name, '欲しいものリストから削除します。'))
                        await save(w, true);
                    }}
                  >
                    削除
                  </button>
                </div>
              </article>
            ))}
        </div>
      </BottomSheet>
    </section>
  );
}
