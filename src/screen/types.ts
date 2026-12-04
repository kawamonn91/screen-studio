// 画面をデータで定義する仕組みの型
// この screen/ フォルダは、個別のアプリに頼らない。固有の業務語彙を持ち込まない
// - 画面のデータは Puck（GUI の編集器）の Data と同じ形: { root: { props }, content: [{ type, props: { id, … } }] }
// - 部品の設定の項目（fields）も Puck の Field と同じ形の一部だけを使う（text・textarea・number・select・radio・array・slot）
import type { ComponentType, ReactNode } from 'react';

// 画面のデータの形の版。形を変えたら上げ、古い版のデータを直す（screen.schema.json も作り直す）
export const SCHEMA_VERSION = 1;

export interface ScreenNode {
  type: string;
  props: { id: string } & Record<string, unknown>;
}

export interface ScreenData {
  root: { props: { title: string; schemaVersion: number } };
  content: ScreenNode[];
}

export interface Option {
  label: string;
  value: string;
}

interface BaseField {
  label?: string;
  // 省ける項目（あとから足した見た目設定など。省かれたときは部品側の既定値を使う）
  optional?: true;
}
export interface TextField extends BaseField {
  type: 'text' | 'textarea';
  // 文字数の上限（既定 200）
  maxLength?: number;
}
export interface NumberField extends BaseField {
  type: 'number';
  min?: number;
  max?: number;
}
export interface SelectField extends BaseField {
  type: 'select' | 'radio';
  options: Option[];
}
export interface ArrayField extends BaseField {
  type: 'array';
  arrayFields: Record<string, Field>;
  defaultItemProps?: Record<string, unknown>;
  min?: number;
  max?: number;
}
export interface SlotField extends BaseField {
  type: 'slot';
  // 入れてよい部品（無ければ、すべて）
  allow?: string[];
}
export type Field = TextField | NumberField | SelectField | ArrayField | SlotField;

// 部品を描くときに渡すもの。slot の項目は、中身を描く部品（Puck と同じ）に置き換えて渡す
export type SlotComponent = ComponentType<Record<string, never>>;
export type RenderProps = Record<string, unknown> & { id: string };

export interface ComponentDef {
  label: string;
  // GUI の部品の一覧での分類（例: 「並べ方」「文字」「データ」）
  category: string;
  fields: Record<string, Field>;
  defaultProps: Record<string, unknown>;
  render: (props: RenderProps) => ReactNode;
  // 項目どうしの決まり（例: 表の列は、選んだデータにある項目だけ）。誤りの文を返す
  check?: (props: Record<string, unknown>) => string[];
}

export type Registry = Record<string, ComponentDef>;

// ---- アプリが渡すもの（部品は API を直接呼ばず、これを通してデータと動きを受け取る）----

// データの項目の出し方
export type FieldFormat =
  | { kind: 'text' }
  | { kind: 'number'; unit?: string }
  | { kind: 'date' }
  // 決まった値を、名前と色で出す（例: 状態）
  | { kind: 'badge'; values: Record<string, { label: string; tone: Tone }> };

export type Tone = 'danger' | 'warning' | 'ok' | 'info' | 'neutral';

export interface DatasetInfo {
  label: string;
  fields: Record<string, { label: string; format: FieldFormat }>;
}

// アプリのデータの目録（GUI の選択肢と、データの確かめに使う。中身の行は含まない）
export interface Catalog {
  datasets: Record<string, DatasetInfo>;
  metrics: Record<string, { label: string }>;
  // 押したときの動き（決めた一覧から選ぶ）
  actions: Record<string, ActionDef>;
  // 表示の条件（決めた一覧から選ぶ。見た目だけ。権限は API が確かめる）
  conditions: Record<string, { label: string; test: (ctx: ScreenState) => boolean }>;
}

export type Row = Record<string, string | number | null>;

export type ActionDef =
  | { label: string; kind: 'none' }
  // 同じ画面のデータを、項目の値で絞り込む
  | { label: string; kind: 'filter'; dataset: string; field: string; value: string }
  // 絞り込みを外す
  | { label: string; kind: 'clearFilter'; dataset: string }
  // ほかの画面に移る
  | { label: string; kind: 'navigate'; to: string };

// 画面を描くときの今の状態（データの中身・利用者・絞り込み）
export interface ScreenState {
  rows: Record<string, Row[]>;
  metrics: Record<string, number>;
  user: { role: string } | null;
  filters: Record<string, Record<string, string>>;
}
