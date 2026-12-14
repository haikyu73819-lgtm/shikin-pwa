import { useState } from 'react';

export const iconNames = ['PayPay', 'ヨドバシ', 'ペイディ', 'povo', 'その他'];
export const iconSetKey = 'shikin-icon-set-v1';

function iconSlot(name: string) {
  if (/paypay/i.test(name)) return 1;
  if (/ヨドバシ/.test(name)) return 2;
  if (/ペイディ|paidy/i.test(name)) return 3;
  if (/povo/i.test(name)) return 4;
  return 5;
}

type IconPhoto = { src: string; x: number; y: number; scale: number; cutout?: 'standard' | 'dark' };
const localImage = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;

export function parseIconSet(raw: string): IconPhoto[] {
  const items = JSON.parse(raw);
  if (!Array.isArray(items) || items.length !== iconNames.length) throw Error('Invalid icon count');
  return items.map(({ src, x, y, scale, cutout }) => {
    if (
      typeof src !== 'string' ||
      !localImage.test(src) ||
      ![x, y, scale].every(Number.isFinite) ||
      x < 0 ||
      x > 100 ||
      y < 0 ||
      y > 100 ||
      scale < 1 ||
      scale > 4
    )
      throw Error('Invalid local icon');
    // Keep the original crop fields for sets imported by earlier versions.
    const item: IconPhoto = { src, x, y, scale };
    if (cutout === 'standard' || cutout === 'dark') item.cutout = cutout;
    return item;
  });
}

let cache: { raw: string; items: IconPhoto[] } | undefined;

export function readIconSet() {
  try {
    const raw = localStorage.getItem(iconSetKey);
    if (!raw) return undefined;
    if (cache?.raw !== raw) cache = { raw, items: parseIconSet(raw) };
    return cache.items;
  } catch {
    return undefined;
  }
}

export function PaymentImage({ name }: { name: string }) {
  const [failed, setFailed] = useState<string>();
  const slot = iconSlot(name);
  let custom: string | null;
  try {
    custom = localStorage.getItem('shikin-icon-' + slot);
  } catch {
    return null;
  }
  if (custom && localImage.test(custom)) {
    if (failed === custom) return null;
    return (
      <img
        className="payment-image"
        src={custom}
        alt=""
        width="42"
        height="42"
        onError={() => setFailed(custom)}
      />
    );
  }

  const photo = readIconSet()?.[slot - 1];
  if (!photo || failed === photo.src) return null;
  if (photo.cutout) {
    return (
      <span className="payment-image payment-cutout" data-tone={photo.cutout} aria-hidden="true">
        <img alt="" src={photo.src} onError={() => setFailed(photo.src)} />
      </span>
    );
  }
  return (
    <span className="payment-image photo-frame" aria-hidden="true">
      <img
        alt=""
        src={photo.src}
        onError={() => setFailed(photo.src)}
        style={{
          height: photo.scale * 100 + '%',
          transform: 'translate(-' + photo.x + '%, -' + photo.y + '%)',
        }}
      />
    </span>
  );
}

export function IconSetControl() {
  const [active, setActive] = useState(() => !!readIconSet());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function load(file: File) {
    setBusy(true);
    try {
      if (file.size > 1000000) throw Error('File too large');
      const items = parseIconSet(await file.text());
      // Decode every entry before replacing the previous set in one write.
      await Promise.all(
        items.map(({ src }) => {
          const img = new Image();
          img.src = src;
          return img.decode();
        })
      );
      localStorage.setItem(iconSetKey, JSON.stringify(items));
      setActive(true);
      setMessage('5種類の画像を読み込みました。');
    } catch {
      setMessage('読み込めませんでした。画像セットの形式・サイズと端末の空き容量をご確認ください。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="icon-set">
      <strong>画像セット{active && ' · 使用中'}</strong>
      <p className="muted">5種類をまとめて登録できます。個別に登録した画像が優先されます。</p>
      {active && (
        <div className="icon-list">
          {iconNames.map((name) => (
            <div key={name}>
              <PaymentImage name={name} />
              {name}
            </div>
          ))}
        </div>
      )}
      <label className="btn btn-primary">
        画像セットを読み込む
        <input
          className="icon-set-file"
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void load(file);
          }}
        />
      </label>
      {active && (
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => {
            localStorage.removeItem(iconSetKey);
            setActive(false);
            setMessage('画像セットを解除しました。個別画像はそのままです。');
          }}
        >
          セットを解除
        </button>
      )}
      <div role="status">{message}</div>
    </div>
  );
}
