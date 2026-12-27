// 汎用の部品（アプリに頼らない）。部品はデータと「押したとき」を context（useScreen）から受け取り、API を直接呼ばない
// 文言は文字列としてだけ描く（React がエスケープする。HTML として入れる書き方は使わない）
import { useId, type ReactNode } from 'react';
import { filteredRows, useScreen } from './context.js';
import type { Catalog, Field, FieldFormat, Option, Registry, RenderProps, Row, SlotComponent, Tone } from './types.js';
import { list, num, str } from './props.js';

export const TONES: Option[] = [
  { label: '赤（急ぎ）', value: 'danger' },
  { label: '黄（注意）', value: 'warning' },
  { label: '緑（よい）', value: 'ok' },
  { label: '青（お知らせ）', value: 'info' },
  { label: '灰（ふつう）', value: 'neutral' },
];

export const ALIGNS: Option[] = [
  { label: '左寄せ', value: 'left' },
  { label: '中央', value: 'center' },
  { label: '右寄せ', value: 'right' },
];

export const GAPS: Option[] = [
  { label: '狭め', value: 'sm' },
  { label: 'ふつう', value: 'md' },
  { label: '広め', value: 'lg' },
];

export const BUTTON_STYLES: Option[] = [
  { label: '青（強調）', value: 'primary' },
  { label: '白（ふつう）', value: 'secondary' },
  { label: '赤（注意・危険）', value: 'danger' },
  { label: '緑（よい・決定）', value: 'ok' },
  { label: '枠なし（薄め）', value: 'ghost' },
  { label: '文字のリンク', value: 'link' },
];

export const BUTTON_SIZES: Option[] = [
  { label: '小', value: 'sm' },
  { label: 'ふつう', value: 'md' },
  { label: '大', value: 'lg' },
  { label: '横幅いっぱい', value: 'full' },
];

const toneOf = (v: unknown): Tone => (TONES.some((t) => t.value === v) ? (v as Tone) : 'neutral');

export function formatValue(v: Row[string] | undefined, f: FieldFormat | undefined): ReactNode {
  if (v === null || v === undefined || v === '') return '—';
  if (!f) return String(v);
  switch (f.kind) {
    case 'number':
      return `${typeof v === 'number' ? v.toLocaleString('ja-JP') : v}${f.unit ?? ''}`;
    case 'date': {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
      return m ? `${m[1]}/${m[2]}/${m[3]}` : String(v);
    }
    case 'badge': {
      const b = f.values[String(v)];
      return b ? <span className={`badge tone-${b.tone}`}>{b.label}</span> : String(v);
    }
    default:
      return String(v);
  }
}

// GUI の選択肢（アプリの目録から作る）
function options(catalog: Catalog) {
  const datasets = Object.entries(catalog.datasets).map(([value, d]) => ({ label: d.label, value }));
  const fieldMap = new Map<string, string>();
  for (const d of Object.values(catalog.datasets)) for (const [k, f] of Object.entries(d.fields)) if (!fieldMap.has(k)) fieldMap.set(k, f.label);
  const fields = [...fieldMap].map(([value, label]) => ({ label, value }));
  const metrics = Object.entries(catalog.metrics).map(([value, m]) => ({ label: m.label, value }));
  const actions = [{ label: '何もしない', value: 'none' }, ...Object.entries(catalog.actions).filter(([k]) => k !== 'none').map(([value, a]) => ({ label: a.label, value }))];
  const conditions = [{ label: 'いつも出す', value: 'always' }, ...Object.entries(catalog.conditions).map(([value, c]) => ({ label: c.label, value }))];
  return { datasets, fields, metrics, actions, conditions };
}

// 選んだデータにある項目か（表の列・絞り込み・グラフの項目）
function checkFields(catalog: Catalog, dataset: unknown, keys: unknown[], what: string): string[] {
  const d = catalog.datasets[str(dataset)];
  if (!d) return [];
  return keys.filter((k) => typeof k === 'string' && k !== '' && !(k in d.fields)).map((k) => `${what}「${String(k)}」は、データ「${d.label}」にありません`);
}

function Heading(p: RenderProps) {
  const text = str(p.text);
  const level = str(p.level, '2');
  const align = str(p.align, 'left');
  const tone = p.tone ? ` tone-text-${toneOf(p.tone)}` : '';
  const cls = `s-heading s-align-${align}${tone}`;
  return level === '1' ? <h1 className={cls}>{text}</h1> : level === '3' ? <h3 className={cls}>{text}</h3> : <h2 className={cls}>{text}</h2>;
}

function Text(p: RenderProps) {
  const align = str(p.align, 'left');
  const size = str(p.size, 'md');
  return <p className={`s-text tone-text-${toneOf(p.tone)} s-align-${align} s-text-size-${size}`}>{str(p.text)}</p>;
}

function Columns(p: RenderProps) {
  const Left = p.left as SlotComponent | undefined;
  const Right = p.right as SlotComponent | undefined;
  return (
    <div className={`s-columns layout-${str(p.layout, '1-1')}`}>
      <div className="s-col">{Left ? <Left /> : null}</div>
      <div className="s-col">{Right ? <Right /> : null}</div>
    </div>
  );
}

function Grid(p: RenderProps) {
  const cols = Number(str(p.cols, '3')) || 3;
  const mobileCols = str(p.mobileCols, '1');
  const gap = str(p.gap, 'md');
  const slots = [p.c1, p.c2, p.c3, p.c4].slice(0, Math.min(4, Math.max(1, cols))) as (SlotComponent | undefined)[];
  return (
    <div className={`s-grid cols-${cols} mcols-${mobileCols} gap-${gap}`}>
      {slots.map((Slot, i) => (
        <div key={i} className="s-col">
          {Slot ? <Slot /> : null}
        </div>
      ))}
    </div>
  );
}

function FlexRow(p: RenderProps) {
  const Items = p.items as SlotComponent | undefined;
  const justify = str(p.justify, 'start');
  const align = str(p.align, 'center');
  const wrap = str(p.wrap, 'yes');
  const gap = str(p.gap, 'md');
  return <div className={`s-flex justify-${justify} align-${align} wrap-${wrap} gap-${gap}`}>{Items ? <Items /> : null}</div>;
}

function Spacer(p: RenderProps) {
  return <div className={`s-spacer size-${str(p.size, 'md')}`} aria-hidden="true" />;
}

// アプリ内の安全なアドレスだけ許可（外部 URL・javascript:・プロトコル相対 // は通さない）
export const isSafeAppLink = (to: string): boolean => /^(?:#\/[A-Za-z0-9/._-]*|\/(?!\/)[A-Za-z0-9/._-]*)$/.test(to);

function Card(p: RenderProps) {
  const Body = p.body as SlotComponent | undefined;
  const title = str(p.title);
  const padding = str(p.padding, 'md');
  const border = str(p.border, 'yes');
  const bg = str(p.bg, 'card');
  return (
    <section className={`s-box tone-${toneOf(p.tone)} pad-${padding} border-${border} bg-${bg}`}>
      {title ? <h3 className="s-box-title">{title}</h3> : null}
      <div className="s-box-body">{Body ? <Body /> : null}</div>
    </section>
  );
}

function Notice(p: RenderProps) {
  const title = str(p.title);
  return (
    <div className={`s-notice tone-${toneOf(p.tone)}`} role="note">
      {title ? <strong className="s-notice-title">{title}</strong> : null}
      <p className="s-notice-text">{str(p.text)}</p>
    </div>
  );
}

function BulletList(p: RenderProps) {
  const title = str(p.title);
  const items = list(p.items);
  const ordered = str(p.ordered, 'no') === 'yes';
  const body = items.map((it, i) => <li key={i}>{str(it.text)}</li>);
  return (
    <section className="s-list">
      {title ? <h3 className="s-list-title">{title}</h3> : null}
      {ordered ? <ol>{body}</ol> : <ul>{body}</ul>}
    </section>
  );
}

function LinkButton(p: RenderProps) {
  const label = str(p.label, '開く');
  const to = str(p.to);
  const style = str(p.style, 'secondary');
  const size = str(p.size, 'md');
  const align = str(p.align, 'left');
  if (!isSafeAppLink(to)) return <span className="s-link-invalid">{label}</span>;
  return (
    <p className={`s-link-wrap s-align-${align}`}>
      <a className={`s-link-btn style-${style} size-${size}`} href={to}>
        {label}
      </a>
    </p>
  );
}

function Divider(p: RenderProps) {
  const space = str(p.space, 'md');
  return <hr className={`s-divider space-${space}`} />;
}

function Accordion(p: RenderProps) {
  const Body = p.body as SlotComponent | undefined;
  return (
    <details className="s-accordion">
      <summary>{str(p.summary, 'くわしく見る')}</summary>
      <div className="s-accordion-body">{Body ? <Body /> : null}</div>
    </details>
  );
}

function CountCards(p: RenderProps) {
  const api = useScreen();
  return (
    <div className="s-cards" role="list">
      {list(p.items).map((it, i) => {
        const action = str(it.action, 'none');
        const body = (
          <>
            <span className="s-card-label">{str(it.label)}</span>
            <span className="s-card-count">{(api.state.metrics[str(it.metric)] ?? 0).toLocaleString('ja-JP')}</span>
          </>
        );
        return (
          <div role="listitem" key={i} className={`s-card tone-${toneOf(it.tone)}`}>
            {action !== 'none' && api.catalog.actions[action] ? (
              <button type="button" className="s-card-body s-card-button" onClick={() => api.run(action)}>
                {body}
              </button>
            ) : (
              <div className="s-card-body">{body}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function DataTable(p: RenderProps) {
  const api = useScreen();
  const uid = useId();
  const dataset = str(p.dataset);
  const info = api.catalog.datasets[dataset];
  if (!info) return null;
  const columns = list(p.columns).filter((c) => str(c.field) in info.fields);
  const filterFields = list(p.filterFields).map((f) => str(f.field)).filter((f) => f in info.fields);
  const all = api.state.rows[dataset] ?? [];
  const active = api.state.filters[dataset] ?? {};
  let rows = filteredRows(api, dataset);
  const sortBy = str(p.sortBy);
  if (sortBy in info.fields) {
    const dir = str(p.sortDir, 'asc') === 'desc' ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const x = a[sortBy];
      const y = b[sortBy];
      if (x === y) return 0;
      if (x === null || x === undefined || x === '') return 1; // 空は最後
      if (y === null || y === undefined || y === '') return -1;
      return (x < y ? -1 : 1) * dir;
    });
  }
  const limit = num(p.limit, 0);
  const shown = limit > 0 ? rows.slice(0, limit) : rows;
  const title = str(p.title);
  const hasFilter = Object.keys(active).length > 0;

  return (
    <section className="s-table" aria-label={title || info.label}>
      {title ? <h2 className="s-heading">{title}</h2> : null}
      {filterFields.length > 0 ? (
        <div className="s-filters">
          {filterFields.map((f) => {
            const fi = info.fields[f]!;
            const present = new Set(all.map((r) => r[f]).filter((v) => v !== null && v !== undefined && v !== '').map(String));
            // 決まった値（badge）は決めた順、ほかは文字の順
            const values = fi.format.kind === 'badge' ? Object.keys(fi.format.values).filter((v) => present.has(v)) : [...present].sort((a, b) => a.localeCompare(b, 'ja'));
            return (
              <label key={f} htmlFor={`${uid}-${f}`}>
                {fi.label}
                <select id={`${uid}-${f}`} value={active[f] ?? ''} onChange={(e) => api.setFilter(dataset, f, e.target.value)}>
                  <option value="">すべて</option>
                  {values.map((v) => (
                    <option key={v} value={v}>
                      {fi.format.kind === 'badge' ? (fi.format.values[v]?.label ?? v) : v}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          {hasFilter ? (
            <button type="button" onClick={() => api.clearFilter(dataset)}>
              絞り込みを外す
            </button>
          ) : null}
        </div>
      ) : null}
      {shown.length === 0 ? (
        <p className="s-empty">{str(p.emptyText, '該当するものはありません')}</p>
      ) : (
        <div className="s-table-wrap">
          <table>
            <thead>
              <tr>
                {columns.map((c, i) => (
                  <th key={i} scope="col">
                    {str(c.label) || info.fields[str(c.field)]!.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, ri) => (
                <tr key={ri}>
                  {columns.map((c, ci) => (
                    <td key={ci}>{formatValue(r[str(c.field)], info.fields[str(c.field)]!.format)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {limit > 0 && rows.length > limit ? <p className="s-more">ほか {rows.length - limit} 件</p> : null}
    </section>
  );
}

function BarList(p: RenderProps) {
  const api = useScreen();
  const dataset = str(p.dataset);
  const info = api.catalog.datasets[dataset];
  const lf = str(p.labelField);
  const vf = str(p.valueField);
  if (!info || !(lf in info.fields) || !(vf in info.fields)) return null;
  const rows = filteredRows(api, dataset);
  const max = Math.max(1, ...rows.map((r) => num(r[vf], 0)));
  const title = str(p.title);
  return (
    <section className="s-bars" aria-label={title || info.label}>
      {title ? <h2 className="s-heading">{title}</h2> : null}
      <ul>
        {rows.map((r, i) => {
          const v = num(r[vf], 0);
          return (
            <li key={i}>
              <span className="s-bar-label">{formatValue(r[lf], info.fields[lf]!.format)}</span>
              <span className="s-bar-track" aria-hidden="true">
                <span className={`s-bar tone-${toneOf(p.tone)}`} style={{ width: `${(v / max) * 100}%` }} />
              </span>
              <span className="s-bar-value">{formatValue(v, info.fields[vf]!.format)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export interface RegistryOptions {
  // LinkButton の既定のリンク先（例: '/' や '#/'）
  defaultLinkTo?: string;
}

// 部品の一覧を、アプリの目録から作る。すべての部品に「表示の条件（visibleWhen）」の項目を足す
// extra はアプリだけの部品。汎用の部品と同じく「表示の条件」の項目を足す
export function createRegistry(catalog: Catalog, extra: Registry = {}, opts: RegistryOptions = {}): Registry {
  const defaultLinkTo = opts.defaultLinkTo ?? '/';
  const o = options(catalog);
  const text = (label: string, maxLength = 200): Field => ({ type: 'text', label, maxLength });
  const base: Registry = {
    Heading: {
      label: '見出し',
      category: '文字',
      fields: {
        text: text('文言', 100),
        level: { type: 'select', label: '大きさ', options: [{ label: '大', value: '1' }, { label: '中', value: '2' }, { label: '小', value: '3' }] },
        align: { type: 'radio', label: '揃え', options: ALIGNS, optional: true },
        tone: { type: 'select', label: '色', options: TONES, optional: true },
      },
      defaultProps: { text: '見出し', level: '2', align: 'left', tone: 'neutral' },
      render: Heading,
    },
    Text: {
      label: '文章',
      category: '文字',
      fields: {
        text: { type: 'textarea', label: '文言', maxLength: 1000 },
        tone: { type: 'select', label: '色', options: TONES },
        size: { type: 'radio', label: '文字の大きさ', options: [{ label: '小', value: 'sm' }, { label: 'ふつう', value: 'md' }, { label: '大', value: 'lg' }], optional: true },
        align: { type: 'radio', label: '揃え', options: ALIGNS, optional: true },
      },
      defaultProps: { text: '文章', tone: 'neutral', size: 'md', align: 'left' },
      render: Text,
    },
    Columns: {
      label: '2列',
      category: '並べ方',
      fields: {
        layout: { type: 'select', label: '幅', options: [{ label: '半分ずつ', value: '1-1' }, { label: '左を広く', value: '2-1' }, { label: '右を広く', value: '1-2' }] },
        left: { type: 'slot', label: '左（スマホでは上）' },
        right: { type: 'slot', label: '右（スマホでは下）' },
      },
      defaultProps: { layout: '1-1', left: [], right: [] },
      render: Columns,
    },
    Grid: {
      label: '自由グリッド（1〜4列）',
      category: '並べ方',
      fields: {
        cols: {
          type: 'select',
          label: '列の数',
          options: [
            { label: '1列', value: '1' },
            { label: '2列', value: '2' },
            { label: '3列', value: '3' },
            { label: '4列', value: '4' },
          ],
        },
        mobileCols: {
          type: 'radio',
          label: 'スマホ幅での列数',
          options: [
            { label: '1列に折り返す', value: '1' },
            { label: '2列で並べる', value: '2' },
          ],
        },
        gap: { type: 'radio', label: '間隔', options: GAPS },
        c1: { type: 'slot', label: '1列目' },
        c2: { type: 'slot', label: '2列目' },
        c3: { type: 'slot', label: '3列目' },
        c4: { type: 'slot', label: '4列目' },
      },
      defaultProps: { cols: '3', mobileCols: '1', gap: 'md', c1: [], c2: [], c3: [], c4: [] },
      render: Grid,
    },
    FlexRow: {
      label: '横並び',
      category: '並べ方',
      fields: {
        justify: {
          type: 'select',
          label: '横の配置',
          options: [
            { label: '左寄せ', value: 'start' },
            { label: '中央揃え', value: 'center' },
            { label: '右寄せ', value: 'end' },
            { label: '両端に広げる', value: 'between' },
          ],
        },
        align: {
          type: 'select',
          label: '縦の揃え',
          options: [
            { label: '中央', value: 'center' },
            { label: '上揃え', value: 'start' },
            { label: '下揃え', value: 'end' },
            { label: '高さをそろえる', value: 'stretch' },
          ],
        },
        wrap: { type: 'radio', label: '折り返し', options: [{ label: 'あり', value: 'yes' }, { label: 'なし', value: 'no' }] },
        gap: { type: 'radio', label: '間隔', options: GAPS },
        items: { type: 'slot', label: '並べる部品' },
      },
      defaultProps: { justify: 'start', align: 'center', wrap: 'yes', gap: 'md', items: [] },
      render: FlexRow,
    },
    Spacer: {
      label: '余白',
      category: '並べ方',
      fields: {
        size: {
          type: 'select',
          label: '高さ',
          options: [
            { label: '極小（6px）', value: 'xs' },
            { label: '小（12px）', value: 'sm' },
            { label: '中（20px）', value: 'md' },
            { label: '大（32px）', value: 'lg' },
            { label: '特大（48px）', value: 'xl' },
          ],
        },
      },
      defaultProps: { size: 'md' },
      render: Spacer,
    },
    Card: {
      label: '枠（カード）',
      category: '並べ方',
      fields: {
        title: text('見出し（空なら出さない）', 100),
        tone: { type: 'select', label: '枠の色', options: TONES },
        padding: { type: 'radio', label: '内側の余白', options: GAPS, optional: true },
        border: { type: 'radio', label: '枠線', options: [{ label: 'あり', value: 'yes' }, { label: 'なし', value: 'no' }], optional: true },
        bg: {
          type: 'select',
          label: '背景色',
          options: [
            { label: '白（標準）', value: 'card' },
            { label: '薄い灰', value: 'muted' },
            { label: '枠の色の薄め', value: 'tinted' },
            { label: '透明', value: 'transparent' },
          ],
          optional: true,
        },
        body: { type: 'slot', label: '中身' },
      },
      defaultProps: { title: '', tone: 'neutral', padding: 'md', border: 'yes', bg: 'card', body: [] },
      render: Card,
    },
    Divider: {
      label: '区切り線',
      category: '並べ方',
      fields: {
        space: { type: 'select', label: '余白', options: [{ label: '小', value: 'sm' }, { label: '中', value: 'md' }, { label: '大', value: 'lg' }] },
      },
      defaultProps: { space: 'md' },
      render: Divider,
    },
    Accordion: {
      label: '折りたたみ',
      category: '並べ方',
      fields: {
        summary: text('見出し', 100),
        body: { type: 'slot', label: '中身' },
      },
      defaultProps: { summary: 'くわしく見る', body: [] },
      render: Accordion,
    },
    Notice: {
      label: '注意・案内枠',
      category: '文字',
      fields: {
        title: text('見出し（空なら出さない）', 100),
        text: { type: 'textarea', label: '文言', maxLength: 1000 },
        tone: { type: 'select', label: '色', options: TONES },
      },
      defaultProps: { title: '', text: '案内文', tone: 'info' },
      render: Notice,
    },
    BulletList: {
      label: '箇条書き',
      category: '文字',
      fields: {
        title: text('見出し（空なら出さない）', 100),
        ordered: { type: 'radio', label: '種類', options: [{ label: '箇条書き（・）', value: 'no' }, { label: '番号付き（1, 2, …）', value: 'yes' }] },
        items: { type: 'array', label: '項目', min: 1, max: 30, arrayFields: { text: text('文言', 200) }, defaultItemProps: { text: '項目' } },
      },
      defaultProps: { title: '', ordered: 'no', items: [{ text: '項目' }] },
      render: BulletList,
    },
    LinkButton: {
      label: 'リンク・ボタン',
      category: '操作',
      fields: {
        label: text('文言', 60),
        to: text('行き先（#/… または /…）', 200),
        style: { type: 'select', label: '色・見た目', options: BUTTON_STYLES },
        size: { type: 'radio', label: '大きさ', options: BUTTON_SIZES, optional: true },
        align: { type: 'radio', label: '配置', options: ALIGNS, optional: true },
      },
      defaultProps: { label: '開く', to: defaultLinkTo, style: 'secondary', size: 'md', align: 'left' },
      render: LinkButton,
      check: (p) => (isSafeAppLink(str(p.to)) ? [] : ['行き先は #/… または /… のアプリ内のアドレスにしてください']),
    },
    CountCards: {
      label: '件数のカード',
      category: 'データ',
      fields: {
        items: {
          type: 'array',
          label: 'カード',
          min: 1,
          max: 6,
          arrayFields: {
            label: text('名前', 40),
            metric: { type: 'select', label: '数える物', options: o.metrics },
            tone: { type: 'select', label: '色', options: TONES },
            action: { type: 'select', label: '押したとき', options: o.actions },
          },
          defaultItemProps: { label: '件数', metric: o.metrics[0]?.value ?? '', tone: 'neutral', action: 'none' },
        },
      },
      defaultProps: { items: [] },
      render: CountCards,
    },
    DataTable: {
      label: '表',
      category: 'データ',
      fields: {
        title: text('見出し', 100),
        dataset: { type: 'select', label: 'データ', options: o.datasets },
        columns: { type: 'array', label: '列', min: 1, max: 12, arrayFields: { field: { type: 'select', label: '項目', options: o.fields }, label: text('列の名前（空なら項目の名前）', 40) } },
        filterFields: { type: 'array', label: '絞り込める項目', max: 6, arrayFields: { field: { type: 'select', label: '項目', options: o.fields } } },
        sortBy: { type: 'select', label: '並べる項目', options: [{ label: '並べない', value: '' }, ...o.fields] },
        sortDir: { type: 'radio', label: '並べる向き', options: [{ label: '小さい順（日付は近い順）', value: 'asc' }, { label: '大きい順', value: 'desc' }] },
        limit: { type: 'number', label: '出す行の数（0 はすべて）', min: 0, max: 500 },
        emptyText: text('行が無いときの文言', 100),
      },
      defaultProps: { title: '', dataset: o.datasets[0]?.value ?? '', columns: [], filterFields: [], sortBy: '', sortDir: 'asc', limit: 0, emptyText: '該当するものはありません' },
      render: DataTable,
      check: (p) => [
        ...checkFields(catalog, p.dataset, list(p.columns).map((c) => c.field), '列の項目'),
        ...checkFields(catalog, p.dataset, list(p.filterFields).map((c) => c.field), '絞り込みの項目'),
        ...checkFields(catalog, p.dataset, [p.sortBy], '並べる項目'),
      ],
    },
    BarList: {
      label: '棒グラフ（横）',
      category: 'データ',
      fields: {
        title: text('見出し', 100),
        dataset: { type: 'select', label: 'データ', options: o.datasets },
        labelField: { type: 'select', label: '名前の項目', options: o.fields },
        valueField: { type: 'select', label: '数の項目', options: o.fields },
        tone: { type: 'select', label: '色', options: TONES },
      },
      defaultProps: { title: '', dataset: o.datasets[0]?.value ?? '', labelField: '', valueField: '', tone: 'info' },
      render: BarList,
      check: (p) => checkFields(catalog, p.dataset, [p.labelField, p.valueField], '棒グラフの項目'),
    },
  };
  const visibleWhen: Field = { type: 'select', label: '表示の条件（見た目だけ。権限は API が確かめる）', options: o.conditions };
  for (const [k, def] of Object.entries(extra)) base[k] = { ...def };
  for (const def of Object.values(base)) {
    def.fields = { ...def.fields, visibleWhen };
    def.defaultProps = { ...def.defaultProps, visibleWhen: 'always' };
  }
  return base;
}
