import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { PaymentImage, parseIconSet, iconSetKey } from '../components/PaymentImage';

afterEach(() => {
  cleanup();
  localStorage.removeItem(iconSetKey);
  for (let slot = 1; slot <= 5; slot++) localStorage.removeItem('shikin-icon-' + slot);
});

it('未登録時は代替図柄や空の画像枠を作らない', () => {
  const { container } = render(<PaymentImage name="PayPay" />);
  expect(container).toBeEmptyDOMElement();
});

it.each(
  ['PayPayカード', 'ヨドバシカード', 'ペイディ', 'povo', '通信費'].map(
    (name, i) => [name, i + 1] as const
  )
)('%s の登録済み画像は引き続き同じ保存先から読み込む', (name, slot) => {
  const key = 'shikin-icon-' + slot;
  const data = 'data:image/png;base64,AA==';
  localStorage.setItem(key, data);
  const { container } = render(<PaymentImage name={name} />);
  const img = container.querySelector('img')!;
  expect(img).toHaveAttribute('src', data);
  fireEvent.error(img);
  expect(container).toBeEmptyDOMElement();
  expect(localStorage.getItem(key)).toBe(data);
});

it('セット登録後も個別画像を優先し、未登録の項目にセットを使う', () => {
  const src = 'data:image/jpeg;base64,AAAA';
  const custom = 'data:image/png;base64,AAAA';
  const items = Array(5).fill({ src, x: 50, y: 50, scale: 1 });
  localStorage.setItem(iconSetKey, JSON.stringify(items));
  localStorage.setItem('shikin-icon-1', custom);
  const { container } = render(
    <>
      <PaymentImage name="PayPay" />
      <PaymentImage name="povo" />
    </>
  );
  const images = container.querySelectorAll('img');
  expect(images[0]).toHaveAttribute('src', custom);
  expect(images[1]).toHaveAttribute('src', src);
});

it('セットから外部画像やSVGを読み込まない', () => {
  for (const src of ['https://example.com/test.jpg', 'data:image/svg+xml;base64,AAAA']) {
    expect(() => parseIconSet(JSON.stringify(Array(5).fill({ src, x: 50, y: 50, scale: 1 })))).toThrow();
  }
});

it('透過セットは台紙なしで表示し、従来の位置指定付き写真も読み込める', () => {
  const src = 'data:image/png;base64,AAAA';
  const photos = Array(5).fill({ src, x: 48, y: 60, scale: 1.8 });
  photos[0] = { src, x: 50, y: 50, scale: 1, cutout: 'dark' };
  const saved = JSON.stringify(parseIconSet(JSON.stringify(photos)));
  localStorage.setItem(iconSetKey, saved);
  const { container } = render(
    <>
      <PaymentImage name="PayPay" />
      <PaymentImage name="ヨドバシ" />
    </>
  );
  expect(container.querySelector('.payment-cutout')).toHaveAttribute('data-tone', 'dark');
  expect(container.querySelector('.payment-cutout img')).toHaveAttribute('src', src);
  expect(container.querySelector('.photo-frame img')).toHaveStyle({ height: '180%' });
  expect(localStorage.getItem(iconSetKey)).toBe(saved);
});
