// 画面のデータ（JSON）から渡ってくる値（unknown）を、決まった型に直す小さな関数
// 各部品のファイルに同じものを書き写していたのをまとめた

// 文字ならそのまま、ほかは def（空文字もそのまま返す）
export const str = (v: unknown, def = ''): string => (typeof v === 'string' ? v : def);

// 空でない文字ならそのまま、ほかは def（空文字も def にする）
export const filledStr = (v: unknown, def = ''): string => (typeof v === 'string' && v ? v : def);

// 有限の数ならそのまま、ほかは def
export const num = (v: unknown, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : def);

// 配列ならそのまま、ほかは空の配列
export const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
