// Cloudflare Access の確かめ。Access を通った要求には Cf-Access-Jwt-Assertion（Access が署名した JWT）が付く
// トンネルの外からは届かないが、念のためサーバーでも署名・宛先（AUD）・発行元・期限・メールを確かめる（二重の守り）
// https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
import type { JsonWebKey } from 'node:crypto';
import { splitJwt, verifyRs256 } from './jwt.js';

export type Fetch = typeof fetch;

export class AccessVerifier {
  private keys: (JsonWebKey & { kid?: string })[] = [];
  private fetchedAt = 0;

  constructor(
    private readonly teamUrl: string,
    private readonly aud: string,
    private readonly allowed: string[],
    private readonly fetcher: Fetch = fetch,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private async certs(force = false) {
    // 鍵は1時間ごとに取り直す（Access は鍵を入れ替える。知らない kid が来たときも取り直す）
    if (force || !this.keys.length || this.now() - this.fetchedAt > 3_600_000) {
      const r = await this.fetcher(`${this.teamUrl}/cdn-cgi/access/certs`);
      if (!r.ok) throw new Error(`Access の鍵を取れません（${r.status}）`);
      const body = (await r.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
      this.keys = Array.isArray(body.keys) ? body.keys : [];
      this.fetchedAt = this.now();
    }
    return this.keys;
  }

  // 正しければメールを返す。だめなら null
  async verify(token: string | undefined): Promise<string | null> {
    if (!token) return null;
    const parts = splitJwt(token);
    if (!parts || !parts.header.kid) return null;
    let key = (await this.certs()).find((k) => k.kid === parts.header.kid);
    if (!key) key = (await this.certs(true)).find((k) => k.kid === parts.header.kid);
    if (!key || !verifyRs256(parts, key)) return null;
    const p = parts.payload;
    const sec = Math.floor(this.now() / 1000);
    const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
    if (!aud.includes(this.aud)) return null;
    if (p.iss !== this.teamUrl) return null;
    if (typeof p.exp !== 'number' || p.exp < sec) return null;
    if (typeof p.nbf === 'number' && p.nbf > sec + 60) return null;
    const email = typeof p.email === 'string' ? p.email.toLowerCase() : '';
    return email && this.allowed.includes(email) ? email : null;
  }
}
