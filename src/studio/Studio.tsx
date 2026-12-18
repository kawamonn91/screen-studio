// 画面の編集画面（GUI）。開発者だけが使う（本番の画面には含めない）
import { Puck, type Data } from '@puckeditor/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Registry, ScreenData } from '../screen/types.js';
import { validateScreen } from '../screen/validate.js';
import { BackendError, createInitialScreen, detectBackend, type Backend, type DraftInfo, type ScreenInfo, type ScreenTemplate } from './backend.js';
import { DEFAULT_STUDIO_UI_BRAND, type PreviewProfile, type StudioUiBrand } from './brand.js';
import { toFileText } from './drafts.js';
import { NewScreenDialog } from './NewScreenDialog.js';
import { PrDialog } from './PrDialog.js';
import { toPuckConfig, toPuckData, toScreenData } from './puck-config.js';

const VIEWPORTS = [
  { width: 375, height: 812, label: 'スマホ', icon: 'Smartphone' as const },
  { width: 768, height: 1024, label: 'タブレット', icon: 'Tablet' as const },
  { width: 1280, height: 800, label: 'パソコン', icon: 'Monitor' as const },
];

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

const when = (iso: string) => new Date(iso).toLocaleString('ja-JP');
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Opened {
  name: string;
  initial: ScreenData;
  baseSha: string;
  isNew: boolean;
  draft: DraftInfo | null;
}

export interface StudioProps {
  registry: Registry;
  screens: Record<string, ScreenData>;
  brand?: Partial<StudioUiBrand>;
  backend?: Backend;
  wrapPreview: (profile: PreviewProfile, children: ReactNode) => ReactNode;
}

export function Studio({ registry, screens: repoScreens, brand: givenBrand, backend: given, wrapPreview }: StudioProps) {
  const brand = useMemo<StudioUiBrand>(() => ({ ...DEFAULT_STUDIO_UI_BRAND, ...givenBrand }), [givenBrand]);
  const [backend, setBackend] = useState<Backend | null>(given ?? null);
  const [screens, setScreens] = useState<ScreenInfo[]>([]);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [gen, setGen] = useState(0);
  const [current, setCurrent] = useState<ScreenData | undefined>();
  const [message, setMessage] = useState('');
  const [prTarget, setPrTarget] = useState<{ name: string; isNew: boolean } | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [profile, setProfile] = useState<PreviewProfile>('admin');
  // 一覧・最初の画面が読めなかったときの理由（「画面を開いています…」のまま止まらないよう、やり直すボタンを出す）
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const config = useMemo(() => toPuckConfig(registry), [registry]);
  const errors = useMemo(() => (current ? validateScreen(current, registry) : []), [current, registry]);

  useEffect(() => {
    if (!given) void detectBackend(repoScreens, brand).then(setBackend);
  }, [given, repoScreens, brand]);

  const openSeqRef = useRef(0);

  const open = useCallback(async (b: Backend, name: string, useDraft = true, knownNew = false) => {
    const seq = ++openSeqRef.current;
    try {
      if (knownNew) {
        const draft = await b.loadDraft(name);
        if (seq !== openSeqRef.current) return;
        if (!draft) throw new BackendError('下書きが見つかりませんでした', 404);
        setOpened({ name, initial: draft.data, baseSha: '', isNew: true, draft });
        setCurrent(draft.data);
        setMessage(`新しい画面の下書き（${when(draft.savedAt)}・${draft.savedBy}）を開きました`);
        setGen((g) => g + 1);
        setLoadError('');
        return;
      }
      let main: { data: ScreenData; sha: string; isNew?: boolean } | null = null;
      try {
        main = await b.load(name);
      } catch (e) {
        if (!(e instanceof BackendError && e.status === 404 && useDraft)) throw e;
      }
      if (seq !== openSeqRef.current) return;
      const draft = useDraft ? await b.loadDraft(name) : null;
      if (seq !== openSeqRef.current) return;
      if (!main) {
        if (!draft) throw new BackendError('その画面はありません', 404);
        setOpened({ name, initial: draft.data, baseSha: '', isNew: true, draft });
        setCurrent(draft.data);
        setMessage(`新しい画面の下書き（${when(draft.savedAt)}・${draft.savedBy}）を開きました`);
        setGen((g) => g + 1);
        setLoadError('');
        return;
      }
      const isNew = !!main.isNew || !!draft?.isNew;
      setOpened({ name, initial: draft?.data ?? main.data, baseSha: isNew ? '' : draft?.baseSha || main.sha, isNew, draft });
      setCurrent(draft?.data ?? main.data);
      setMessage(draft ? `下書き（${when(draft.savedAt)}・${draft.savedBy}）を開きました` : '');
      setGen((g) => g + 1);
      setLoadError('');
    } catch (e) {
      if (seq !== openSeqRef.current) return;
      setMessage(`開けませんでした: ${errText(e)}`);
      setLoadError(`画面を開けませんでした: ${errText(e)}`);
    }
  }, []);

  useEffect(() => {
    if (!backend) return;
    setLoadError('');
    void (async () => {
      try {
        const list = await backend.list();
        setScreens(list);
        if (list[0]) await open(backend, list[0].name, true, !!list[0].isNew);
      } catch (e) {
        setMessage(`画面の一覧を読めませんでした: ${errText(e)}`);
        setLoadError(`画面の一覧を読めませんでした: ${errText(e)}`);
      }
    })();
  }, [backend, open, reloadKey]);

  if (!backend) return <p className="studio-loading">読み込んでいます…</p>;

  const name = opened?.name ?? '';
  const onChange = (data: Data) => setCurrent(toScreenData(data, registry));
  const markDraft = (has: boolean) => setScreens((s) => s.map((x) => (x.name === name ? { ...x, hasDraft: has } : x)));

  const save = async (from?: Data): Promise<boolean> => {
    const d = from ? toScreenData(from, registry) : current;
    if (!d || !opened) return false;
    const errs = validateScreen(d, registry);
    if (errs.length) {
      setMessage(`誤りが ${errs.length} 件あるので、保存できません`);
      return false;
    }
    try {
      const saved = await backend.saveDraft(name, d, opened.isNew ? '' : opened.baseSha);
      setOpened({ ...opened, draft: saved });
      setScreens((s) => s.map((x) => (x.name === name ? { ...x, title: d.root.props.title || name, hasDraft: true } : x)));
      setMessage(backend.mode === 'server' ? `下書きをサーバーに保存しました（${when(saved.savedAt)}）` : 'このブラウザに下書きを保存しました');
      return true;
    } catch (e) {
      setMessage(`保存できませんでした: ${errText(e)}`);
      return false;
    }
  };

  const exportJson = () => {
    if (!current) return;
    if (errors.length) return setMessage(`誤りが ${errors.length} 件あるので、書き出せません`);
    download(name, toFileText(current));
    setMessage(`web/screens/${name}.json に置ける形で書き出しました`);
  };

  const discard = async () => {
    if (!opened) return;
    try {
      await backend.discardDraft(name);
      if (opened.isNew) {
        const list = await backend.list();
        setScreens(list);
        if (list[0]) {
          await open(backend, list[0].name, true, !!list[0].isNew);
        } else {
          setOpened(null);
          setCurrent(undefined);
        }
        setMessage(`新しい画面「${name}」の下書きを捨てました`);
        return;
      }
      markDraft(false);
      await open(backend, name, false);
      setMessage(backend.mode === 'server' ? '下書きを捨てて、main の版に戻しました' : '下書きを捨てて、リポジトリの版に戻しました');
    } catch (e) {
      setMessage(`捨てられませんでした: ${errText(e)}`);
    }
  };

  const createScreen = async (newName: string, title: string, template: ScreenTemplate = 'blank') => {
    const created = await backend.createScreen(newName, title);
    let draft = created.draft;
    if (template !== 'blank') {
      const templated = createInitialScreen(title, template, brand);
      draft = await backend.saveDraft(created.name, templated, '');
    }
    setScreens((prev) =>
      [...prev.filter((x) => x.name !== created.name), { name: created.name, title: created.title, hasDraft: true, isNew: true }].sort((a, b) => a.name.localeCompare(b.name)),
    );
    setOpened({ name: created.name, initial: draft.data, baseSha: '', isNew: true, draft });
    setCurrent(draft.data);
    setGen((g) => g + 1);
    setMessage(`新しい画面「${created.title}」（${created.name}）を作りました`);
    setNewOpen(false);
  };

  const startPr = async () => {
    if (opened && (await save())) setPrTarget({ name: opened.name, isNew: opened.isNew });
  };
  const createPr = async (req: { jiraKey: string; summary: string; draft: boolean; force: boolean }) => {
    if (!backend.createPr) throw new BackendError('PR は編集用のサーバーからだけ作れます', 400);
    const targetName = prTarget?.name ?? name;
    const targetNew = prTarget?.isNew ?? !!opened?.isNew;
    const pr = await backend.createPr(targetName, req);
    if (targetNew) {
      const list = await backend.list();
      setScreens(list);
      if (list[0]) await open(backend, list[0].name, true, !!list[0].isNew);
      else {
        setOpened(null);
        setCurrent(undefined);
      }
    } else {
      markDraft(false);
      await open(backend, targetName, false);
    }
    return pr;
  };

  const detail = brand.previewNoteDetail ?? '';

  return (
    <div className="studio">
      <div className="studio-bar" role="banner" aria-label="編集の操作">
        <strong>画面の編集</strong>
        <label>
          画面
          <select
            value={name}
            onChange={(e) => {
              const picked = screens.find((s) => s.name === e.target.value);
              void open(backend, e.target.value, true, !!picked?.isNew);
            }}
          >
            {screens.map((s) => (
              <option key={s.name} value={s.name}>
                {s.title}（{s.name}）{s.isNew ? '・新規' : ''}{s.hasDraft ? '・下書きあり' : ''}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => setNewOpen(true)}>
          新しい画面を作る
        </button>
        <label>
          見本
          <select value={profile} onChange={(e) => setProfile(e.target.value as PreviewProfile)}>
            <option value="admin">管理者</option>
            <option value="employee">一般社員</option>
            <option value="empty">データ0件</option>
          </select>
        </label>
        <button type="button" onClick={() => void save()} disabled={!opened}>
          下書きを保存
        </button>
        {backend.createPr ? (
          <button type="button" onClick={() => void startPr()} disabled={!opened || errors.length > 0}>
            PR にする
          </button>
        ) : (
          <button type="button" onClick={exportJson} disabled={!opened}>
            JSON を書き出す
          </button>
        )}
        <button type="button" onClick={() => void discard()} disabled={!opened?.draft}>
          下書きを捨てる
        </button>
        <span className={errors.length ? 'studio-status studio-bad' : 'studio-status'} role="status">
          {errors.length ? `誤り ${errors.length} 件` : '誤りなし'}
          {message ? `・${message}` : ''}
        </span>
        <span className="studio-note">
          {backend.mode === 'server'
            ? `${backend.who} で入っています。下書きは開発者で共有。プレビューは作り物のデータ${detail}です`
            : `プレビューは作り物のデータ${detail}です。保存はこのブラウザの下書きだけ（PR にするのは編集用のサーバーから）`}
        </span>
      </div>
      {errors.length ? (
        <ul className="studio-errors" aria-label="誤り">
          {errors.slice(0, 10).map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      ) : null}
      {newOpen ? (
        <NewScreenDialog
          existingNames={screens.map((s) => s.name)}
          pagePathPrefix={brand.pagePathPrefix}
          onCreate={createScreen}
          onClose={() => setNewOpen(false)}
        />
      ) : null}
      {prTarget ? (
        <PrDialog
          screen={prTarget.name}
          isNew={prTarget.isNew}
          jiraPrefix={brand.jiraPrefix}
          pagePathPrefix={brand.pagePathPrefix}
          onCreate={createPr}
          onClose={() => setPrTarget(null)}
        />
      ) : null}
      <div className="studio-editor">
        {opened ? (
          wrapPreview(
            profile,
            <Puck
              key={`${name}-${gen}`}
              config={config}
              data={toPuckData(opened.initial)}
              onChange={onChange}
              onPublish={(d) => void save(d)}
              viewports={VIEWPORTS}
              headerTitle={name}
            />,
          )
        ) : (
          loadError ? (
            <div className="studio-loading" role="alert">
              <p>{loadError}</p>
              <button type="button" onClick={() => setReloadKey((k) => k + 1)}>
                再読み込み
              </button>
            </div>
          ) : (
            <p className="studio-loading">画面を開いています…</p>
          )
        )}
      </div>
    </div>
  );
}
