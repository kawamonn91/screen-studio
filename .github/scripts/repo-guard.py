#!/usr/bin/env python3
"""AI 向けドキュメントに書いていた規約を CI で機械検証する汎用ガード。

主なチェック項目:
  --check-actions-sha          .github/workflows/*.yml の uses: が 40 桁コミット SHA で固定されているか
  --check-secrets              秘密鍵・API トークン・.env ファイルの誤コミットを禁止
  --public-repo                公開リポジトリ向けに追加で CGNAT(100.64.0.0/10) 等を禁止
  --check-gitignore-anchored   ルート .gitignore のユーザーデータ除外が先頭 / でアンカーされているか
  --check-migrations-immutable DIR  PR 差分で既存マイグレーションの変更・削除を禁止
  --require-rollback DIR       追加されたマイグレーションに対応する rollback/*.down.sql を必須化
  --check-agents-max-chars N   AGENTS.md / CLAUDE.md の文字数上限を強制
  --check-exec PATH            指定ファイルが git index 上で実行可能(100755)か確認
  --self-test                  このスクリプト自身の単体テストを実行
"""
import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

SHA_RE = re.compile(r'^[0-9a-f]{40}$')
USES_RE = re.compile(r'^\s*(?:-\s*)?uses:\s*["\']?([^"\'\s#]+)["\']?')

# 誤検知を抑えつつ明確な秘密情報を検知するパターン
SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ('秘密鍵ヘッダ', re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----')),
    ('GitHub トークン', re.compile(r'\b(?:ghp_[A-Za-z0-9]{36}|gho_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b')),
    ('Anthropic API キー', re.compile(r'\bsk-ant-[A-Za-z0-9_-]{20,}\b')),
    ('AWS アクセスキー', re.compile(r'\bAKIA[0-9A-Z]{16}\b')),
    ('Google API キー', re.compile(r'\bAIza[0-9A-Za-z\-_]{35}\b')),
    ('Resend API キー', re.compile(r'\bre_[A-Za-z0-9_]{20,}\b')),
    ('Stripe 本番キー', re.compile(r'\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b')),
    (
        'PostgreSQL 認証情報付き接続 URL',
        re.compile(r'postgres(?:ql)?://[^/\s:@]+:(?![${…<*])[^/\s@${}]+@(?!(?:127\.0\.0\.1|localhost|db|postgres|host)(?:[:/\s]|$))[^/\s:@$]+'),
    ),
]

# 公開リポジトリ向けの追加パターン（汎用的なネットワーク識別子のみ）
PUBLIC_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        'CGNAT / VPN 帯 IP (100.64.0.0/10)',
        re.compile(r'(?<![\d.])100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}(?![\d.])'),
    ),
    (
        'Cloudflare Tunnel トークン風 Base64',
        re.compile(r'\beyJhIjoi[A-Za-z0-9+/=_-]{40,}'),
    ),
]

ALLOWED_ENV_NAMES = {
    '.env.example',
    '.env.sample',
    '.env.template',
    '.env.test',
    '.env.ci',
    '.env.dist',
}

BINARY_EXTS = {
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.tar',
    '.tgz', '.jar', '.apk', '.aab', '.jks', '.keystore', '.so', '.dll', '.exe',
    '.woff', '.woff2', '.ttf', '.otf', '.mp4', '.mp3', '.wav', '.sqlite', '.db',
}


def git_ls_files(root: Path) -> list[str]:
    out = subprocess.check_output(['git', '-C', str(root), 'ls-files'], text=True, encoding='utf-8')
    return [line for line in out.splitlines() if line]


def check_actions_sha(root: Path) -> list[str]:
    problems: list[str] = []
    wf_dir = root / '.github' / 'workflows'
    if not wf_dir.is_dir():
        return problems
    for wf in sorted(wf_dir.iterdir()):
        if wf.suffix not in ('.yml', '.yaml') or not wf.is_file():
            continue
        for lineno, line in enumerate(wf.read_text(encoding='utf-8').splitlines(), 1):
            stripped = line.strip()
            if stripped.startswith('#'):
                continue
            m = USES_RE.match(line)
            if not m:
                continue
            ref = m.group(1)
            if ref.startswith('./') or ref.startswith('docker://'):
                continue
            if '@' not in ref:
                problems.append(f'{wf.relative_to(root)}:{lineno}: uses にバージョン/SHA がありません ({ref})')
                continue
            _, ver = ref.rsplit('@', 1)
            if not SHA_RE.match(ver):
                problems.append(
                    f'{wf.relative_to(root)}:{lineno}: GitHub Actions は 40 桁コミット SHA で固定してください ({ref})'
                )
    return problems


def check_secrets(root: Path, files: list[str], public_repo: bool) -> list[str]:
    problems: list[str] = []
    patterns = list(SECRET_PATTERNS) + (list(PUBLIC_PATTERNS) if public_repo else [])
    for rel in files:
        name = Path(rel).name
        if (name == '.env' or name.startswith('.env.')) and name not in ALLOWED_ENV_NAMES:
            problems.append(f'{rel}: .env ファイルはコミットしないでください（見本は .env.example にする）')
            continue
        if Path(rel).suffix.lower() in BINARY_EXTS:
            continue
        if rel.replace('\\', '/') == '.github/scripts/repo-guard.py':
            continue
        fp = root / rel
        if not fp.is_file() or fp.is_symlink():
            continue
        try:
            content = fp.read_text(encoding='utf-8')
        except UnicodeDecodeError:
            continue
        for lineno, line in enumerate(content.splitlines(), 1):
            if 'guard:ignore' in line:
                continue
            for label, pat in patterns:
                if pat.search(line):
                    problems.append(f'{rel}:{lineno}: {label} が含まれています（ダミー値なら行末に guard:ignore）')
    return problems


def check_gitignore_anchored(root: Path) -> list[str]:
    problems: list[str] = []
    gi = root / '.gitignore'
    if not gi.is_file():
        return problems
    in_user_data = False
    for lineno, raw in enumerate(gi.read_text(encoding='utf-8').splitlines(), 1):
        line = raw.strip()
        if line.startswith('#'):
            if 'User data' in line:
                in_user_data = True
            elif in_user_data and line.startswith('# ===') and 'User data' not in line:
                # セクション区切りの開始/終了を見分けるため、直前の見出し以外は維持
                pass
            continue
        if not line:
            in_user_data = False
            continue
        if in_user_data and not line.startswith('/'):
            problems.append(
                f'.gitignore:{lineno}: ユーザーデータ除外パターン "{line}" はリポジトリルート限定（先頭に /）にしてください'
            )
    return problems


def check_agents_max_chars(root: Path, files: list[str], max_chars: int) -> list[str]:
    problems: list[str] = []
    targets = {'AGENTS.md', 'CLAUDE.md', 'GEMINI.md'}
    for rel in files:
        if Path(rel).name not in targets:
            continue
        fp = root / rel
        if not fp.is_file():
            continue
        text = fp.read_text(encoding='utf-8')
        if len(text) > max_chars:
            problems.append(
                f'{rel}: {len(text)} 文字（上限 {max_chars} 文字）。詳細や経緯は docs/ へ移し、検証できるルールは CI へ移行してください'
            )
    return problems


def check_migrations_immutable(
    root: Path,
    migrations_dir: str,
    base_ref: str,
    rollback_dir: str | None = None,
) -> list[str]:
    problems: list[str] = []
    try:
        out = subprocess.check_output(
            ['git', '-C', str(root), 'diff', '--name-status', f'{base_ref}...HEAD', '--', migrations_dir],
            text=True,
            encoding='utf-8',
            stderr=subprocess.DEVNULL,
        )
    except subprocess.CalledProcessError:
        return problems
    for line in out.splitlines():
        if not line.strip():
            continue
        parts = line.split('\t')
        status = parts[0]
        path = parts[-1]
        if status.startswith(('M', 'D', 'R')):
            problems.append(
                f'{path}: 既存のマイグレーションは書き換え・削除できません（新しい番号のファイルを追加してください）'
            )
        elif status == 'A' and rollback_dir and path.endswith('.sql'):
            stem = Path(path).stem
            expected = Path(rollback_dir) / f'{stem}.down.sql'
            if not (root / expected).is_file():
                problems.append(
                    f'{path}: 対応するロールバックファイル {expected.as_posix()} がありません'
                )
    return problems


def check_exec_bits(root: Path, paths: list[str]) -> list[str]:
    problems: list[str] = []
    for rel in paths:
        out = subprocess.check_output(
            ['git', '-C', str(root), 'ls-files', '--stage', '--', rel],
            text=True,
            encoding='utf-8',
        ).strip()
        if not out:
            continue
        for line in out.splitlines():
            mode = line.split()[0]
            fname = line.split('\t', 1)[1]
            if mode != '100755':
                problems.append(f'{fname}: 実行権限(100755)がありません（git update-index --chmod=+x {fname}）')
    return problems


def self_test() -> None:
    import tempfile

    failed = 0

    def expect(name: str, probs: list[str], want_substr: str | None) -> None:
        nonlocal failed
        joined = '\n'.join(probs)
        ok = (not probs) if want_substr is None else (want_substr in joined)
        if not ok:
            failed += 1
            print(f'NG {name}: {probs}')

    with tempfile.TemporaryDirectory() as td:
        r = Path(td)
        wf = r / '.github' / 'workflows'
        wf.mkdir(parents=True)
        (wf / 'ok.yml').write_text(
            'steps:\n  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n  - uses: ./local\n',
            encoding='utf-8',
        )
        expect('SHA 固定 OK', check_actions_sha(r), None)

        (wf / 'ng.yml').write_text('steps:\n  - uses: actions/checkout@v4\n', encoding='utf-8')
        expect('SHA 未固定 NG', check_actions_sha(r), '40 桁コミット SHA')
        (wf / 'ng.yml').unlink()

        (r / '.env').write_text('A=1\n', encoding='utf-8')
        (r / '.env.example').write_text('A=example\n', encoding='utf-8')
        (r / 'code.txt').write_text('ok\n', encoding='utf-8')
        expect('.env 検知', check_secrets(r, ['.env', '.env.example', 'code.txt'], False), '.env ファイル')
        expect('.env.example 許可', check_secrets(r, ['.env.example', 'code.txt'], False), None)

        (r / 'leak.txt').write_text('host = 100.100.1.2\n', encoding='utf-8')
        expect('公開リポ IP 検知', check_secrets(r, ['leak.txt'], True), 'CGNAT')
        expect('非公開リポ IP 許可', check_secrets(r, ['leak.txt'], False), None)

        (r / 'ignored.txt').write_text('host = 100.100.1.2 # guard:ignore\n', encoding='utf-8')
        expect('guard:ignore 許可', check_secrets(r, ['ignored.txt'], True), None)

        (r / 'resend.txt').write_text('RESEND_API_KEY=' + 're_' + 'AbCdEf123456789012345\n', encoding='utf-8')
        expect('Resend 検知', check_secrets(r, ['resend.txt'], False), 'Resend API キー')

        (r / 'stripe.txt').write_text('STRIPE_KEY=' + 'sk_live_' + '1234567890abcdef\n', encoding='utf-8')
        expect('Stripe 検知', check_secrets(r, ['stripe.txt'], False), 'Stripe 本番キー')

        (r / 'pg_prod.txt').write_text('DATABASE_URL=postgres://admin:secret@10.0.0.5:5432/prod\n', encoding='utf-8')
        expect('本番 DB URL 検知', check_secrets(r, ['pg_prod.txt'], False), 'PostgreSQL 認証情報付き接続 URL')

        (r / 'pg_local.txt').write_text('TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@127.0.0.1:54330/postgres\n', encoding='utf-8')
        expect('ローカル DB URL 許可', check_secrets(r, ['pg_local.txt'], False), None)

        (r / 'pg_env.txt').write_text('DATABASE_URL=postgres://rem_app:${DB_APP_PASSWORD}@${DB_HOST:-shared}:5432/db\n', encoding='utf-8')
        expect('環境変数参照 DB URL 許可', check_secrets(r, ['pg_env.txt'], False), None)

        (r / '.gitignore').write_text('# User data\n/users/\n', encoding='utf-8')
        expect('.gitignore アンカー OK', check_gitignore_anchored(r), None)
        (r / '.gitignore').write_text('# User data\nusers/\n', encoding='utf-8')
        expect('.gitignore 無アンカー NG', check_gitignore_anchored(r), '先頭に /')

        (r / 'AGENTS.md').write_text('a' * 100, encoding='utf-8')
        expect('AGENTS.md 上限内', check_agents_max_chars(r, ['AGENTS.md'], 100), None)
        expect('AGENTS.md 上限超過', check_agents_max_chars(r, ['AGENTS.md'], 50), '上限 50 文字')

    print(f'repo-guard の確かめ: {"失敗あり" if failed else "すべて通過"}')
    sys.exit(1 if failed else 0)


def main() -> None:
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser()
    ap.add_argument('--self-test', action='store_true')
    ap.add_argument('--check-actions-sha', action='store_true')
    ap.add_argument('--check-secrets', action='store_true')
    ap.add_argument('--public-repo', action='store_true')
    ap.add_argument('--check-gitignore-anchored', action='store_true')
    ap.add_argument('--check-agents-max-chars', type=int, default=0)
    ap.add_argument('--check-migrations-immutable', default='')
    ap.add_argument('--require-rollback', default='')
    ap.add_argument('--base-ref', default=os.environ.get('GUARD_BASE_REF', 'origin/main'))
    ap.add_argument('--check-exec', nargs='*', default=[])
    args = ap.parse_args()

    if args.self_test:
        self_test()

    root = Path(subprocess.check_output(['git', 'rev-parse', '--show-toplevel'], text=True).strip())
    files = git_ls_files(root)
    problems: list[str] = []

    if args.check_actions_sha:
        problems.extend(check_actions_sha(root))
    if args.check_secrets:
        problems.extend(check_secrets(root, files, args.public_repo))
    if args.check_gitignore_anchored:
        problems.extend(check_gitignore_anchored(root))
    if args.check_agents_max_chars > 0:
        problems.extend(check_agents_max_chars(root, files, args.check_agents_max_chars))
    if args.check_migrations_immutable:
        problems.extend(
            check_migrations_immutable(
                root,
                args.check_migrations_immutable,
                args.base_ref,
                args.require_rollback or None,
            )
        )
    if args.check_exec:
        problems.extend(check_exec_bits(root, args.check_exec))

    if problems:
        lines = ['リポジトリ規約チェックで問題が見つかりました:'] + [f'- {p}' for p in problems]
    else:
        lines = ['リポジトリ規約チェックはすべて通過しました。']
    print('\n'.join(lines))
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary, 'a', encoding='utf-8') as f:
            f.write('\n'.join(lines) + '\n')
    sys.exit(1 if problems else 0)


if __name__ == '__main__':
    main()
