// @vitest-environment node
// 画面の一覧（見出しの覚え・同時に読む数）、GitHub の一時的な失敗のやり直し、GitHub に断られたときのログ
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandler, mapLimit, toFileText } from './app.js';
import { DraftStore } from './drafts.js';
import { GitHub, GitHubError } from './github.js';

const dirs: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const screen = (title: string) => toFileText({ root: { props: { title, schemaVersion: 1 } }, content: [] });

async function start(github: Parameters<typeof createHandler>[0]['github']) {
  const dir = mkdtempSync(join(tmpdir(), 'screen-studio-list-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'public'), { recursive: true });
  const handler = createHandler({
    publicUrl: 'https://studio.example.com',
    staticDir: join(dir, 'public'),
    verify: async () => 'dev@example.com',
    github,
    drafts: new DraftStore(join(dir, 'data')),
    validate: () => [],
  });
  const srv = createServer((req, res) => void handler(req, res));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const addr = srv.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  return (path: string) => fetch(`${base}${path}`, { headers: { 'cf-access-jwt-assertion': 'x' } });
}

const unused = {
  mainSha: async () => '',
  createBranch: async () => undefined,
  putScreen: async () => undefined,
  createPr: async () => ({ number: 0, url: '' }),
  deleteBranch: async () => undefined,
};

describe('画面の一覧', () => {
  it('mapLimit は順番を保ち、同時に動かす数を limit までにする', async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3, 0, 6], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, n * 3));
      running--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30, 0, 60]);
    expect(peak).toBe(3);
  });

  it('同じ版（sha）の見出しは覚えておき、2回目からは変わった画面だけ GitHub から読む', async () => {
    const files = new Map(
      Array.from({ length: 20 }, (_, i) => [`s${String(i).padStart(2, '0')}`, { sha: `sha-${i}`, text: screen(`画面${i}`) }]),
    );
    const reads: string[] = [];
    let running = 0;
    let peak = 0;
    const get = await start({
      ...unused,
      listScreens: async () => [...files].map(([name, f]) => ({ name, sha: f.sha })),
      getScreen: async (name) => {
        reads.push(name);
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        const f = files.get(name);
        return f ? { name, ...f } : null;
      },
    });

    const r1 = await get('/api/screens');
    expect(r1.status).toBe(200);
    const b1 = (await r1.json()) as { screens: { name: string; title: string }[] };
    expect(b1.screens).toHaveLength(20);
    expect(b1.screens[3]).toMatchObject({ name: 's03', title: '画面3' });
    expect(reads).toHaveLength(20);
    expect(peak).toBeGreaterThan(1); // 1つずつ順番ではない
    expect(peak).toBeLessThanOrEqual(6);

    files.set('s05', { sha: 'sha-5-new', text: screen('直した画面') });
    reads.length = 0;
    const b2 = (await (await get('/api/screens')).json()) as { screens: { name: string; title: string }[] };
    expect(reads).toEqual(['s05']);
    expect(b2.screens.find((s) => s.name === 's05')?.title).toBe('直した画面');
  });

  it('名前だけ（string）を返す listScreens でも動く', async () => {
    const get = await start({ ...unused, listScreens: async () => ['home'], getScreen: async (name) => ({ name, sha: 'x', text: screen('ホーム') }) });
    const b = (await (await get('/api/screens')).json()) as { screens: { name: string; title: string }[] };
    expect(b.screens).toEqual([{ name: 'home', title: 'ホーム', hasDraft: false }]);
  });

  it('GitHub に断られた（5xx）ときはログに残して 502 を返す', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const get = await start({
      ...unused,
      listScreens: async () => {
        throw new GitHubError('GitHub が断りました（GET /contents/web/screens: 503 ）', 502);
      },
      getScreen: async () => null,
    });
    const r = await get('/api/screens');
    expect(r.status).toBe(502);
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[github] GET /api/screens → 502'));
  });
});

describe('GitHub の一時的な失敗', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const opts = { appId: '1', installationId: '2', privateKey: pem, owner: 'o', repo: 'r' };
  const tokenRes = () => new Response(JSON.stringify({ token: 't', expires_at: new Date(Date.now() + 3600_000).toISOString() }), { status: 201 });

  it('GET は 5xx・通信の失敗を1回だけやり直す', async () => {
    const seen: string[] = [];
    let n = 0;
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/access_tokens')) return tokenRes();
      seen.push(`${init?.method} ${u}`);
      n++;
      if (n === 1) throw new TypeError('fetch failed');
      if (n === 2) return new Response('busy', { status: 502 });
      return new Response(JSON.stringify([{ name: 'home.json', type: 'file', sha: 'abc' }]), { status: 200 });
    }) as typeof fetch;
    // 通信の失敗でやり直し → 502 でもう一度やり直し → 成功（通信の失敗と 5xx はそれぞれ1回まで）
    const gh = new GitHub(opts, fetcher, () => Date.now(), 0);
    expect(await gh.listScreens()).toEqual([{ name: 'home', sha: 'abc' }]);
    expect(seen).toHaveLength(3);
  });

  it('GET でも2回続けて 5xx なら GitHubError（502）にする', async () => {
    const fetcher = (async (url: string | URL | Request) =>
      String(url).includes('/access_tokens') ? tokenRes() : new Response('down', { status: 503 })) as typeof fetch;
    const gh = new GitHub(opts, fetcher, () => Date.now(), 0);
    await expect(gh.listScreens()).rejects.toMatchObject({ status: 502 });
  });

  it('書き込み（POST）はやり直さない', async () => {
    let posts = 0;
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes('/access_tokens')) return tokenRes();
      if (init?.method === 'POST') posts++;
      return new Response('down', { status: 502 });
    }) as typeof fetch;
    const gh = new GitHub(opts, fetcher, () => Date.now(), 0);
    await expect(gh.createPr({ branch: 'studio/x-1', title: 't', body: 'b', draft: true })).rejects.toBeInstanceOf(GitHubError);
    expect(posts).toBe(1);
  });
});
