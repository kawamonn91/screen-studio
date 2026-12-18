// 編集用のサーバーへの要求: 読むだけの要求は一時的な失敗でやり直し、書き込みはやり直さない
import { describe, expect, it } from 'vitest';
import { BackendError, serverBackend } from './backend.js';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const html502 = () => new Response('<!DOCTYPE html><title>Bad gateway</title>', { status: 502, headers: { 'Content-Type': 'text/html' } });

function fake(responses: Array<Response | Error>) {
  const calls: string[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${String(url)}`);
    const r = responses.shift();
    if (!r) throw new Error('想定より多い要求');
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fetch;
  return { fetcher, calls };
}

describe('serverBackend', () => {
  it('一覧は 502（Cloudflare の HTML）・通信の失敗のあとでも、やり直して読める', async () => {
    const { fetcher, calls } = fake([html502(), new TypeError('Failed to fetch'), json(200, { screens: [{ name: 'home', title: 'ホーム', hasDraft: false }] })]);
    const b = serverBackend('dev@example.com', fetcher, [0, 0]);
    expect(await b.list()).toEqual([{ name: 'home', title: 'ホーム', hasDraft: false }]);
    expect(calls).toEqual(['GET /api/screens', 'GET /api/screens', 'GET /api/screens']);
  });

  it('やり直しても 502 なら、状態の番号つきの BackendError にする', async () => {
    const { fetcher, calls } = fake([html502(), html502(), html502()]);
    const b = serverBackend('dev@example.com', fetcher, [0, 0]);
    await expect(b.list()).rejects.toMatchObject({ status: 502, message: 'サーバーが断りました（502）' });
    expect(calls).toHaveLength(3);
  });

  it('通信の失敗が続いたら status 0 の BackendError にする', async () => {
    const { fetcher } = fake([new TypeError('Failed to fetch'), new TypeError('Failed to fetch')]);
    const b = serverBackend('dev@example.com', fetcher, [0]);
    const e = await b.list().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BackendError);
    expect((e as BackendError).status).toBe(0);
  });

  it('404 などの断りはやり直さない', async () => {
    const { fetcher, calls } = fake([json(404, { error: 'ありません' })]);
    const b = serverBackend('dev@example.com', fetcher, [0, 0]);
    expect(await b.loadDraft('home')).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('書き込み（PUT・POST）は 502 でもやり直さない', async () => {
    const { fetcher, calls } = fake([html502(), html502()]);
    const b = serverBackend('dev@example.com', fetcher, [0, 0]);
    await expect(b.saveDraft('home', { root: { props: { title: 't', schemaVersion: 1 } }, content: [] }, 'sha')).rejects.toMatchObject({ status: 502 });
    await expect(b.createScreen('news', 'お知らせ')).rejects.toMatchObject({ status: 502 });
    expect(calls).toEqual(['PUT /api/drafts/home', 'POST /api/screens']);
  });
});
