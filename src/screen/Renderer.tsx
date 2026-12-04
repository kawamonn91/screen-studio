// 画面のデータと部品の一覧から、画面を描く（本番の画面も GUI のプレビューも、これと同じ部品で描く）
// 描く前にデータを確かめ、誤りがあれば描かずに知らせる
import { useMemo, type ComponentType } from 'react';
import { useScreen } from './context.js';
import type { Field, Registry, RenderProps, ScreenData, ScreenNode, SlotComponent } from './types.js';
import { validateScreen } from './validate.js';

function NodeView({ node, registry }: { node: ScreenNode; registry: Registry }) {
  const api = useScreen();
  const def = registry[node.type];
  // slot の項目は、中身を描く部品に置き換える（Puck と同じ渡し方）
  const props = useMemo(() => {
    if (!def) return null;
    const out: RenderProps = { ...node.props };
    for (const [k, f] of Object.entries(def.fields) as [string, Field][]) {
      if (f.type !== 'slot') continue;
      const children = (Array.isArray(node.props[k]) ? node.props[k] : []) as ScreenNode[];
      const Slot: SlotComponent = () => <NodeList nodes={children} registry={registry} />;
      out[k] = Slot;
    }
    return out;
  }, [def, node, registry]);
  if (!def || !props) return null;
  if (!api.test(typeof node.props.visibleWhen === 'string' ? node.props.visibleWhen : 'always')) return null;
  const C = def.render as ComponentType<RenderProps>;
  return <C {...props} />;
}

function NodeList({ nodes, registry }: { nodes: ScreenNode[]; registry: Registry }) {
  return (
    <>
      {nodes.map((n) => (
        <NodeView key={n.props.id} node={n} registry={registry} />
      ))}
    </>
  );
}

export function Renderer({ data, registry }: { data: unknown; registry: Registry }) {
  const errors = useMemo(() => validateScreen(data, registry), [data, registry]);
  if (errors.length) {
    return (
      <div className="s-invalid" role="alert">
        <p>画面のデータに誤りがあるので、描けません。</p>
        <ul>
          {errors.slice(0, 20).map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      </div>
    );
  }
  const d = data as ScreenData;
  return (
    <div className="s-screen">
      <NodeList nodes={d.content} registry={registry} />
    </div>
  );
}
