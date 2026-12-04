// 編集中の画面の下書き（このブラウザの localStorage にだけ置く）
import type { ScreenData } from '../screen/types.js';
import { DEFAULT_STUDIO_UI_BRAND } from './brand.js';

export interface Draft {
  savedAt: string;
  data: ScreenData;
}

export interface DraftStorage {
  listDraftNames(storage?: Storage): string[];
  loadDraft(screen: string, storage?: Storage): Draft | null;
  saveDraft(screen: string, data: ScreenData, now?: Date, storage?: Storage): Draft;
  discardDraft(screen: string, storage?: Storage): void;
}

export function createDraftStorage(prefix: string = DEFAULT_STUDIO_UI_BRAND.storagePrefix): DraftStorage {
  const key = (screen: string) => `${prefix}${screen}`;
  return {
    listDraftNames(storage: Storage = localStorage): string[] {
      const names: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(prefix)) names.push(k.slice(prefix.length));
      }
      return names.sort();
    },
    loadDraft(screen: string, storage: Storage = localStorage): Draft | null {
      try {
        const raw = storage.getItem(key(screen));
        if (!raw) return null;
        const d = JSON.parse(raw) as Draft;
        return d && typeof d.savedAt === 'string' && d.data ? d : null;
      } catch {
        return null;
      }
    },
    saveDraft(screen: string, data: ScreenData, now = new Date(), storage: Storage = localStorage): Draft {
      const d: Draft = { savedAt: now.toISOString(), data };
      storage.setItem(key(screen), JSON.stringify(d));
      return d;
    },
    discardDraft(screen: string, storage: Storage = localStorage): void {
      storage.removeItem(key(screen));
    },
  };
}

// web/screens/<名前>.json にそのまま置ける形（2つずつ字下げ・最後に改行）
export const toFileText = (data: ScreenData): string => `${JSON.stringify(data, null, 2)}\n`;
