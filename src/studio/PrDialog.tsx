// 「PR にする」の窓。チケットのキー（任意）・何を直したか・下書き（Draft）の PR にするかを聞き、編集用のサーバーに頼む
// main の画面が変わっていたら（409 main-changed）、上書きしてよいかを聞く
import { useState, type FormEvent } from 'react';
import { BackendError } from './backend.js';

export interface PrDialogProps {
  screen: string;
  isNew?: boolean;
  jiraPrefix?: string;
  pagePathPrefix?: string;
  onCreate: (req: { jiraKey: string; summary: string; draft: boolean; force: boolean }) => Promise<{ number: number; url: string }>;
  onClose: () => void;
}

export function PrDialog({ screen, isNew = false, jiraPrefix = 'APP', pagePathPrefix = '/p/', onCreate, onClose }: PrDialogProps) {
  const [jiraKey, setJiraKey] = useState('');
  const [summary, setSummary] = useState('');
  const [draft, setDraft] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mainChanged, setMainChanged] = useState(false);
  const [done, setDone] = useState<{ number: number; url: string } | null>(null);

  const keyRe = new RegExp(`^${jiraPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-[1-9][0-9]{0,5}$`);
  const keyOk = jiraKey === '' || keyRe.test(jiraKey);

  const submit = async (e: FormEvent, force = false) => {
    e.preventDefault();
    if (!keyOk) return;
    setBusy(true);
    setError('');
    try {
      setDone(await onCreate({ jiraKey, summary, draft, force }));
    } catch (err) {
      if (err instanceof BackendError && err.code === 'main-changed') setMainChanged(true);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="studio-dialog" role="dialog" aria-modal="true" aria-labelledby="pr-title">
      <form className="studio-dialog-box" onSubmit={(e) => void submit(e)}>
        <h2 id="pr-title">{isNew ? `新しい画面「${screen}」を PR にする` : `「${screen}」の直しを PR にする`}</h2>
        {done ? (
          <>
            <p role="status">
              PR #{done.number} を作りました。
              {draft ? '下書き（Draft）なので、まだマージされません。PR に付くプレビューで確かめてから Ready にしてください。' : 'CI が通ると自動でマージされ、開発用サーバーに反映されます。'}
            </p>
            <p>
              <a href={done.url} target="_blank" rel="noreferrer">
                PR を開く
              </a>
            </p>
            <button type="button" onClick={onClose}>
              閉じる
            </button>
          </>
        ) : (
          <>
            {isNew ? (
              <p className="studio-note">
                マージすると <code>{pagePathPrefix}{screen}</code> で見られるようになります。
              </p>
            ) : null}
            <label>
              Jira のチケットのキー（任意。例 {jiraPrefix}-12）
              <input
                value={jiraKey}
                onChange={(e) => setJiraKey(e.target.value.trim().toUpperCase())}
                aria-invalid={!keyOk}
                placeholder={`${jiraPrefix}-番号`}
              />
            </label>
            {!keyOk ? <p className="studio-bad">{jiraPrefix}-番号 の形で書いてください</p> : null}
            <label>
              {isNew ? 'どんな画面か（1行。PR の本文に入る）' : '何を直したか（1行。PR の本文に入る）'}
              <input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={200} placeholder={isNew ? '例: お知らせの案内ページを足した' : '例: 件数のカードの並びを変えた'} />
            </label>
            <label className="studio-check">
              <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
              下書き（Draft）の PR にする（外すと、CI が通れば自動でマージされて反映される）
            </label>
            {error ? (
              <p className="studio-bad" role="alert">
                {error}
              </p>
            ) : null}
            <div className="studio-dialog-actions">
              <button type="button" onClick={onClose} disabled={busy}>
                やめる
              </button>
              {mainChanged ? (
                <button type="button" onClick={(e) => void submit(e, true)} disabled={busy || !keyOk}>
                  main の変更を上書きして PR にする
                </button>
              ) : (
                <button type="submit" disabled={busy || !keyOk}>
                  {busy ? '作っています…' : 'PR を作る'}
                </button>
              )}
            </div>
          </>
        )}
      </form>
    </div>
  );
}
