// アプリごとに差し替える編集画面の設定
export type PreviewProfile = 'admin' | 'employee' | 'empty';

export interface StudioUiBrand {
  // localStorage に下書きを置くときのキーの接頭辞（例: 'app-studio:draft:'）
  storagePrefix: string;
  // Jira チケットキーの接頭辞（例: 'APP'）
  jiraPrefix: string;
  // 新しい画面の URL の接頭辞（例: '/p/' や '#/p/'）
  pagePathPrefix: string;
  // ひな形の「戻る」ボタンのリンク先（例: '/' や '#/'）
  homePath: string;
  // ひな形の「戻る」ボタンの文言（例: 'ホームへ戻る'）
  homeLabel: string;
  // 新規画面の最初の見出しレベル（'1' または '2'）
  headingLevel: '1' | '2';
  // プレビューの説明に添える補足（例: '（見本のアカウント）'）
  previewNoteDetail?: string;
}

export const DEFAULT_STUDIO_UI_BRAND: StudioUiBrand = {
  storagePrefix: 'screen-studio:draft:',
  jiraPrefix: 'APP',
  pagePathPrefix: '/p/',
  homePath: '/',
  homeLabel: 'ホームへ戻る',
  headingLevel: '1',
};
