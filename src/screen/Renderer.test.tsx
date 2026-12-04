import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistry } from './components.js';
import { ScreenProvider } from './context.js';
import { Renderer } from './Renderer.js';
import { screenJsonSchema } from './schema.js';
import type { Catalog, ScreenData } from './types.js';
import { validateScreen } from './validate.js';

const catalog: Catalog = {
  datasets: {
    items: {
      label: '項目一覧',
      fields: {
        name: { label: '名前', format: { kind: 'text' } },
        count: { label: '件数', format: { kind: 'number', unit: '件' } },
      },
    },
  },
  metrics: {
    total: { label: '合計' },
  },
  actions: {
    none: { label: 'なし', kind: 'none' },
  },
  conditions: {
    always: { label: '常に表示', test: () => true },
    admin: { label: '管理者のみ', test: (ctx) => ctx.user?.role === 'admin' },
  },
};

const registry = createRegistry(catalog, {}, { defaultLinkTo: '#/' });

afterEach(cleanup);

describe('Renderer・validateScreen・screenJsonSchema', () => {
  it('有効な画面データを検証し、条件付き表示を含めて描画できる', () => {
    const data: ScreenData = {
      root: { props: { title: 'テスト画面', schemaVersion: 1 } },
      content: [
        { type: 'Heading', props: { id: 'h1', text: '見出し', level: '1', visibleWhen: 'always' } },
        { type: 'Notice', props: { id: 'n1', title: '管理者向け', text: '管理情報', tone: 'info', visibleWhen: 'admin' } },
        { type: 'LinkButton', props: { id: 'b1', label: '戻る', to: '#/', style: 'primary', size: 'md', align: 'left', visibleWhen: 'always' } },
      ],
    };
    expect(validateScreen(data, registry)).toEqual([]);

    render(
      <ScreenProvider catalog={catalog} rows={{ items: [] }} metrics={{ total: 0 }} user={{ role: 'employee' }}>
        <Renderer data={data} registry={registry} />
      </ScreenProvider>,
    );
    expect(screen.getByText('見出し')).toBeInTheDocument();
    expect(screen.queryByText('管理者向け')).toBeNull();

    cleanup();
    render(
      <ScreenProvider catalog={catalog} rows={{ items: [] }} metrics={{ total: 0 }} user={{ role: 'admin' }}>
        <Renderer data={data} registry={registry} />
      </ScreenProvider>,
    );
    expect(screen.getByText('管理者向け')).toBeInTheDocument();
  });

  it('不正な型・未知の部品・重複 ID を validateScreen が検出する', () => {
    expect(validateScreen(null, registry).length).toBeGreaterThan(0);
    const bad: ScreenData = {
      root: { props: { title: '不正', schemaVersion: 1 } },
      content: [
        { type: 'UnknownWidget', props: { id: 'x1' } },
        { type: 'Heading', props: { id: 'dup', text: 'A', level: '1', visibleWhen: 'always' } },
        { type: 'Heading', props: { id: 'dup', text: 'B', level: '1', visibleWhen: 'always' } },
      ],
    };
    const errs = validateScreen(bad, registry);
    expect(errs.length).toBeGreaterThanOrEqual(2);
  });

  it('Object.prototype 由来のキーを拒否し、エラー件数を上限で打ち切る', () => {
    const withProto = {
      root: { props: { title: 'テスト', schemaVersion: 1 } },
      content: [{ type: 'Heading', props: { id: 'h1', text: '見出し', level: '1', visibleWhen: 'always', toString: 'x', constructor: 'y' } }],
    };
    const errs = validateScreen(withProto, registry);
    expect(errs.some((e) => e.includes('toString'))).toBe(true);
    expect(errs.some((e) => e.includes('constructor'))).toBe(true);

    const manyBad = {
      root: { props: { title: 'テスト', schemaVersion: 1 } },
      content: Array.from({ length: 150 }, (_, i) => ({ type: 'Unknown', props: { id: `u${i}` } })),
    };
    expect(validateScreen(manyBad, registry).length).toBeLessThanOrEqual(100);
  });

  it('screenJsonSchema が指定したオリジンで $id を生成する', () => {
    const schema = screenJsonSchema(registry, 'https://app.example.com/');
    expect(schema.$id).toBe('https://app.example.com/screen.schema.v1.json');
  });
});
