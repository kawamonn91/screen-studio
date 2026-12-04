// 下書き（画面ごとに1つ。開発者2人で共有）。$STUDIO_DATA_DIR/drafts/<画面>.json に置く
// 書き込みは一時ファイルに書いてから名前を変える（途中で止まっても壊れた下書きを残さない）
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

export const NAME_RE = /^[a-z0-9-]{1,40}$/;
// 新しい画面の名前の決まり: 英小文字で始め、英小文字・数字・ハイフンだけ（末尾の - と -- は不可、40文字まで）
export const NEW_NAME_RE = /^[a-z](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const isValidNewName = (name: string): boolean => NEW_NAME_RE.test(name) && !name.includes('--');

export interface Draft {
  data: unknown;
  // 直し始めたときの main のファイルの sha（PR にするとき、main が変わっていないかを見る。新しい画面は空文字）
  baseSha: string;
  isNew?: boolean;
  savedAt: string;
  savedBy: string;
}

export class DraftStore {
  constructor(private readonly dir: string) {
    mkdirSync(join(dir, 'drafts'), { recursive: true, mode: 0o700 });
  }

  private file(name: string) {
    if (!NAME_RE.test(name)) throw new Error('画面の名前の形が違います');
    return join(this.dir, 'drafts', `${name}.json`);
  }

  list(): string[] {
    try {
      return readdirSync(join(this.dir, 'drafts'))
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -5))
        .filter((n) => NAME_RE.test(n))
        .sort();
    } catch {
      return [];
    }
  }

  get(name: string): Draft | null {
    try {
      const d = JSON.parse(readFileSync(this.file(name), 'utf-8')) as Draft;
      return d && typeof d.savedAt === 'string' && typeof d.baseSha === 'string' ? d : null;
    } catch {
      return null;
    }
  }

  put(name: string, d: Draft): void {
    const f = this.file(name);
    const tmp = `${f}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(d), { mode: 0o600 });
      renameSync(tmp, f);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
  }

  remove(name: string): void {
    rmSync(this.file(name), { force: true });
  }

  // 操作の記録（いつ・だれが・何をしたか）。画面の中身は書かない
  log(email: string, action: string, detail = ''): void {
    appendFileSync(join(this.dir, 'studio.log'), `${new Date().toISOString()}\t${email}\t${action}\t${detail}\n`, { mode: 0o600 });
  }
}
