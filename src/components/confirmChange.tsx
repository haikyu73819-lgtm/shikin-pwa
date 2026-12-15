import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

interface Prompt {
  title: string;
  detail: string;
  action: '削除する' | '変更する';
}
type Ask = (prompt: Prompt) => Promise<boolean>;
const Confirmation = createContext<Ask>(async () => false);

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const resolve = useRef<((approved: boolean) => void) | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const ask: Ask = (next) => {
    if (resolve.current) return Promise.resolve(false);
    return new Promise((answer) => {
      resolve.current = answer;
      setPrompt(next);
    });
  };
  function finish(approved: boolean) {
    const answer = resolve.current;
    resolve.current = null;
    dialog.current?.close();
    setPrompt(null);
    answer?.(approved);
  }
  useEffect(() => {
    if (prompt && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [prompt]);
  useEffect(
    () => () => {
      resolve.current?.(false);
      resolve.current = null;
    },
    []
  );
  return (
    <Confirmation.Provider value={ask}>
      {children}
      {prompt && (
        <dialog
          className="change-dialog"
          ref={dialog}
          role="alertdialog"
          aria-labelledby="change-title"
          aria-describedby="change-detail"
          onCancel={(event) => {
            event.preventDefault();
            finish(false);
          }}
        >
          <h2 id="change-title">{prompt.title}</h2>
          <p id="change-detail">{prompt.detail}</p>
          <div className="change-actions">
            <button type="button" autoFocus onClick={() => finish(false)}>
              キャンセル
            </button>
            <button
              type="button"
              className={prompt.action === '削除する' ? 'remove' : 'approve'}
              onClick={() => finish(true)}
            >
              {prompt.action}
            </button>
          </div>
        </dialog>
      )}
    </Confirmation.Provider>
  );
}

export function useConfirmation() {
  const ask = useContext(Confirmation);
  return {
    confirmRestore: (time: string) =>
      ask({
        title: 'バックアップを復元しますか？',
        detail:
          time + ' の内容で現在の全データと画像を置き換えます。元に戻すには事前に保存してください。',
        action: '変更する',
      }),
    confirmRemoval: (name: string, detail: string) =>
      ask({ title: `「${name}」を削除しますか？`, detail, action: '削除する' }),
    confirmStatus: (name: string, period: string, next: string) =>
      ask({ title: `「${next}」に変更しますか？`, detail: `${name}（${period}）`, action: '変更する' }),
    confirmPaidCount: (name: string, count: number) =>
      ask({
        title: '支払い済み回数を変更しますか？',
        detail: `${name}の支払い済み回数を${count}回に変更します。`,
        action: '変更する',
      }),
  };
}
