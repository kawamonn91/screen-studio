// 「新しい画面を作る」の窓。名前と見出しを聞き、下書きを作る
import { useState, type FormEvent } from 'react';
import { isValidNewName, SCREEN_TEMPLATES, type ScreenTemplate } from './backend.js';

export interface NewScreenDialogProps {
  existingNames: string[];
  pagePathPrefix?: string;
  onCreate: (name: string, title: string, template: ScreenTemplate) => Promise<void>;
  onClose: () => void;
}

export function NewScreenDialog({ existingNames, pagePathPrefix = '/p/', onCreate, onClose }: NewScreenDialogProps) {
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState<ScreenTemplate>('blank');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const trimmedName = name.trim();
  const trimmedTitle = title.trim();
  const nameValid = trimmedName === '' || isValidNewName(trimmedName);
  const duplicate = trimmedName !== '' && existingNames.includes(trimmedName);
  const titleValid = trimmedTitle.length <= 100;
  const canSubmit = !busy && trimmedName !== '' && nameValid && !duplicate && trimmedTitle !== '' && titleValid;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    try {
      await onCreate(trimmedName, trimmedTitle, template);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="studio-dialog" role="dialog" aria-modal="true" aria-labelledby="new-screen-title">
      <form className="studio-dialog-box" onSubmit={(e) => void submit(e)}>
        <h2 id="new-screen-title">新しい画面を作る</h2>
        <label>
          画面の名前（アドレスに使う。英小文字・数字・ハイフン）
          <input
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase())}
            maxLength={40}
            aria-invalid={!nameValid || duplicate}
            placeholder="例: notice"
          />
        </label>
        {!nameValid ? <p className="studio-bad">英小文字で始め、英小文字・数字・ハイフン（-）だけで 40 文字まで（末尾の - や -- は不可）にしてください</p> : null}
        {duplicate ? <p className="studio-bad">同じ名前の画面がすでにあります</p> : null}
        {trimmedName && nameValid && !duplicate ? (
          <p className="studio-note">
            アドレス: <code>{pagePathPrefix}{trimmedName}</code>（ファイル: <code>web/screens/{trimmedName}.json</code>）
          </p>
        ) : null}
        <label>
          見出し（画面のタイトル）
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="例: お知らせ" />
        </label>
        <label>
          ひな形
          <select value={template} onChange={(e) => setTemplate(e.target.value as ScreenTemplate)}>
            {SCREEN_TEMPLATES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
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
          <button type="submit" disabled={!canSubmit}>
            {busy ? '作っています…' : '作る'}
          </button>
        </div>
      </form>
    </div>
  );
}
