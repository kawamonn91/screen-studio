// アプリごとに差し替える編集用サーバーの設定
export interface StudioServerBrand {
  // コミットメッセージや PR 署名に載せるサーバー名（例: 'my-studio'）
  studioName: string;
  // 環境変数未指定時の GitHub オーナー・リポジトリ名
  defaultOwner?: string;
  defaultRepo?: string;
  // Jira チケットキーの接頭辞（例: 'APP'）
  jiraPrefix: string;
  // Jira チケットの閲覧 URL の接頭辞（例: 'https://example.atlassian.net/browse/'）
  jiraBrowseBase: string;
  // 新しい画面の URL の接頭辞（例: '/p/' や '#/p/'）
  pagePathPrefix: string;
  // 新規画面の最初の見出しレベル（'1' または '2'）
  headingLevel: '1' | '2';
}

export const DEFAULT_STUDIO_SERVER_BRAND: StudioServerBrand = {
  studioName: 'screen-studio',
  jiraPrefix: 'APP',
  jiraBrowseBase: 'https://example.atlassian.net/browse/',
  pagePathPrefix: '/p/',
  headingLevel: '1',
};
