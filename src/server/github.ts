// GitHub App で、このリポジトリの画面のデータを読む・ブランチと PR を作る
// - 書き込むのは studio/ で始まるブランチだけ（main には書かない。ここで止める）
// - 秘密鍵はこのサーバーにだけ置き、ブラウザには渡さない。インストールのトークンは1時間で切れる（5分前に取り直す）
import { signRs256 } from './jwt.js';
import type { Fetch } from './access.js';
import { NAME_RE } from './drafts.js';

export const BRANCH_PREFIX = 'studio/';
const API = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface ScreenFile {
  name: string;
  text: string;
  // GitHub のファイルの sha（直す前の版。更新のときに渡す）
  sha: string;
}

export interface ScreenEntry {
  name: string;
  sha?: string;
}

// 読むだけの要求（GET）が GitHub の一時的な失敗（5xx・通信の失敗）で落ちたときに、もう一度だけ試すまでの待ち時間
const RETRY_DELAY_MS = 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class GitHub {
  private token = '';
  private tokenExp = 0;

  constructor(
    private readonly o: { appId: string; installationId: string; privateKey: string; owner: string; repo: string },
    private readonly fetcher: Fetch = fetch,
    private readonly now: () => number = () => Date.now(),
    private readonly retryDelayMs: number = RETRY_DELAY_MS,
  ) {}

  private get repoPath() {
    return `/repos/${this.o.owner}/${this.o.repo}`;
  }

  private async installationToken(): Promise<string> {
    if (this.token && this.now() < this.tokenExp - 300_000) return this.token;
    const sec = Math.floor(this.now() / 1000);
    const jwt = signRs256({ iat: sec - 60, exp: sec + 540, iss: this.o.appId }, this.o.privateKey);
    const r = await this.fetcher(`${API}/app/installations/${this.o.installationId}/access_tokens`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (!r.ok) throw new GitHubError(`GitHub App のトークンを取れません（${r.status}）`, 502);
    const body = (await r.json()) as { token: string; expires_at: string };
    this.token = body.token;
    this.tokenExp = Date.parse(body.expires_at);
    return this.token;
  }

  private async call<T>(method: string, path: string, body?: unknown, ok404 = false): Promise<T | null> {
    const token = await this.installationToken();
    const send = () =>
      this.fetcher(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    let r: Response;
    if (method === 'GET') {
      // 読むだけなので、一時的な失敗は1回だけやり直す（書き込みは二重にならないようにやり直さない）
      try {
        r = await send();
      } catch {
        await sleep(this.retryDelayMs);
        r = await send();
      }
      if (r.status >= 500) {
        await sleep(this.retryDelayMs);
        r = await send();
      }
    } else {
      r = await send();
    }
    if (ok404 && r.status === 404) return null;
    if (!r.ok) {
      const msg = await r.text().catch(() => '');
      throw new GitHubError(`GitHub が断りました（${method} ${path.replace(this.repoPath, '')}: ${r.status} ${msg.slice(0, 200)}）`, r.status === 422 || r.status === 409 ? 409 : 502);
    }
    return (r.status === 204 ? null : await r.json()) as T;
  }

  async mainSha(): Promise<string> {
    const r = await this.call<{ object: { sha: string } }>('GET', `${this.repoPath}/git/ref/heads/main`);
    return r!.object.sha;
  }

  // main の web/screens/ の画面（screen.schema.json を除く）
  // sha はファイルの中身の版（同じ sha なら中身も同じなので、見出しを覚えておける）
  async listScreens(): Promise<ScreenEntry[]> {
    const r = await this.call<{ name: string; type: string; sha: string }[]>('GET', `${this.repoPath}/contents/web/screens?ref=main`);
    return (r ?? [])
      .filter((f) => f.type === 'file' && /^[a-z0-9-]{1,40}\.json$/.test(f.name) && f.name !== 'screen.schema.json')
      .map((f) => ({ name: f.name.replace(/\.json$/, ''), sha: f.sha }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private static checkName(name: string) {
    if (!NAME_RE.test(name)) throw new GitHubError(`画面の名前の形が違います（${name}）`, 400);
  }

  async getScreen(name: string, ref = 'main'): Promise<ScreenFile | null> {
    GitHub.checkName(name);
    const r = await this.call<{ content: string; sha: string; encoding: string }>('GET', `${this.repoPath}/contents/web/screens/${name}.json?ref=${encodeURIComponent(ref)}`, undefined, true);
    if (!r) return null;
    return { name, text: Buffer.from(r.content, 'base64').toString('utf-8'), sha: r.sha };
  }

  private static checkBranch(branch: string) {
    if (!branch.startsWith(BRANCH_PREFIX) || !/^studio\/[a-z0-9-]{1,80}$/.test(branch)) throw new GitHubError(`studio/ のほかのブランチには書きません（${branch}）`, 400);
  }

  async createBranch(branch: string, fromSha: string): Promise<void> {
    GitHub.checkBranch(branch);
    await this.call('POST', `${this.repoPath}/git/refs`, { ref: `refs/heads/${branch}`, sha: fromSha });
  }

  async putScreen(branch: string, name: string, text: string, prevSha: string | null, message: string): Promise<void> {
    GitHub.checkBranch(branch);
    GitHub.checkName(name);
    const payload: Record<string, string> = {
      message,
      content: Buffer.from(text, 'utf-8').toString('base64'),
      branch,
    };
    if (prevSha) payload.sha = prevSha;
    await this.call('PUT', `${this.repoPath}/contents/web/screens/${name}.json`, payload);
  }

  async deleteBranch(branch: string): Promise<void> {
    GitHub.checkBranch(branch);
    await this.call('DELETE', `${this.repoPath}/git/refs/heads/${branch}`, undefined, true);
  }

  async createPr(o: { branch: string; title: string; body: string; draft: boolean }): Promise<{ number: number; url: string }> {
    GitHub.checkBranch(o.branch);
    const r = await this.call<{ number: number; html_url: string }>('POST', `${this.repoPath}/pulls`, { title: o.title, head: o.branch, base: 'main', body: o.body, draft: o.draft });
    return { number: r!.number, url: r!.html_url };
  }
}
