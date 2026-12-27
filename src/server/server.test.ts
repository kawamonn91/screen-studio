import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistry } from '../screen/components.js';
import type { Catalog } from '../screen/types.js';
import { validateScreen } from '../screen/validate.js';
import { createHandler, toFileText } from './app.js';
import { AccessVerifier } from './access.js';
import { loadConfig } from './config.js';
import { DraftStore } from './drafts.js';
import { branchName, jiraKeyRegex, prBody, prTitle } from './pr.js';

const testCatalog: Catalog = {
  datasets: {},
  metrics: {},
  actions: {},
  conditions: { always: { label: '常に表示', test: () => true } },
};
const testRegistry = createRegistry(testCatalog);
const VALID = {
  root: { props: { title: 'テスト画面', schemaVersion: 1 } },
  content: [{ type: 'Heading', props: { id: 'h1', text: 'テスト画面', level: '1', visibleWhen: 'always' } }],
};
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

const dirs: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeAccessJwt(payload: Record<string, unknown>, privateKeyPem: string, kid: string): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const head = b64({ alg: 'RS256', typ: 'JWT', kid });
  const body = b64(payload);
  const sig = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKeyPem).toString('base64url');
  return `${head}.${body}.${sig}`;
}

async function startTestServer(brand = { studioName: 'test-studio', jiraPrefix: 'APP', jiraBrowseBase: 'https://example.atlassian.net/browse/', pagePathPrefix: '/p/', headingLevel: '1' as const }) {
  const dir = mkdtempSync(join(tmpdir(), 'screen-studio-'));
  dirs.push(dir);
  const staticDir = join(dir, 'public');
  mkdirSync(staticDir, { recursive: true });
  writeFileSync(join(staticDir, 'studio.html'), '<h1>studio</h1>');

  const files = new Map<string, { name: string; sha: string; text: string }>([['home', { name: 'home', sha: SHA_A, text: toFileText(VALID) }]]);
  const prs: Array<{ branch: string; title: string; body: string; draft: boolean }> = [];
  const commits: Array<{ branch: string; name: string; text: string; sha: string | null; message: string }> = [];

  const handler = createHandler({
    publicUrl: 'https://studio.example.com',
    staticDir,
    brand,
    verify: async (t) => (t === 'ok-token' ? 'dev@example.com' : null),
    github: {
      listScreens: async () => [...files.keys()],
      getScreen: async (name) => files.get(name) ?? null,
      mainSha: async () => SHA_A,
      createBranch: async () => undefined,
      putScreen: async (branch, name, text, sha, message) => {
        commits.push({ branch, name, text, sha, message });
      },
      createPr: async (input) => {
        prs.push(input);
        return { number: prs.length, url: `https://github.com/example/app/pull/${prs.length}` };
      },
      deleteBranch: async () => undefined,
    },
    drafts: new DraftStore(join(dir, 'data')),
    validate: (d) => validateScreen(d, testRegistry),
    now: () => new Date('2026-12-04T05:00:00Z'),
  });

  const srv = createServer((req, res) => void handler(req, res));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const addr = srv.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  return { base, files, prs, commits };
}

describe('studio-server', () => {
  it('PR タイトル・本文・ブランチ名・キー検証がブランド設定に従う', () => {
    expect(jiraKeyRegex('APP').test('APP-12')).toBe(true);
    expect(jiraKeyRegex('APP').test('OTHER-12')).toBe(false);
    expect(branchName('notice', new Date('2026-12-04T05:06:07Z'))).toBe('studio/notice-20261204050607');
    expect(prTitle({ name: 'notice', title: 'お知らせ', jiraKey: 'APP-7', summary: '', isNew: true })).toBe('APP-7 画面「お知らせ」を編集画面で足す');
    const body = prBody(
      { name: 'notice', title: 'お知らせ', jiraKey: 'APP-7', summary: 'APP-99 無関係キーを除外', isNew: true },
      { jiraBrowseBase: 'https://example.atlassian.net/browse/', pagePathPrefix: '#/p/', studioName: 'my-studio' },
    );
    expect(body).toContain('https://example.atlassian.net/browse/APP-7');
    expect(body).not.toContain('APP-99');
    expect(body).toContain('#/p/notice');
    expect(body).toContain('my-studio');
  });

  it('Access JWT を検証し、許可メールのみ通す', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
    const token = makeAccessJwt(
      { iss: 'https://team.cloudflareaccess.com', aud: ['aud-1'], email: 'dev@example.com', exp: Math.floor(Date.now() / 1000) + 300 },
      privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      'k1',
    );
    const fakeFetch = (async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })) as unknown as typeof fetch;
    const verifier = new AccessVerifier('https://team.cloudflareaccess.com', 'aud-1', ['dev@example.com'], fakeFetch);
    expect(await verifier.verify(token)).toBe('dev@example.com');
    const denied = new AccessVerifier('https://team.cloudflareaccess.com', 'aud-1', ['other@example.com'], fakeFetch);
    expect(await denied.verify(token)).toBeNull();
  });

  it('loadConfig は必須環境変数と既定オーナー・リポジトリを検証する', () => {
    const cfg = loadConfig(
      {
        STUDIO_PUBLIC_URL: 'https://studio.example.com/',
        STUDIO_ALLOWED_EMAILS: 'dev@example.com',
        STUDIO_STATIC_DIR: '/app/public',
        STUDIO_DATA_DIR: '/data',
        STUDIO_ACCESS_TEAM_URL: 'https://team.cloudflareaccess.com',
        STUDIO_ACCESS_AUD: 'aud',
        STUDIO_GITHUB_APP_ID: '1',
        STUDIO_GITHUB_INSTALLATION_ID: '2',
        STUDIO_GITHUB_APP_KEY_FILE: '/key.pem',
      },
      () => '-----BEGIN PRIVATE KEY-----\nxxx\n-----END PRIVATE KEY-----', // guard:ignore
      { owner: 'org', repo: 'app' },
    );
    expect(cfg.github.owner).toBe('org');
    expect(cfg.github.repo).toBe('app');
    expect(cfg.publicUrl).toBe('https://studio.example.com');
    expect(() =>
      loadConfig(
        {
          STUDIO_PUBLIC_URL: 'https://studio.example.com/',
          STUDIO_ALLOWED_EMAILS: 'dev@example.com',
          STUDIO_STATIC_DIR: '/app/public',
          STUDIO_DATA_DIR: '/data',
          STUDIO_ACCESS_TEAM_URL: 'http://team.cloudflareaccess.com',
          STUDIO_ACCESS_AUD: 'aud',
          STUDIO_GITHUB_APP_ID: '1',
          STUDIO_GITHUB_INSTALLATION_ID: '2',
          STUDIO_GITHUB_APP_KEY_FILE: '/key.pem',
        },
        () => '-----BEGIN PRIVATE KEY-----\nxxx\n-----END PRIVATE KEY-----', // guard:ignore
        { owner: 'org', repo: 'app' },
      ),
    ).toThrow(/https:\/\//);
  });

  it('AccessVerifier は null ヘッダ・exp==now を拒否し、未知 kid 連打でも JWKS 再取得にクールダウンを適用する', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
    let fetchCount = 0;
    const fakeFetch = (async () => {
      fetchCount++;
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    }) as unknown as typeof fetch;
    let nowMs = 1_700_000_000_000;
    const verifier = new AccessVerifier('https://team.cloudflareaccess.com', 'aud-1', ['dev@example.com'], fakeFetch, () => nowMs);

    // header が JSON null でも例外で落ちず null を返す
    const nullHdr = `${Buffer.from('null').toString('base64url')}.${Buffer.from('{}').toString('base64url')}.sig`;
    expect(await verifier.verify(nullHdr)).toBeNull();

    // exp === now は期限切れ扱い
    const expiredExact = makeAccessJwt(
      { aud: ['aud-1'], iss: 'https://team.cloudflareaccess.com', exp: Math.floor(nowMs / 1000), email: 'dev@example.com' },
      privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      'k1',
    );
    expect(await verifier.verify(expiredExact)).toBeNull();
    expect(fetchCount).toBe(1);

    // 未知 kid を連続送信してもクールダウン内は再取得しない
    const unknownKid = makeAccessJwt(
      { aud: ['aud-1'], iss: 'https://team.cloudflareaccess.com', exp: Math.floor(nowMs / 1000) + 60, email: 'dev@example.com' },
      privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      'unknown-kid',
    );
    expect(await verifier.verify(unknownKid)).toBeNull();
    expect(await verifier.verify(unknownKid)).toBeNull();
    expect(fetchCount).toBe(1);

    // 61 秒後には再取得が許可される
    nowMs += 61_000;
    expect(await verifier.verify(unknownKid)).toBeNull();
    expect(fetchCount).toBe(2);
  });

  it('認証・Origin チェック・新規画面作成・下書き保存・PR 作成が一通り動く', async () => {
    const { base, files, prs, commits } = await startTestServer();
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/api/me`)).status).toBe(403);

    const headers = { 'cf-access-jwt-assertion': 'ok-token', 'x-studio': '1', origin: 'https://studio.example.com', 'content-type': 'application/json' };
    expect((await fetch(`${base}/api/me`, { headers })).status).toBe(200);

    const badOrigin = await fetch(`${base}/api/screens`, {
      method: 'POST',
      headers: { ...headers, origin: 'https://evil.example.com' },
      body: JSON.stringify({ name: 'news', title: 'お知らせ' }),
    });
    expect(badOrigin.status).toBe(403);

    const cr = await fetch(`${base}/api/screens`, { method: 'POST', headers, body: JSON.stringify({ name: 'news', title: 'お知らせ' }) });
    expect(cr.status).toBe(201);

    const badKey = await fetch(`${base}/api/drafts/news/pr`, { method: 'POST', headers, body: JSON.stringify({ jiraKey: 'WRONG-1', summary: '追加' }) });
    expect(badKey.status).toBe(400);

    const pr = await fetch(`${base}/api/drafts/news/pr`, { method: 'POST', headers, body: JSON.stringify({ jiraKey: 'APP-12', summary: '新規追加', draft: true }) });
    expect(pr.status).toBe(200);
    expect(prs[0]?.title).toBe('APP-12 画面「お知らせ」を編集画面で足す');
    expect(commits[0]?.message).toContain('test-studio');

    const edited = { ...VALID, root: { props: { title: '変更後', schemaVersion: 1 } } };
    expect((await fetch(`${base}/api/drafts/home`, { method: 'PUT', headers, body: JSON.stringify({ data: edited, baseSha: SHA_A }) })).status).toBe(200);
    files.set('home', { name: 'home', sha: SHA_B, text: toFileText(VALID) });
    const conflict = await fetch(`${base}/api/drafts/home/pr`, { method: 'POST', headers, body: JSON.stringify({ jiraKey: '', summary: '更新' }) });
    expect(conflict.status).toBe(409);

    // 不正な percent-encoding・NUL バイトは 500 にならず 400 を返し、HEAD は空ボディで 200 を返す
    const badPct = await fetch(`${base}/%ZZ`, { headers });
    expect(badPct.status).toBe(400);
    const nulPath = await fetch(`${base}/%00`, { headers });
    expect(nulPath.status).toBe(400);
    const headRes = await fetch(`${base}/`, { method: 'HEAD', headers });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe('');
  });
});
