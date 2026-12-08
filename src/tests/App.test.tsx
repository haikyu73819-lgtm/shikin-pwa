import { describe, expect, it } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import App from '../App';

describe('UIレンダリングと5タブナビゲーション（iPhone表示検証）', () => {
  it('初回起動時に架空金額を表示せず、5つの下部タブが正しく切り替わる', async () => {
    render(<App />);

    // 下部5タブの存在確認
    expect(screen.getByRole('button', { name: 'ホーム' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'カレンダー' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '支払い' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'シミュレーション' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '設定' })).toBeInTheDocument();

    // 初回は現在残高が「未登録」で架空の金額が入っていないこと
    expect(screen.getByText('未登録')).toBeInTheDocument();

    // カレンダータブ切替
    fireEvent.click(screen.getByRole('button', { name: 'カレンダー' }));
    expect(screen.getByRole('heading', { name: 'カレンダー' })).toBeInTheDocument();

    // 支払いタブ切替（初期登録候補が表示されること）
    fireEvent.click(screen.getByRole('button', { name: '支払い' }));
    expect(screen.getByText('PayPayカード（VISA）')).toBeInTheDocument();
    expect(screen.getByText('ヨドバシのクレジットカード')).toBeInTheDocument();
    expect(screen.getByText('ペイディ')).toBeInTheDocument();

    // シミュレーションタブ切替
    fireEvent.click(screen.getByRole('button', { name: 'シミュレーション' }));
    expect(screen.getByRole('heading', { name: 'シミュレーション' })).toBeInTheDocument();

    // 設定タブ切替
    fireEvent.click(screen.getByRole('button', { name: '設定' }));
    expect(screen.getByText('最低維持残高')).toBeInTheDocument();
    expect(screen.getByText('テーマ設定')).toBeInTheDocument();
  });
});
