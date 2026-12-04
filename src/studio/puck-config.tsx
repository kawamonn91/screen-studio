// 部品の一覧（screen/ の Registry）を、Puck（GUI の編集器）の設定に写す。部品と描き方は本番の画面と同じものを使う
// - 項目の形は Puck の Field と同じなので、ほぼそのまま渡す（文字数の上限など Puck に無いものは、保存のときの確かめ〔validateScreen〕で見る）
// - 表示の条件で隠れる部品は、編集画面では「隠れています」と出す（どこにあるか分かるように）
import type { ComponentConfig, Config, Data, Field as PuckField } from '@puckeditor/core';
import type { ComponentType } from 'react';
import { useScreen } from '../screen/context.js';
import { SCHEMA_VERSION, type ComponentDef, type Field, type Registry, type RenderProps, type ScreenData, type ScreenNode } from '../screen/types.js';

export function toPuckField(f: Field): PuckField {
  switch (f.type) {
    case 'text':
    case 'textarea':
      return { type: f.type, label: f.label };
    case 'number':
      return { type: 'number', label: f.label, min: f.min, max: f.max };
    case 'select':
    case 'radio':
      return { type: f.type, label: f.label, options: f.options };
    case 'array':
      return {
        type: 'array',
        label: f.label,
        min: f.min,
        max: f.max,
        defaultItemProps: f.defaultItemProps,
        arrayFields: Object.fromEntries(Object.entries(f.arrayFields).map(([k, v]) => [k, toPuckField(v)])),
        getItemSummary: (item: Record<string, unknown>, i?: number) => {
          const s = Object.values(item).find((v) => typeof v === 'string' && v !== '');
          return typeof s === 'string' ? s : `${(i ?? 0) + 1}つ目`;
        },
      };
    case 'slot':
      return { type: 'slot', label: f.label, allow: f.allow };
  }
}

function Shown({ def, props }: { def: ComponentDef; props: RenderProps }) {
  const api = useScreen();
  const cond = typeof props.visibleWhen === 'string' ? props.visibleWhen : 'always';
  if (!api.test(cond)) {
    const label = api.catalog.conditions[cond]?.label ?? cond;
    return <div className="studio-hidden">「{def.label}」は、表示の条件（{label}）で、いまの試し用のデータでは隠れています</div>;
  }
  const C = def.render as ComponentType<RenderProps>;
  return <C {...props} />;
}

export function toPuckConfig(registry: Registry): Config {
  const components: Record<string, ComponentConfig> = {};
  const categories: Record<string, { title: string; components: string[] }> = {};
  for (const [type, def] of Object.entries(registry)) {
    components[type] = {
      label: def.label,
      fields: Object.fromEntries(Object.entries(def.fields).map(([k, f]) => [k, toPuckField(f)])),
      defaultProps: def.defaultProps,
      render: (props: RenderProps) => <Shown def={def} props={props} />,
    } as ComponentConfig;
    (categories[def.category] ??= { title: def.category, components: [] }).components.push(type);
  }
  return {
    components,
    categories,
    root: {
      fields: { title: { type: 'text', label: '画面の名前' } },
      defaultProps: { title: '' },
    },
  } as Config;
}

// Puck のデータから、画面のデータ（web/screens/*.json の形）だけを取り出す。Puck が足す項目（readOnly など）と、知らない部品の項目は落とさず
// そのまま残し、保存の前の確かめ（validateScreen）で誤りにする
export function toScreenData(data: Data, registry: Registry): ScreenData {
  const node = (n: { type: unknown; props: Record<string, unknown> }): ScreenNode => {
    const def = typeof n.type === 'string' ? registry[n.type] : undefined;
    const props: Record<string, unknown> = { ...n.props };
    if (def) {
      for (const [k, f] of Object.entries(def.fields)) {
        if (f.type === 'slot' && Array.isArray(props[k])) props[k] = (props[k] as { type: unknown; props: Record<string, unknown> }[]).map(node);
      }
    }
    return { type: String(n.type), props: props as ScreenNode['props'] };
  };
  const rootProps = (data.root?.props ?? {}) as Record<string, unknown>;
  return {
    root: { props: { title: typeof rootProps.title === 'string' ? rootProps.title : '', schemaVersion: SCHEMA_VERSION } },
    content: (data.content ?? []).map((n) => node(n as unknown as { type: unknown; props: Record<string, unknown> })),
  };
}

// 画面のデータを Puck に渡す（形は同じ）
export const toPuckData = (s: ScreenData): Data => s as unknown as Data;
