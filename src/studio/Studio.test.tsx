// 一覧が読めなかったとき「画面を開いています…」のまま止まらず、理由と「再読み込み」を出す
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createRegistry } from '../screen/components.js';
import type { Catalog } from '../screen/types.js';
import { BackendError, type Backend } from './backend.js';

// Puck（@dnd-kit）が読み込み時に使うが jsdom には無い
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
const { Studio } = await import('./Studio.js');

const catalog: Catalog = { datasets: {}, metrics: {}, actions: {}, conditions: { always: { label: '常に表示', test: () => true } } };
const registry = createRegistry(catalog, {}, { defaultLinkTo: '#/' });

describe('Studio', () => {
  it('一覧が読めないと理由と「再読み込み」を出し、押すと読み直す', async () => {
    const list = vi
      .fn<Backend['list']>()
      .mockRejectedValueOnce(new BackendError('サーバーが断りました（502）', 502))
      .mockRejectedValueOnce(new BackendError('サーバーにつながりませんでした（Failed to fetch）', 0));
    const backend: Backend = {
      mode: 'server',
      who: 'dev@example.com',
      list,
      load: vi.fn(),
      loadDraft: vi.fn(),
      saveDraft: vi.fn(),
      discardDraft: vi.fn(),
      createScreen: vi.fn(),
    };
    render(<Studio registry={registry} screens={{}} backend={backend} wrapPreview={(_, c) => c} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('画面の一覧を読めませんでした: サーバーが断りました（502）');
    expect(screen.queryByText('画面を開いています…')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('alert')).toHaveTextContent('サーバーにつながりませんでした');
  });
});
