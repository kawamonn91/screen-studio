// 編集画面の保存先
// - server: 編集用のサーバー。main の画面を読み、下書きをサーバーに置き（開発者で共有）、PR を作れる
// - local: 手元の開発サーバー。リポジトリの画面データと、このブラウザの下書き（localStorage）だけ。PR は作れない
import { SCHEMA_VERSION, type ScreenData } from '../screen/types.js';
import { DEFAULT_STUDIO_UI_BRAND, type StudioUiBrand } from './brand.js';
import { createDraftStorage } from './drafts.js';

// 新しい画面の名前の決まり（server/drafts.ts と同じ）
export const NEW_NAME_RE = /^[a-z](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const isValidNewName = (name: string): boolean => NEW_NAME_RE.test(name) && !name.includes('--');

export type ScreenTemplate = 'blank' | 'notice' | 'two-col' | 'three-grid';

export const SCREEN_TEMPLATES: { value: ScreenTemplate; label: string }[] = [
  { value: 'blank', label: '空の画面（見出しだけ）' },
  { value: 'notice', label: 'お知らせ・案内（見出し＋注意枠＋文章＋ボタン）' },
  { value: 'two-col', label: '2列の案内（見出し＋2列カード）' },
  { value: 'three-grid', label: '3列カード（見出し＋3列グリッド）' },
];

export function createInitialScreen(
  title: string,
  template: ScreenTemplate = 'blank',
  brand: Pick<StudioUiBrand, 'headingLevel' | 'homePath' | 'homeLabel'> = DEFAULT_STUDIO_UI_BRAND,
): ScreenData {
  const head = { type: 'Heading', props: { id: 'title', text: title, level: brand.headingLevel, visibleWhen: 'always' } };
  if (template === 'notice') {
    return {
      root: { props: { title, schemaVersion: SCHEMA_VERSION } },
      content: [
        head,
        { type: 'Notice', props: { id: 'notice-1', title: 'お知らせ', text: 'ここに案内文を書きます。', tone: 'info', visibleWhen: 'always' } },
        { type: 'Text', props: { id: 'text-1', text: '詳しい説明をここに書きます。', tone: 'neutral', visibleWhen: 'always' } },
        {
          type: 'LinkButton',
          props: { id: 'btn-1', label: brand.homeLabel, to: brand.homePath, style: 'primary', size: 'md', align: 'left', visibleWhen: 'always' },
        },
      ],
    };
  }
  if (template === 'two-col') {
    return {
      root: { props: { title, schemaVersion: SCHEMA_VERSION } },
      content: [
        head,
        {
          type: 'Columns',
          props: {
            id: 'cols-1',
            layout: '1-1',
            left: [{ type: 'Card', props: { id: 'card-l', title: '左の枠', tone: 'info', body: [{ type: 'Text', props: { id: 'text-l', text: '左側の内容', tone: 'neutral', visibleWhen: 'always' } }], visibleWhen: 'always' } }],
            right: [{ type: 'Card', props: { id: 'card-r', title: '右の枠', tone: 'ok', body: [{ type: 'Text', props: { id: 'text-r', text: '右側の内容', tone: 'neutral', visibleWhen: 'always' } }], visibleWhen: 'always' } }],
            visibleWhen: 'always',
          },
        },
      ],
    };
  }
  if (template === 'three-grid') {
    return {
      root: { props: { title, schemaVersion: SCHEMA_VERSION } },
      content: [
        head,
        {
          type: 'Grid',
          props: {
            id: 'grid-1',
            cols: '3',
            mobileCols: '1',
            gap: 'md',
            c1: [{ type: 'Card', props: { id: 'card-1', title: '項目 1', tone: 'info', body: [{ type: 'Text', props: { id: 't-1', text: '説明 1', tone: 'neutral', visibleWhen: 'always' } }], visibleWhen: 'always' } }],
            c2: [{ type: 'Card', props: { id: 'card-2', title: '項目 2', tone: 'ok', body: [{ type: 'Text', props: { id: 't-2', text: '説明 2', tone: 'neutral', visibleWhen: 'always' } }], visibleWhen: 'always' } }],
            c3: [{ type: 'Card', props: { id: 'card-3', title: '項目 3', tone: 'warning', body: [{ type: 'Text', props: { id: 't-3', text: '説明 3', tone: 'neutral', visibleWhen: 'always' } }], visibleWhen: 'always' } }],
            c4: [],
            visibleWhen: 'always',
          },
        },
      ],
    };
  }
  return {
    root: { props: { title, schemaVersion: SCHEMA_VERSION } },
    content: [head],
  };
}

export interface ScreenInfo {
  name: string;
  title: string;
  hasDraft: boolean;
  isNew?: boolean;
}
export interface Loaded {
  data: ScreenData;
  // main の版（server のときだけ。下書きを PR にするとき、main が変わっていないかを見る。新しい画面は空文字）
  sha: string;
  isNew?: boolean;
}
export interface DraftInfo {
  data: ScreenData;
  baseSha: string;
  isNew?: boolean;
  savedAt: string;
  savedBy: string;
}
export interface CreatedScreen {
  name: string;
  title: string;
  sha: string;
  isNew: true;
  draft: DraftInfo;
}
export interface PrRequest {
  jiraKey: string;
  summary: string;
  draft: boolean;
  force: boolean;
}

export class BackendError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code = '',
    readonly errors: string[] = [],
  ) {
    super(message);
  }
}

export interface Backend {
  mode: 'server' | 'local';
  who: string;
  list(): Promise<ScreenInfo[]>;
  load(name: string): Promise<Loaded>;
  loadDraft(name: string): Promise<DraftInfo | null>;
  saveDraft(name: string, data: ScreenData, baseSha: string): Promise<DraftInfo>;
  discardDraft(name: string): Promise<void>;
  createScreen(name: string, title: string): Promise<CreatedScreen>;
  createPr?(name: string, req: PrRequest): Promise<{ number: number; url: string }>;
}

export function localBackend(
  screens: Record<string, ScreenData>,
  brand: Pick<StudioUiBrand, 'storagePrefix' | 'headingLevel' | 'homePath' | 'homeLabel'> = DEFAULT_STUDIO_UI_BRAND,
): Backend {
  const store = createDraftStorage(brand.storagePrefix);
  return {
    mode: 'local',
    who: 'このブラウザ',
    list: async () => {
      const items: ScreenInfo[] = Object.keys(screens)
        .sort()
        .map((name) => ({ name, title: screens[name]!.root.props.title || name, hasDraft: !!store.loadDraft(name) }));
      const known = new Set(Object.keys(screens));
      for (const name of store.listDraftNames()) {
        if (known.has(name)) continue;
        const d = store.loadDraft(name);
        if (!d) continue;
        items.push({ name, title: d.data.root?.props?.title || name, hasDraft: true, isNew: true });
      }
      return items.sort((a, b) => a.name.localeCompare(b.name));
    },
    load: async (name) => {
      const data = Object.hasOwn(screens, name) ? screens[name] : undefined;
      if (data) return { data, sha: '' };
      const d = store.loadDraft(name);
      if (d) return { data: d.data, sha: '', isNew: true };
      throw new BackendError('その画面はありません', 404);
    },
    loadDraft: async (name) => {
      const d = store.loadDraft(name);
      return d ? { data: d.data, baseSha: '', ...(Object.hasOwn(screens, name) ? {} : { isNew: true }), savedAt: d.savedAt, savedBy: 'このブラウザ' } : null;
    },
    saveDraft: async (name, data) => {
      const d = store.saveDraft(name, data);
      return { data, baseSha: '', ...(Object.hasOwn(screens, name) ? {} : { isNew: true }), savedAt: d.savedAt, savedBy: 'このブラウザ' };
    },
    discardDraft: async (name) => store.discardDraft(name),
    createScreen: async (rawName, rawTitle) => {
      const name = rawName.trim();
      const title = rawTitle.trim();
      if (!isValidNewName(name)) {
        throw new BackendError('画面の名前は英小文字で始め、英小文字・数字・ハイフン（-）だけで 40 文字まで（末尾の - や -- は不可）にしてください', 400);
      }
      if (!title || title.length > 100) throw new BackendError('見出しは 1〜100 文字で書いてください', 400);
      if (Object.hasOwn(screens, name)) throw new BackendError('同じ名前の画面がすでにあります', 409, 'already-exists');
      if (store.loadDraft(name)) throw new BackendError('同じ名前の下書きがすでにあります', 409, 'draft-exists');
      const data = createInitialScreen(title, 'blank', brand);
      const d = store.saveDraft(name, data);
      return { name, title, sha: '', isNew: true, draft: { data, baseSha: '', isNew: true, savedAt: d.savedAt, savedBy: 'このブラウザ' } };
    },
  };
}

// 読むだけの要求（GET）は、途中の一時的な失敗（502・503・504、通信の失敗）なら少し待ってやり直す。
// 書き込み（PUT・POST・DELETE）は二重にならないようにやり直さない
export const GET_RETRY_DELAYS_MS = [800, 2000];
const RETRY_STATUS = new Set([502, 503, 504]);

async function callServer<T>(fetcher: typeof fetch, method: string, path: string, body?: unknown, retryDelays: readonly number[] = GET_RETRY_DELAYS_MS): Promise<T> {
  const send = () =>
    fetcher(path, {
      method,
      credentials: 'same-origin',
      headers: { 'X-Studio': '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const delays = method === 'GET' ? retryDelays : [];
  let r: Response | undefined;
  for (let i = 0; ; i++) {
    try {
      r = await send();
      if (!RETRY_STATUS.has(r.status) || i >= delays.length) break;
    } catch (e) {
      if (i >= delays.length) throw new BackendError(`サーバーにつながりませんでした（${e instanceof Error ? e.message : String(e)}）`, 0);
    }
    await new Promise((res) => setTimeout(res, delays[i]));
  }
  const res = r!;
  const j = (await res.json().catch(() => ({}))) as { error?: string; code?: string; errors?: string[] };
  if (!res.ok) throw new BackendError(j.error || `サーバーが断りました（${res.status}）`, res.status, j.code ?? '', j.errors ?? []);
  return j as T;
}

export function serverBackend(who: string, fetcher: typeof fetch = fetch, retryDelays: readonly number[] = GET_RETRY_DELAYS_MS): Backend {
  const enc = encodeURIComponent;
  const call = <T>(f: typeof fetch, method: string, path: string, body?: unknown) => callServer<T>(f, method, path, body, retryDelays);
  return {
    mode: 'server',
    who,
    list: async () => (await call<{ screens: ScreenInfo[] }>(fetcher, 'GET', '/api/screens')).screens,
    load: async (name) => call<Loaded>(fetcher, 'GET', `/api/screens/${enc(name)}`),
    loadDraft: async (name) => {
      try {
        return await call<DraftInfo>(fetcher, 'GET', `/api/drafts/${enc(name)}`);
      } catch (e) {
        if (e instanceof BackendError && e.status === 404) return null;
        throw e;
      }
    },
    saveDraft: async (name, data, baseSha) => call<DraftInfo>(fetcher, 'PUT', `/api/drafts/${enc(name)}`, { data, baseSha }),
    discardDraft: async (name) => void (await call(fetcher, 'DELETE', `/api/drafts/${enc(name)}`)),
    createScreen: async (name, title) => call<CreatedScreen>(fetcher, 'POST', '/api/screens', { name, title }),
    createPr: async (name, req) => call<{ number: number; url: string }>(fetcher, 'POST', `/api/drafts/${enc(name)}/pr`, req),
  };
}

// 編集用のサーバーから配られていれば server、そうでなければ local
export async function detectBackend(
  screens: Record<string, ScreenData>,
  brand: Pick<StudioUiBrand, 'storagePrefix' | 'headingLevel' | 'homePath' | 'homeLabel'> = DEFAULT_STUDIO_UI_BRAND,
  fetcher: typeof fetch = fetch,
): Promise<Backend> {
  try {
    const r = await fetcher('/api/me', { credentials: 'same-origin' });
    if (r.ok) {
      const j = (await r.json()) as { email?: string };
      if (typeof j.email === 'string') return serverBackend(j.email, fetcher);
    }
  } catch {
    /* サーバーが無い（手元の開発サーバー） */
  }
  return localBackend(screens, brand);
}
