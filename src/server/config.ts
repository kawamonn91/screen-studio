// 編集用のサーバーの設定（環境変数から読む。秘密〔GitHub App の秘密鍵〕はファイルで渡し、環境変数には置かない）
import { readFileSync } from 'node:fs';

export interface Config {
  port: number;
  // 編集画面のビルド（dist-studio）の場所
  staticDir: string;
  // 下書きと記録の置き場所
  dataDir: string;
  // 公開のアドレス（例: https://studio.example.com）。書き込みの要求の Origin をこれと比べる
  publicUrl: string;
  access: {
    // Cloudflare Access のチームのアドレス（例: https://team.cloudflareaccess.com）
    teamUrl: string;
    // Access のアプリの AUD（アプリごとの値）
    aud: string;
    // 入れてよいメール（Access のポリシーと同じ。二重に確かめる）
    allowedEmails: string[];
  };
  github: {
    appId: string;
    installationId: string;
    privateKey: string;
    owner: string;
    repo: string;
  };
}

export interface ConfigDefaults {
  owner?: string;
  repo?: string;
}

const need = (env: NodeJS.ProcessEnv, k: string): string => {
  const v = (env[k] ?? '').trim();
  if (!v) throw new Error(`${k} がありません`);
  return v;
};

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  readKey: (p: string) => string = (p) => readFileSync(p, 'utf-8'),
  defaults: ConfigDefaults = {},
): Config {
  const publicUrl = need(env, 'STUDIO_PUBLIC_URL').replace(/\/+$/, '');
  if (!/^https:\/\//.test(publicUrl)) throw new Error('STUDIO_PUBLIC_URL は https:// で書いてください');
  const emails = need(env, 'STUDIO_ALLOWED_EMAILS')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!emails.length) throw new Error('STUDIO_ALLOWED_EMAILS がありません');
  const privateKey = readKey(need(env, 'STUDIO_GITHUB_APP_KEY_FILE'));
  if (!privateKey.includes('PRIVATE KEY')) throw new Error('GitHub App の秘密鍵の形が違います');
  const owner = (env.STUDIO_GITHUB_OWNER ?? defaults.owner ?? '').trim();
  if (!owner) throw new Error('STUDIO_GITHUB_OWNER がありません');
  const repo = (env.STUDIO_GITHUB_REPO ?? defaults.repo ?? '').trim();
  if (!repo) throw new Error('STUDIO_GITHUB_REPO がありません');
  const teamUrl = need(env, 'STUDIO_ACCESS_TEAM_URL').replace(/\/+$/, '');
  if (!/^https:\/\//.test(teamUrl)) throw new Error('STUDIO_ACCESS_TEAM_URL は https:// で書いてください');
  return {
    port: Number(env.PORT) || 8080,
    staticDir: need(env, 'STUDIO_STATIC_DIR'),
    dataDir: need(env, 'STUDIO_DATA_DIR'),
    publicUrl,
    access: {
      teamUrl,
      aud: need(env, 'STUDIO_ACCESS_AUD'),
      allowedEmails: emails,
    },
    github: {
      appId: need(env, 'STUDIO_GITHUB_APP_ID'),
      installationId: need(env, 'STUDIO_GITHUB_INSTALLATION_ID'),
      privateKey,
      owner,
      repo,
    },
  };
}
