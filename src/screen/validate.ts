// 画面のデータを確かめる（描く前・GUI で保存するとき・CI のテストで使う）
// 部品の一覧に無い部品・決めた項目の外の値・知らない項目は、すべて誤りにする（何でも書ける形にしない）
import { SCHEMA_VERSION, type Field, type Registry } from './types.js';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_DEPTH = 6;
const MAX_NODES = 300;

export function validateScreen(data: unknown, registry: Registry): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  let nodes = 0;

  const checkField = (path: string, f: Field, v: unknown, depth: number) => {
    switch (f.type) {
      case 'text':
      case 'textarea': {
        if (typeof v !== 'string') return errors.push(`${path}: 文字で書いてください`);
        const max = f.maxLength ?? 200;
        if (v.length > max) errors.push(`${path}: ${max}文字までです`);
        return;
      }
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v)) return errors.push(`${path}: 数で書いてください`);
        if (f.min !== undefined && v < f.min) errors.push(`${path}: ${f.min} 以上にしてください`);
        if (f.max !== undefined && v > f.max) errors.push(`${path}: ${f.max} 以下にしてください`);
        return;
      case 'select':
      case 'radio':
        if (typeof v !== 'string' || !f.options.some((o) => o.value === v)) errors.push(`${path}: 選べる値ではありません（${JSON.stringify(v)}）`);
        return;
      case 'array': {
        if (!Array.isArray(v)) return errors.push(`${path}: 並び（配列）で書いてください`);
        if (f.min !== undefined && v.length < f.min) errors.push(`${path}: ${f.min}つ以上にしてください`);
        if (f.max !== undefined && v.length > f.max) errors.push(`${path}: ${f.max}つまでです`);
        v.forEach((item, i) => checkProps(`${path}[${i}]`, f.arrayFields, item, depth, false));
        return;
      }
      case 'slot':
        if (!Array.isArray(v)) return errors.push(`${path}: 部品の並び（配列）で書いてください`);
        v.forEach((n, i) => checkNode(`${path}[${i}]`, n, depth + 1, f.allow));
        return;
    }
  };

  // 項目の過不足を確かめる（知らない項目は誤り。足りない項目も誤り）
  const checkProps = (path: string, fields: Record<string, Field>, props: unknown, depth: number, withId: boolean) => {
    if (!isObj(props)) return errors.push(`${path}: 項目の組（オブジェクト）で書いてください`);
    for (const k of Object.keys(props)) {
      if (withId && k === 'id') continue;
      if (!(k in fields)) errors.push(`${path}.${k}: 知らない項目です`);
    }
    for (const [k, f] of Object.entries(fields)) {
      if (!(k in props)) {
        if (!f.optional) errors.push(`${path}.${k}: 項目がありません`);
        continue;
      }
      checkField(`${path}.${k}`, f, props[k], depth);
    }
  };

  const checkNode = (path: string, n: unknown, depth: number, allow?: string[]) => {
    if (++nodes > MAX_NODES) {
      if (nodes === MAX_NODES + 1) errors.push(`部品が多すぎます（${MAX_NODES}まで）`);
      return;
    }
    if (depth > MAX_DEPTH) return errors.push(`${path}: 入れ子が深すぎます（${MAX_DEPTH}段まで）`);
    if (!isObj(n)) return errors.push(`${path}: 部品は { type, props } で書いてください`);
    const extra = Object.keys(n).filter((k) => k !== 'type' && k !== 'props');
    if (extra.length) errors.push(`${path}: 知らない項目です（${extra.join('、')}）`);
    const type = n.type;
    if (typeof type !== 'string' || !Object.hasOwn(registry, type)) return errors.push(`${path}: 部品の一覧に無い部品です（${JSON.stringify(type)}）`);
    if (allow && !allow.includes(type)) errors.push(`${path}: ここには「${registry[type]!.label}」を入れられません`);
    const props = n.props;
    const p = `${path}(${type})`;
    if (!isObj(props)) return errors.push(`${p}: props がありません`);
    const id = props.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) errors.push(`${p}.id: 英数字・-・_ の64文字までで書いてください`);
    else if (ids.has(id)) errors.push(`${p}.id: 「${id}」がほかの部品と重なっています`);
    else ids.add(id);
    const def = registry[type]!;
    const before = errors.length;
    checkProps(p, def.fields, props, depth, true);
    // 項目の形が合っているときだけ、項目どうしの決まりを見る
    if (errors.length === before && def.check) for (const e of def.check(props)) errors.push(`${p}: ${e}`);
  };

  if (!isObj(data)) return ['画面のデータは { root, content } で書いてください'];
  const extra = Object.keys(data).filter((k) => k !== 'root' && k !== 'content');
  if (extra.length) errors.push(`知らない項目です（${extra.join('、')}）`);
  const root = data.root;
  if (!isObj(root) || !isObj(root.props)) errors.push('root.props がありません');
  else {
    const rp = root.props;
    const rextra = Object.keys(root).filter((k) => k !== 'props');
    if (rextra.length) errors.push(`root: 知らない項目です（${rextra.join('、')}）`);
    if (rp.schemaVersion !== SCHEMA_VERSION) errors.push(`root.props.schemaVersion: 今の版は ${SCHEMA_VERSION} です（${JSON.stringify(rp.schemaVersion)}）`);
    checkField('root.props.title', { type: 'text', maxLength: 100 }, rp.title, 0);
    const rk = Object.keys(rp).filter((k) => k !== 'schemaVersion' && k !== 'title');
    if (rk.length) errors.push(`root.props: 知らない項目です（${rk.join('、')}）`);
  }
  if (!Array.isArray(data.content)) errors.push('content がありません');
  else data.content.forEach((n, i) => checkNode(`content[${i}]`, n, 1));
  return errors;
}
