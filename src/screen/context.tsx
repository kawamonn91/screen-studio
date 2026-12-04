// 画面を描くときに、部品がデータと動きを受け取る所（React の context）。描く仕組み（Renderer）と GUI の編集器の両方で使う
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { ActionDef, Catalog, Row, ScreenState } from './types.js';

export interface ScreenApi {
  catalog: Catalog;
  state: ScreenState;
  run: (actionId: string) => void;
  setFilter: (dataset: string, field: string, value: string) => void;
  clearFilter: (dataset: string) => void;
  // 表示の条件（未知の条件は「出さない」にする）
  test: (conditionId: string) => boolean;
}

const Ctx = createContext<ScreenApi | null>(null);

export function useScreen(): ScreenApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('ScreenProvider の中で使ってください');
  return v;
}

// 絞り込みを当てた行
export function filteredRows(api: ScreenApi, dataset: string): Row[] {
  const rows = api.state.rows[dataset] ?? [];
  const f = api.state.filters[dataset];
  if (!f) return rows;
  const entries = Object.entries(f);
  return rows.filter((r) => entries.every(([k, v]) => String(r[k] ?? '') === v));
}

export interface ScreenProviderProps {
  catalog: Catalog;
  rows: Record<string, Row[]>;
  metrics: Record<string, number>;
  user: { role: string } | null;
  // ほかの画面に移る（アプリが決める。無ければ何もしない）
  onNavigate?: (to: string) => void;
  children: ReactNode;
}

export function ScreenProvider({ catalog, rows, metrics, user, onNavigate, children }: ScreenProviderProps) {
  const [filters, setFilters] = useState<Record<string, Record<string, string>>>({});

  const setFilter = useCallback((dataset: string, field: string, value: string) => {
    setFilters((cur) => {
      const next = { ...(cur[dataset] ?? {}) };
      if (value === '') delete next[field];
      else next[field] = value;
      return { ...cur, [dataset]: next };
    });
  }, []);
  const clearFilter = useCallback((dataset: string) => setFilters((cur) => ({ ...cur, [dataset]: {} })), []);

  const state = useMemo<ScreenState>(() => ({ rows, metrics, user, filters }), [rows, metrics, user, filters]);

  const run = useCallback(
    (actionId: string) => {
      const a: ActionDef | undefined = catalog.actions[actionId];
      if (!a) return;
      switch (a.kind) {
        case 'filter':
          setFilters((cur) => ({ ...cur, [a.dataset]: { [a.field]: a.value } }));
          return;
        case 'clearFilter':
          clearFilter(a.dataset);
          return;
        case 'navigate':
          onNavigate?.(a.to);
          return;
        case 'none':
          return;
      }
    },
    [catalog, clearFilter, onNavigate],
  );

  const test = useCallback(
    (id: string) => {
      if (id === '' || id === 'always') return true;
      const c = catalog.conditions[id];
      return c ? c.test(state) : false;
    },
    [catalog, state],
  );

  const api = useMemo<ScreenApi>(() => ({ catalog, state, run, setFilter, clearFilter, test }), [catalog, state, run, setFilter, clearFilter, test]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
