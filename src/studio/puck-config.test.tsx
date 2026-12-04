import { describe, expect, it } from 'vitest';
import { createRegistry } from '../screen/components.js';
import type { Catalog, ScreenData } from '../screen/types.js';
import { validateScreen } from '../screen/validate.js';
import { createInitialScreen, isValidNewName } from './backend.js';
import { toPuckConfig, toPuckData, toScreenData } from './puck-config.js';

const catalog: Catalog = {
  datasets: {
    items: {
      label: '一覧',
      fields: { name: { label: '名前', format: { kind: 'text' } } },
    },
  },
  metrics: { total: { label: '合計' } },
  actions: { none: { label: 'なし', kind: 'none' } },
  conditions: { always: { label: '常に表示', test: () => true } },
};
const registry = createRegistry(catalog, {}, { defaultLinkTo: '#/' });

describe('puck-config と初期画面', () => {
  it('ScreenData ⇄ Puck Data の往復で構造と検証を保つ', () => {
    const screen: ScreenData = createInitialScreen('案内', 'three-grid', { headingLevel: '2', homePath: '#/', homeLabel: 'ホームへ戻る' });
    expect(validateScreen(screen, registry)).toEqual([]);
    const cfg = toPuckConfig(registry);
    expect(Object.keys(cfg.components)).toContain('Grid');
    const roundtrip = toScreenData(toPuckData(screen), registry);
    expect(validateScreen(roundtrip, registry)).toEqual([]);
    expect(roundtrip.root.props.title).toBe('案内');
  });

  it('新規画面名のルールを検証する', () => {
    expect(isValidNewName('notice-1')).toBe(true);
    expect(isValidNewName('BadName')).toBe(false);
    expect(isValidNewName('bad--name')).toBe(false);
    expect(isValidNewName('trailing-')).toBe(false);
  });
});
