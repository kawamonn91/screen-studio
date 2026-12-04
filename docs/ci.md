# CI / CD

## CI（`.github/workflows/ci.yml`）

PR および `main` への push ごとに、ジョブ `build` で以下を検証します。

1. `npm ci`
2. `npm run typecheck`（TypeScript 型チェック）
3. `npm test`（Vitest 単体テスト）
4. `npm run build`（ESM + `.d.ts` + CSS の生成）
5. `npm pack --dry-run`（配布アーカイブの構成確認）

## CD（`.github/workflows/release.yml`）

- `v*` タグ（例: `v0.1.0`）を push すると、`package.json` の `version` との一致を確認し、ビルド・テスト後に `npm pack` で生成した `.tgz` と `SHA256SUMS` を GitHub Releases へ公開します。
- 手動実行（`workflow_dispatch`）ではパッケージの生成と検証のみ行い、GitHub Releases は作成しません。
