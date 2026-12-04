// 編集画面から作る PR の題名・本文・ブランチの名前（5つの見出しの形式。pr-format が確かめる）
import { DEFAULT_STUDIO_SERVER_BRAND, type StudioServerBrand } from './brand.js';

export function jiraKeyRegex(prefix: string): RegExp {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}-[1-9][0-9]{0,5}$`);
}

export interface PrInput {
  name: string;
  title: string; // 画面の名前（root.props.title）
  jiraKey: string; // 空ならチケットなし
  summary: string; // 何を直したか（1行）
  isNew?: boolean; // 新しい画面の追加か
}

const oneLine = (s: string, max: number) => s.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function branchName(name: string, now: Date): string {
  const t = now.toISOString().replace(/[-:T]/g, '').slice(0, 14); // 20261201123456
  return `studio/${name}-${t}`;
}

export function prTitle(i: PrInput): string {
  const what = `画面「${oneLine(i.title, 40) || i.name}」を編集画面で${i.isNew ? '足す' : '直す'}`;
  return i.jiraKey ? `${i.jiraKey} ${what}` : what;
}

export function prBody(
  i: PrInput,
  brand: Pick<StudioServerBrand, 'jiraBrowseBase' | 'pagePathPrefix' | 'studioName'> = DEFAULT_STUDIO_SERVER_BRAND,
): string {
  // 本文に書く文は、利用者の入力を1行にして、見出しや箇条書きを作れないようにする（先頭の # や - を落とす）
  // チケットのキーは「Jira」の見出しのほかに書かない決まりなので、要約からは外す
  const summary =
    oneLine(i.summary, 200)
      .replace(/\b[A-Z][A-Z0-9]+-[0-9]+\b/g, '')
      .replace(/^[#\-*>\s]+/, '')
      .trim() || (i.isNew ? '新しい画面を足した' : '画面のデータを直した');
  const browseBase = brand.jiraBrowseBase.endsWith('/') ? brand.jiraBrowseBase : `${brand.jiraBrowseBase}/`;
  const jira = i.jiraKey
    ? `- ${browseBase}${i.jiraKey}`
    : `- なし（編集画面からの画面の${i.isNew ? '追加' : '直し'}。チケットは選ばれていない）`;
  const what = i.isNew
    ? `- 編集画面（Puck）で新しい画面 \`web/screens/${i.name}.json\` を足した`
    : `- 編集画面（Puck）で \`web/screens/${i.name}.json\` を直した`;
  const impact = i.isNew
    ? `- 画面だけ（\`web/screens/${i.name}.json\` だけ）。マージすると開発用サーバーの \`${brand.pagePathPrefix}${i.name}\` で見られるようになる。API・DB は変えない`
    : `- 画面だけ（\`web/screens/${i.name}.json\` だけ）。マージすると開発用サーバーの画面が変わる。API・DB は変えない`;
  return [
    '## Jira',
    '',
    jira,
    '',
    '## 作業概要',
    '',
    what,
    `- ${summary}`,
    '',
    '## 影響範囲',
    '',
    impact,
    '',
    '## 確かめたこと',
    '',
    '- 編集用のサーバーで、本番と同じ画面のデータの確かめ（validateScreen）を通した',
    '- 編集画面のプレビューは作り物のデータで描いたもの。この PR のプレビューで本物の部品と画面の幅を確かめる',
    '- この PR のプレビューのアドレスは、PR に付くコメントにある（数分で動く）',
    '- 試していないこと: 実機のスマホ',
    '',
    '## 新たに発生する可能性のあるタスク',
    '',
    '- なし',
    '',
    '---',
    `編集用のサーバー（${brand.studioName}）が作った PR です。`,
    '',
  ].join('\n');
}
