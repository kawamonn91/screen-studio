// 画面のデータを確かめる（描く前・GUI で保存するとき・CI のテストで使う）
// 部品の一覧に無い部品・決めた項目の外の値・知らない項目は、すべて誤りにする（何でも書ける形にしない）
import { SCHEMA_VERSION, type Field, type Registry } from './types.js';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_DEPTH = 6;
const MAX_NODES = 300;
const MAX_ERRORS = 100;

export function validateScreen(data: unknown, registry: Registry): string[] {
  const errors: string[] = [];
  const pushErr = (msg: string) => {
    if (errors.length < MAX_ERRORS) errors.push(msg);
  };
  const ids = new Set<string>();
  let nodes = 0;

  const checkField = (path: string, f: Field, v: unknown, depth: number) => {
    if (errors.length >= MAX_ERRORS) return;
    switch (f.type) {
      case 'text':
      case 'textarea': {
        if (typeof v !== 'string') return pushErr(`${path}: 文字で書いてください`);
        const max = f.maxLength ?? 200;
        if (v.length > max) pushErr(`${path}: ${max}文字までです`);
        return;
      }
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v)) return pushErr(`${path}: 数で書いてください`);
        if (f.min !== undefined && v < f.min) pushErr(`${path}: ${f.min} 以上にしてください`);
        if (f.max !== undefined && v > f.max) pushErr(`${path}: ${f.max} 以下にしてください`);
        return;
      case 'select':
      case 'radio':
        if (typeof v !== 'string' || !f.options.some((o) => o.value === v)) pushErr(`${path}: 選べる値ではありません（${JSON.stringify(v)}）`);
        return;
      case 'array': {
        if (!Array.isArray(v)) return pushErr(`${path}: 並び（配列）で書いてください`);
        if (f.min !== undefined && v.length < f.min) pushErr(`${path}: ${f.min}つ以上にしてください`);
        if (f.max !== undefined && v.length > f.max) pushErr(`${path}: ${f.max}つまでです`);
        const limit = f.max !== undefined ? Math.min(v.length, f.max) : v.length;
        for (let i = 0; i < limit && errors.length < MAX_ERRORS; i++) {
          checkProps(`${path}[${i}]`, f.arrayFields, v[i], depth, false);
        }
        return;
      }
      case 'slot':
        if (!Array.isArray(v)) return pushErr(`${path}: 部品の並び（配列）で書いてください`);
        for (let i = 0; i < v.length && errors.length < MAX_ERRORS; i++) {
          checkNode(`${path}[${i}]`, v[i], depth + 1, f.allow);
        }
        return;
    }
  };

  // 項目の過不足を確かめる（知らない項目は誤り。足りない項目も誤り）
  const checkProps = (path: string, fields: Record<string, Field>, props: unknown, depth: number, withId: boolean) => {
    if (errors.length >= MAX_ERRORS) return;
    if (!isObj(props)) return pushErr(`${path}: 項目の組（オブジェクト）で書いてください`);
    for (const k of Object.keys(props)) {
      if (withId && k === 'id') continue;
      if (!Object.hasOwn(fields, k)) pushErr(`${path}.${k}: 知らない項目です`);
    }
    for (const [k, f] of Object.entries(fields)) {
      if (!Object.hasOwn(props, k)) {
        if (!f.optional) pushErr(`${path}.${k}: 項目がありません`);
        continue;
      }
      checkField(`${path}.${k}`, f, props[k], depth);
    }
  };

  const checkNode = (path: string, n: unknown, depth: number, allow?: string[]) => {
    if (errors.length >= MAX_ERRORS) return;
    if (++nodes > MAX_NODES) {
      if (nodes === MAX_NODES + 1) pushErr(`部品が多すぎます（${MAX_NODES}まで）`);
      return;
    }
    if (depth > MAX_DEPTH) return pushErr(`${path}: 入れ子が深すぎます（${MAX_DEPTH}段まで）`);
    if (!isObj(n)) return pushErr(`${path}: 部品は { type, props } で書いてください`);
    const extra = Object.keys(n).filter((k) => k !== 'type' && k !== 'props');
    if (extra.length) pushErr(`${path}: 知らない項目です（${extra.join('、')}）`);
    const type = n.type;
    if (typeof type !== 'string' || !Object.hasOwn(registry, type)) return pushErr(`${path}: 部品の一覧に無い部品です（${JSON.stringify(type)}）`);
    if (allow && !allow.includes(type)) pushErr(`${path}: ここには「${registry[type]!.label}」を入れられません`);
    const props = n.props;
    const p = `${path}(${type})`;
    if (!isObj(props)) return pushErr(`${p}: props がありません`);
    const id = props.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) pushErr(`${p}.id: 英数字・-・_ の64文字までで書いてください`);
    else if (ids.has(id)) pushErr(`${p}.id: 「${id}」がほかの部品と重なっています`);
    else ids.add(id);
    const def = registry[type]!;
    const before = errors.length;
    checkProps(p, def.fields, props, depth, true);
    // 項目の形が合っているときだけ、項目どうしの決まりを見る
    if (errors.length === before && def.check) for (const e of def.check(props)) pushErr(`${p}: ${e}`);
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
