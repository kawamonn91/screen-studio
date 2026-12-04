// JWT（RS256）の署名と確かめ。Node の crypto だけで行う（依存を増やさない）
import { createPublicKey, sign, verify, type JsonWebKey } from 'node:crypto';

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signRs256(payload: Record<string, unknown>, privateKeyPem: string): string {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKeyPem);
  return `${head}.${body}.${b64url(sig)}`;
}

export interface JwtParts {
  header: { alg?: string; kid?: string };
  payload: Record<string, unknown>;
  signed: Buffer;
  signature: Buffer;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function splitJwt(token: string): JwtParts | null {
  const p = token.split('.');
  if (p.length !== 3 || p.some((x) => !/^[A-Za-z0-9_-]+$/.test(x))) return null;
  try {
    const header = JSON.parse(Buffer.from(p[0]!, 'base64url').toString('utf-8')) as unknown;
    const payload = JSON.parse(Buffer.from(p[1]!, 'base64url').toString('utf-8')) as unknown;
    if (!isPlainObject(header) || !isPlainObject(payload)) return null;
    return {
      header: header as { alg?: string; kid?: string },
      payload,
      signed: Buffer.from(`${p[0]}.${p[1]}`),
      signature: Buffer.from(p[2]!, 'base64url'),
    };
  } catch {
    return null;
  }
}

export function verifyRs256(parts: JwtParts, jwk: JsonWebKey): boolean {
  if (parts.header.alg !== 'RS256') return false;
  try {
    return verify('RSA-SHA256', parts.signed, createPublicKey({ key: jwk, format: 'jwk' }), parts.signature);
  } catch {
    return false;
  }
}
