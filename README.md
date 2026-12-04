# @kawamonn91/screen-studio

JSON 定義から React 画面を描画するランタイム（`./screen`）、Puck ベースのビジュアル編集 UI（`./studio`・`./studio.css`）、および Cloudflare Access + GitHub App で下書き保存と PR 作成を行う編集用サーバー（`./server`）をまとめた共通パッケージです。

## エクスポート

- `@kawamonn91/screen-studio/screen`: `ScreenProvider`, `Renderer`, `createRegistry`, `validateScreen`, `screenJsonSchema`, 型定義・ヘルパー
- `@kawamonn91/screen-studio/studio`: `Studio`, `NewScreenDialog`, `PrDialog`, `toPuckConfig`, `detectBackend`, `localBackend`, `serverBackend`, `createDraftStorage`, `createInitialScreen`
- `@kawamonn91/screen-studio/studio.css`: 編集画面の基本スタイルシート
- `@kawamonn91/screen-studio/server`: `createHandler`, `loadConfig`, `AccessVerifier`, `DraftStore`, `GitHub`, `prTitle`, `prBody`, `branchName`

## 導入

GitHub Releases に配布される tarball（`.tgz`）を `package.json` から直接指定して利用できます（Docker の `node:24-alpine` 等、`git` が入っていない環境でも `npm ci` で導入可能です）。

```json
{
  "dependencies": {
    "@kawamonn91/screen-studio": "https://github.com/kawamonn91/screen-studio/releases/download/v0.1.0/kawamonn91-screen-studio-0.1.0.tgz"
  }
}
```

## 開発コマンド

```bash
npm ci
npm run typecheck
npm test
npm run build
```
