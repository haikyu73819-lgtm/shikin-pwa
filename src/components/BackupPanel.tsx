import { useState } from 'react';
import { exportBackup, readBackup, restoreBackup } from '../db/backup';
import { useConfirmation } from './confirmChange';
import { formatDateTimeJST } from '../logic/dateUtils';
export function BackupPanel() {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const { confirmRestore } = useConfirmation();
  async function run(file?: File) {
    setBusy(true);
    try {
      if (file) {
        const text = await file.text();
        const backup = await readBackup(text);
        const time = formatDateTimeJST(backup.created);
        setStatus('選択したファイル　' + time);
        if (await confirmRestore(time)) {
          await restoreBackup(text);
          location.reload();
        }
      } else {
        const { text, created } = await exportBackup();
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        link.download = 'shikin-' + created.replace(/[:.]/g, '-') + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        setStatus('作成日時　' + formatDateTimeJST(created));
      }
    } catch {
      setStatus(
        file
          ? '復元できません。ファイルの形式・破損や空き容量をご確認ください。'
          : '作成できません。保存環境をご確認ください。'
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card planner">
      <h2 className="section-title">バックアップと復元</h2>
      <p>
        残高・予定・履歴・画像・設定・欲しいものを含む暗号化されていないファイルです。安全な場所に保管してください。
      </p>
      <button className="btn btn-primary" disabled={busy} onClick={() => run()}>
        ファイルに保存
      </button>
      <label>
        ファイルから復元
        <input
          type="file"
          disabled={busy}
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void run(file);
          }}
        />
      </label>
      <small role="status">{status}</small>
    </section>
  );
}
