// 要求の受け口。すべての要求で Cloudflare Access を確かめ、書き込みの要求では同じ所からの要求かも確かめる
// - GET  /api/me                 … 入っている人（メール）
// - GET  /api/screens            … main の画面と新しい画面の下書きの一覧
// - POST /api/screens            … 新しい画面の下書きを作る（名前の決まりと重なりを確かめる）
// - GET  /api/screens/:名前      … main の画面のデータと sha
// - GET/PUT/DELETE /api/drafts/:名前 … 下書き（保存の前に本番と同じ確かめを通す）
// - POST /api/drafts/:名前/pr    … 下書きを studio/ のブランチにコミットし、PR を作る（新しい画面は新規ファイル）
// - ほかは編集画面のファイル（dist-studio）
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { DEFAULT_STUDIO_SERVER_BRAND, type StudioServerBrand } from './brand.js';
import type { DraftStore } from './drafts.js';
import { isValidNewName, NAME_RE } from './drafts.js';
import { GitHubError, type GitHub, type ScreenEntry } from './github.js';
import { branchName, jiraKeyRegex, prBody, prTitle } from './pr.js';

export interface Deps {
  publicUrl: string;
  staticDir: string;
  verify: (token: string | undefined) => Promise<string | null>;
  // listScreens は名前だけ（string）でもよい。sha があると見出しを覚えておける
  github: Pick<GitHub, 'getScreen' | 'mainSha' | 'createBranch' | 'putScreen' | 'createPr' | 'deleteBranch'> & {
    listScreens: () => Promise<(string | ScreenEntry)[]>;
  };
  drafts: DraftStore;
  validate: (data: unknown) => string[];
  brand?: Partial<StudioServerBrand>;
  now?: () => Date;
}

// 一覧で同時に GitHub へ読みに行く数と、覚えておく見出しの数（画面は多くても数十）
const LIST_CONCURRENCY = 6;
const TITLE_CACHE_MAX = 1000;

function titleOf(text: string | undefined, fallback: string): string {
  try {
    return (JSON.parse(text ?? '{}') as { root?: { props?: { title?: string } } }).root?.props?.title || fallback;
  } catch {
    return fallback; // 壊れたファイルは名前で出す
  }
}

// 順番を保ったまま、同時に limit 個までで fn を動かす
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code = '',
  ) {
    super(message);
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const toFileText = (data: unknown): string => `${JSON.stringify(data, null, 2)}\n`;

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > 1_000_000) throw new HttpError(413, '大きすぎます（1MB まで）');
    chunks.push(c as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}');
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'JSON の形が違います');
  }
}

function screenName(s: string | undefined): string {
  if (!s || !NAME_RE.test(s)) throw new HttpError(400, '画面の名前の形が違います');
  return s;
}

const NEW_NAME_ERR = '画面の名前は英小文字で始め、英小文字・数字・ハイフン（-）だけで 40 文字まで（末尾の - や -- は不可）にしてください';

function initialScreen(title: string, headingLevel: '1' | '2') {
  return {
    root: { props: { title, schemaVersion: 1 } },
    content: [{ type: 'Heading', props: { id: 'title', text: title, level: headingLevel, visibleWhen: 'always' } }],
  };
}

function serveStatic(staticDir: string, urlPath: string, method: string, res: ServerResponse) {
  let p: string;
  try {
    p = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('URL の形が正しくありません');
    return;
  }
  if (p.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('URL の形が正しくありません');
    return;
  }
  if (p === '/' || p === '') p = '/studio.html';
  const root = normalize(staticDir).replace(/[\\/]+$/, '');
  const file = normalize(join(root, p));
  if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ありません');
    return;
  }
  const immutable = file.includes(`${sep}assets${sep}`);
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on('error', (err) => {
    console.error(err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end();
  });
  stream.pipe(res);
}

export function createHandler(d: Deps) {
  const now = d.now ?? (() => new Date());
  const brand: StudioServerBrand = { ...DEFAULT_STUDIO_SERVER_BRAND, ...d.brand };
  const keyRe = jiraKeyRegex(brand.jiraPrefix);
  // 画面の版（sha）→ 見出し
  const titleCache = new Map<string, string>();

  const route = async (req: IncomingMessage, res: ServerResponse, email: string, path: string) => {
    const m = req.method ?? 'GET';
    if (m === 'GET' && path === '/api/me') return send(res, 200, { email });

    if (m === 'GET' && path === '/api/screens') {
      const entries = (await d.github.listScreens()).map((e) => (typeof e === 'string' ? { name: e } : e));
      const mainSet = new Set(entries.map((e) => e.name));
      // 見出しは画面ごとに GitHub から読むので、同じ版（sha）の見出しは覚えておき、読むのは変わった画面だけにする。
      // 読むときも順番に1つずつではなく、数個ずつまとめて読む（画面が多いと一覧が遅くなり、途中で落ちやすくなるため）
      const titles = await mapLimit(entries, LIST_CONCURRENCY, async ({ name, sha }) => {
        const cached = sha ? titleCache.get(sha) : undefined;
        if (cached !== undefined) return cached;
        const f = await d.github.getScreen(name);
        const title = titleOf(f?.text, name);
        const key = sha || f?.sha;
        if (key) {
          if (titleCache.size >= TITLE_CACHE_MAX) titleCache.clear();
          titleCache.set(key, title);
        }
        return title;
      });
      const screens: { name: string; title: string; hasDraft: boolean; isNew?: boolean }[] = entries.map(({ name }, i) => ({
        name,
        title: titles[i] ?? name,
        hasDraft: !!d.drafts.get(name),
      }));
      for (const name of d.drafts.list()) {
        if (mainSet.has(name)) continue;
        const dr = d.drafts.get(name);
        if (!dr) continue;
        const title = (dr.data as { root?: { props?: { title?: string } } })?.root?.props?.title || name;
        screens.push({ name, title, hasDraft: true, isNew: true });
      }
      screens.sort((a, b) => a.name.localeCompare(b.name));
      return send(res, 200, { screens });
    }

    if (m === 'POST' && path === '/api/screens') {
      const body = await readJson(req);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!isValidNewName(name)) throw new HttpError(400, NEW_NAME_ERR);
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (!title || title.length > 100) throw new HttpError(400, '見出しは 1〜100 文字で書いてください');
      if (await d.github.getScreen(name)) throw new HttpError(409, '同じ名前の画面がすでに main にあります', 'already-exists');
      if (d.drafts.get(name)) throw new HttpError(409, '同じ名前の下書きがすでにあります', 'draft-exists');
      const data = initialScreen(title, brand.headingLevel);
      const errors = d.validate(data);
      if (errors.length) return send(res, 422, { error: '画面のデータに誤りがあります', errors });
      const dr = { data, baseSha: '', isNew: true, savedAt: now().toISOString(), savedBy: email };
      d.drafts.put(name, dr);
      d.drafts.log(email, 'create', name);
      return send(res, 201, { name, title, sha: '', isNew: true, draft: dr });
    }

    let mm = /^\/api\/screens\/([^/]+)$/.exec(path);
    if (m === 'GET' && mm) {
      const name = screenName(mm[1]);
      const f = await d.github.getScreen(name);
      if (!f) throw new HttpError(404, 'main にその画面はありません');
      return send(res, 200, { name, sha: f.sha, data: JSON.parse(f.text) });
    }

    mm = /^\/api\/drafts\/([^/]+)$/.exec(path);
    if (mm) {
      const name = screenName(mm[1]);
      if (m === 'GET') {
        const dr = d.drafts.get(name);
        return dr ? send(res, 200, dr) : send(res, 404, { error: '下書きはありません' });
      }
      if (m === 'PUT') {
        const body = await readJson(req);
        const errors = d.validate(body.data);
        if (errors.length) return send(res, 422, { error: '画面のデータに誤りがあります', errors });
        const isNew = body.baseSha === '';
        if (isNew) {
          if (!isValidNewName(name)) throw new HttpError(400, NEW_NAME_ERR);
          if (await d.github.getScreen(name)) throw new HttpError(409, '同じ名前の画面がすでに main にあります', 'already-exists');
        } else if (typeof body.baseSha !== 'string' || !/^[0-9a-f]{40}$/.test(body.baseSha)) {
          throw new HttpError(400, 'baseSha（直し始めたときの main の版）がありません');
        }
        const dr = { data: body.data, baseSha: isNew ? '' : (body.baseSha as string), ...(isNew ? { isNew: true } : {}), savedAt: now().toISOString(), savedBy: email };
        d.drafts.put(name, dr);
        d.drafts.log(email, 'save', name);
        return send(res, 200, dr);
      }
      if (m === 'DELETE') {
        d.drafts.remove(name);
        d.drafts.log(email, 'discard', name);
        return send(res, 200, { ok: true });
      }
    }

    mm = /^\/api\/drafts\/([^/]+)\/pr$/.exec(path);
    if (m === 'POST' && mm) {
      const name = screenName(mm[1]);
      const body = await readJson(req);
      const jiraKey = typeof body.jiraKey === 'string' ? body.jiraKey.trim() : '';
      if (jiraKey && !keyRe.test(jiraKey)) throw new HttpError(400, `チケットのキーは ${brand.jiraPrefix}-番号 の形で書いてください`);
      const summary = typeof body.summary === 'string' ? body.summary : '';
      const dr = d.drafts.get(name);
      if (!dr) throw new HttpError(404, '下書きがありません。先に保存してください');
      const errors = d.validate(dr.data);
      if (errors.length) return send(res, 422, { error: '画面のデータに誤りがあります', errors });
      const main = await d.github.getScreen(name);
      const isNew = dr.baseSha === '';
      if (isNew) {
        if (!isValidNewName(name)) throw new HttpError(400, NEW_NAME_ERR);
        if (main) throw new HttpError(409, '同じ名前の画面がすでに main にあります', 'already-exists');
      } else {
        if (!main) throw new HttpError(404, 'main にその画面はありません');
        if (main.sha !== dr.baseSha && body.force !== true) {
          throw new HttpError(409, 'この下書きを作り始めたあとに、main の画面が変わりました。上書きしてよければ、もう一度「PR にする」で上書きを選んでください', 'main-changed');
        }
      }
      const text = toFileText(dr.data);
      if (main && text === main.text) throw new HttpError(400, 'main の画面と同じなので、PR にするものがありません', 'no-change');
      const title = (dr.data as { root?: { props?: { title?: string } } }).root?.props?.title ?? name;
      const input = { name, title, jiraKey, summary, isNew };
      const branch = branchName(name, now());
      await d.github.createBranch(branch, await d.github.mainSha());
      let pr: { number: number; url: string };
      try {
        await d.github.putScreen(branch, name, text, main ? main.sha : null, `${prTitle(input)}\n\n編集画面（${brand.studioName}）から作った。`);
        pr = await d.github.createPr({ branch, title: prTitle(input), body: prBody(input, brand), draft: body.draft !== false });
      } catch (e) {
        await d.github.deleteBranch(branch).catch(() => undefined);
        throw e;
      }
      // PR 作成後のローカル後処理の失敗で作成済みブランチ（PR）を消さない
      try {
        d.drafts.remove(name);
        d.drafts.log(email, 'pr', `${name} #${pr.number}`);
      } catch (e) {
        console.error(e);
      }
      return send(res, 200, pr);
    }

    throw new HttpError(404, 'ありません');
  };

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://studio');
      } catch {
        throw new HttpError(400, 'URL の形が正しくありません');
      }
      if (url.pathname === '/healthz') return send(res, 200, { ok: true });
      const h = req.headers['cf-access-jwt-assertion'];
      const email = await d.verify(Array.isArray(h) ? h[0] : h);
      if (!email) throw new HttpError(403, '開発者だけが使えます（Cloudflare Access）');
      const method = req.method ?? 'GET';
      if (method !== 'GET' && method !== 'HEAD') {
        if (req.headers['x-studio'] !== '1') throw new HttpError(403, '編集画面からの要求ではありません');
        const origin = req.headers.origin;
        if (origin && origin !== d.publicUrl) throw new HttpError(403, '別のサイトからの要求です');
      }
      if (url.pathname.startsWith('/api/')) return await route(req, res, email, url.pathname);
      if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, '使えない操作です');
      return serveStatic(d.staticDir, url.pathname, method, res);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...(e.code ? { code: e.code } : {}) });
      if (e instanceof GitHubError) {
        // 502 などの原因を後から追えるように、GitHub に断られたことはログに残す（400・409 は入力の誤りなので残さない）
        if (e.status >= 500) console.error(`[github] ${req.method ?? 'GET'} ${(req.url ?? '').split('?')[0]} → ${e.status}: ${e.message}`);
        return send(res, e.status, { error: e.message });
      }
      console.error(e);
      return send(res, 500, { error: 'サーバーで誤りが起きました' });
    }
  };
}
