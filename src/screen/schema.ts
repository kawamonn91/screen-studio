// 画面のデータの形を JSON Schema にする（エディターの補完と、ほかの道具での確かめ用）
// 正は validateScreen（部品ごとの決まりも見る）。この JSON Schema は部品の一覧から作り、テストで今の部品の一覧と同じかを確かめる
import { SCHEMA_VERSION, type Field, type Registry } from './types.js';

type Json = Record<string, unknown>;

function fieldSchema(f: Field): Json {
  const title = f.label ? { title: f.label } : {};
  switch (f.type) {
    case 'text':
    case 'textarea':
      return { ...title, type: 'string', maxLength: f.maxLength ?? 200 };
    case 'number':
      return {
        ...title,
        type: 'number',
        ...(f.min !== undefined ? { minimum: f.min } : {}),
        ...(f.max !== undefined ? { maximum: f.max } : {}),
      };
    case 'select':
    case 'radio':
      return { ...title, enum: f.options.map((o) => o.value) };
    case 'array':
      return {
        ...title,
        type: 'array',
        ...(f.min !== undefined ? { minItems: f.min } : {}),
        ...(f.max !== undefined ? { maxItems: f.max } : {}),
        items: propsSchema(f.arrayFields, false),
      };
    case 'slot':
      return {
        ...title,
        type: 'array',
        items: f.allow ? { anyOf: f.allow.map((t) => ({ $ref: `#/$defs/${t}` })) } : { $ref: '#/$defs/node' },
      };
  }
}

function propsSchema(fields: Record<string, Field>, withId: boolean): Json {
  const properties: Json = withId ? { id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' } } : {};
  const required: string[] = withId ? ['id'] : [];
  for (const [k, f] of Object.entries(fields)) {
    properties[k] = fieldSchema(f);
    if (!f.optional) required.push(k);
  }
  return { type: 'object', additionalProperties: false, required, properties };
}

export function screenJsonSchema(registry: Registry, idOrigin = 'https://example.com'): Json {
  const origin = idOrigin.replace(/\/+$/, '');
  const defs: Json = {};
  for (const [type, def] of Object.entries(registry)) {
    defs[type] = {
      title: def.label,
      type: 'object',
      additionalProperties: false,
      required: ['type', 'props'],
      properties: { type: { const: type }, props: propsSchema(def.fields, true) },
    };
  }
  defs.node = { anyOf: Object.keys(registry).map((t) => ({ $ref: `#/$defs/${t}` })) };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `${origin}/screen.schema.v${SCHEMA_VERSION}.json`,
    title: '画面のデータ（GUI で作る。手で書くときもこの形）',
    type: 'object',
    additionalProperties: false,
    required: ['root', 'content'],
    properties: {
      root: {
        type: 'object',
        additionalProperties: false,
        required: ['props'],
        properties: {
          props: {
            type: 'object',
            additionalProperties: false,
            required: ['title', 'schemaVersion'],
            properties: { title: { type: 'string', maxLength: 100 }, schemaVersion: { const: SCHEMA_VERSION } },
          },
        },
      },
      content: { type: 'array', items: { $ref: '#/$defs/node' } },
    },
    $defs: defs,
  };
}
