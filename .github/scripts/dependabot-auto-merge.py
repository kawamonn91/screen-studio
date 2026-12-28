#!/usr/bin/env python3
"""Dependabot の小さな更新（マイナー・パッチ）の PR を、CI が通ったら自動でマージする。

dependabot-auto-merge.yml から main の版が呼ばれる。PR のコードは取り出さず、GitHub の API の答えだけで決める。
次のどれかに当たる PR はマージせず、人に任せる。
  - Dependabot が作った PR でない、下書き、main 向けでない、CI のあとに中身が変わった
  - Dependabot のほかの人のコミット（競合の手直しや「Update branch」を含む）が入っている、署名が確かめられない
  - メジャー更新、または 0.x のマイナー更新（互換性の約束がない）を含む（ALLOW_MAJOR=1 のときはマージする）
  - .github/workflows/ を変える（GITHUB_TOKEN ではマージできない）
  - MANUAL_PATHS（空白区切りの、人が確かめる場所）を変える
  - build が通っていない、ほかのチェックが失敗しているか終わっていない

環境変数: GH_REPO、PR（か HEAD_BRANCH）、HEAD_SHA（省くと PR の先頭）、MANUAL_PATHS、ALLOW_MAJOR、
CI_BASE_INPUT（1 なら ci.yml に base を渡す）、BLOG_PATH（変わったら deploy-workers.yml を動かす場所）、
DRY_RUN（1 ならマージの手前で止める）
使い方: python3 .github/scripts/dependabot-auto-merge.py  /  --self-test
"""
import json
import os
import re
import subprocess
import sys

BOT = 'dependabot[bot]'
# マージしてよいかに関わらないチェック（PR の本文とチケットの連携）
IGNORED_CHECKS = {'pr-format', 'jira-status', 'followups', 'dependabot-auto-merge'}
OK = {'success', 'skipped', 'neutral'}


def parse_updates(message):
    """コミットの updated-dependencies から [(名前, 新しい版, 更新の種類)] を読む"""
    block = re.search(r'^updated-dependencies:\n(.*?)^\.\.\.$', message.replace('\r\n', '\n'), re.M | re.S)
    out = []
    for item in re.split(r'^- ', block.group(1), flags=re.M)[1:] if block else []:
        kv = dict(re.findall(r'^\s*([a-z-]+): *"?([^"\n]*)"?\s*$', item, re.M))
        out.append((kv.get('dependency-name', '?'), kv.get('dependency-version', ''), kv.get('update-type', '')))
    return out


def reason_to_skip(pr, commits, files, checks, head_sha, repo, manual_paths, allow_major=False):
    """自動でマージしない理由。マージしてよければ None"""
    if pr['user']['login'] != BOT:
        return 'Dependabot の PR ではない'
    if pr['state'] != 'open' or pr['draft'] or pr['base']['ref'] != 'main':
        return '開いていない、下書き、または main 向けでない'
    if ((pr['head'].get('repo') or {}).get('full_name')) != repo:
        return 'このリポジトリのブランチではない'
    if pr['head']['sha'] != head_sha:
        return 'CI のあとに中身が変わった（新しい CI の結果を待つ）'
    if not commits or len(commits) >= 100:
        return 'コミットの一覧を確かめられない'
    updates = []
    for c in commits:
        if (c.get('author') or {}).get('login') != BOT or not c['commit']['verification']['verified']:
            return f"Dependabot のほかの人のコミットが入っている（{c['sha'][:7]}）"
        found = parse_updates(c['commit']['message'])
        if not found:
            return f"更新の種類を読めない（{c['sha'][:7]}）"
        updates += found
    for name, version, kind in updates:
        if allow_major:
            break
        if kind not in ('version-update:semver-minor', 'version-update:semver-patch'):
            return f'メジャー更新か、種類の分からない更新を含む（{name} {version}）'
        if kind.endswith('minor') and re.match(r'v?0\.', version):
            return f'0.x のマイナー更新を含む（{name} {version}）'
    for f in files:
        if f.startswith('.github/workflows/'):
            return f'ワークフローの変更は GITHUB_TOKEN ではマージできない（{f}）'
        if any(f.startswith(p) for p in manual_paths):
            return f'人が確かめる場所を変える（{f}）'
    latest = {}
    for c in sorted(checks, key=lambda c: c['id']):
        latest[c['name']] = c
    if (latest.get('build') or {}).get('conclusion') != 'success':
        return 'build が通っていない'
    for name, c in latest.items():
        if name not in IGNORED_CHECKS and c['conclusion'] not in OK:
            return f"{name} が通っていない（{c['conclusion'] or c['status']}）"
    return None


def gh(*args):
    return subprocess.run(['gh', *args], check=True, capture_output=True, text=True, encoding='utf-8').stdout


def pages(path, key=None):
    return merge_pages(gh('api', '--paginate', path), key)


def decode_pages(text):
    # gh の --slurp は 2.48 から。CI の機械の gh（2.46）でも動くように、続けて並んだ JSON を自分で読む
    out, decoder, i = [], json.JSONDecoder(), 0
    text = text.strip()
    while i < len(text):
        page, i = decoder.raw_decode(text, i)
        out.append(page)
        while i < len(text) and text[i].isspace():
            i += 1
    return out


def merge_pages(text, key=None):
    out = []
    for page in decode_pages(text):
        out += page[key] if key else page
    return out


def say(text):
    print(text)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as f:
            f.write(text + '\n')


def main():
    repo = os.environ['GH_REPO']
    number = os.environ.get('PR', '').strip()
    if not number:
        branch = os.environ['HEAD_BRANCH']
        number = gh('pr', 'list', '--repo', repo, '--head', branch, '--base', 'main', '--json', 'number', '--jq', '.[0].number // empty').strip()
        if not number:
            say('開いている PR がありません')
            return 0
    if not number.isdigit():
        say('PR の番号が正しくありません')
        return 1
    base = f'repos/{repo}'
    pr = json.loads(gh('api', f'{base}/pulls/{number}'))
    head = os.environ.get('HEAD_SHA', '').strip() or pr['head']['sha']
    commits = pages(f'{base}/pulls/{number}/commits?per_page=100')
    files = [f['filename'] for f in pages(f'{base}/pulls/{number}/files?per_page=100')]
    checks = pages(f'{base}/commits/{head}/check-runs?per_page=100', 'check_runs')
    reason = reason_to_skip(pr, commits, files, checks, head, repo, os.environ.get('MANUAL_PATHS', '').split(),
                            os.environ.get('ALLOW_MAJOR') == '1')
    if reason:
        say(f'PR #{number} は自動でマージしません: {reason}')
        return 0
    if os.environ.get('DRY_RUN') == '1':
        say(f'PR #{number} は自動でマージできます（DRY_RUN なので、ここで止めます）')
        return 0

    before = gh('api', f'{base}/commits/main', '--jq', '.sha').strip()
    try:
        gh('pr', 'merge', number, '--repo', repo, '--merge', '--match-head-commit', head)
    except subprocess.CalledProcessError as e:
        now = json.loads(gh('api', f'{base}/pulls/{number}'))
        if now['state'] != 'open':
            say(f'PR #{number} は、同じ時にマージされたか閉じられました')
            return 0
        if now.get('mergeable') is False:
            say(f'PR #{number} は main と競合しています（Dependabot が作り直すのを待つ）')
            return 0
        if now.get('mergeable_state') == 'behind':
            say(f'PR #{number} は main に追いついていません（Dependabot が作り直すのを待つ）')
            return 0
        print(e.stderr, file=sys.stderr)
        say(f'PR #{number} のマージに失敗しました')
        return 1
    say(f'PR #{number} を自動でマージしました')

    # GITHUB_TOKEN によるマージでは main への push のワークフローが動かないので、ここで起動する
    runs = [['ci.yml'] + (['-f', 'all=false', '-f', f'base={before}'] if os.environ.get('CI_BASE_INPUT') == '1' else [])]
    blog = os.environ.get('BLOG_PATH', '')
    if blog and any(f.startswith(blog) for f in files):
        runs.append(['deploy-workers.yml', '-f', 'target=blog'])
    failed = False
    for run in runs:
        try:
            gh('workflow', 'run', run[0], '--repo', repo, '--ref', 'main', *run[1:])
        except subprocess.CalledProcessError as e:
            print(e.stderr, file=sys.stderr)
            say(f'::error::マージ後の {run[0]} を起動できませんでした（gh workflow run {run[0]} --ref main で起動する）')
            failed = True
    return 1 if failed else 0


def self_test():
    def msg(*ups):
        return 'Bump\n\n---\nupdated-dependencies:\n' + ''.join(
            f'- dependency-name: "{n}"\n  dependency-version: {v}\n  dependency-type: direct:production\n  update-type: version-update:semver-{k}\n  dependency-group: web\n'
            for n, v, k in ups) + '...\n\nSigned-off-by: dependabot[bot] <support@github.com>'

    def commit(message, login=BOT, verified=True):
        return {'sha': 'a' * 40, 'author': {'login': login}, 'commit': {'message': message, 'verification': {'verified': verified}}}

    def check(i, name, conclusion):
        return {'id': i, 'name': name, 'status': 'completed' if conclusion else 'queued', 'conclusion': conclusion}

    def pr(**kw):
        return {'user': {'login': BOT}, 'state': 'open', 'draft': False, 'base': {'ref': 'main'},
                'head': {'sha': 'h', 'repo': {'full_name': 'o/r'}}, **kw}

    good = commit(msg(('@a/b', '1.2.3', 'patch'), ('c', '19.3.1', 'minor')))
    assert parse_updates(good['commit']['message']) == [('@a/b', '1.2.3', 'version-update:semver-patch'), ('c', '19.3.1', 'version-update:semver-minor')]
    passed = [check(1, 'build', 'cancelled'), check(2, 'build', 'success'), check(3, 'android', 'skipped'), check(4, 'pr-format', 'failure')]

    def judge(p=None, commits=None, files=('web/package.json',), checks=None, head='h', major=False):
        return reason_to_skip(p or pr(), commits or [good], list(files), passed if checks is None else checks, head, 'o/r', ['apps/manual/'], major)

    cases = [
        ('マイナーとパッチ', judge(), True),
        ('0.x のパッチ', judge(commits=[commit(msg(('a', '0.24.3', 'patch')))]), True),
        ('0.x のマイナー', judge(commits=[commit(msg(('a', '0.25.0', 'minor')))]), False),
        ('メジャーが混ざる', judge(commits=[commit(msg(('a', '1.0.1', 'patch'), ('b', '2.0.0', 'major')))]), False),
        ('メジャーも許す', judge(commits=[commit(msg(('b', '2.0.0', 'major')))], major=True), True),
        ('メジャーを許しても build の失敗は止める', judge(checks=[check(1, 'build', 'failure')], major=True), False),
        ('メジャーを許しても人のコミットは止める', judge(commits=[good, commit('fix', login='someone')], major=True), False),
        ('種類が読めない', judge(commits=[commit('Bump a')]), False),
        ('人のコミット', judge(commits=[good, commit('fix', login='someone')]), False),
        ('署名なし', judge(commits=[commit(good['commit']['message'], verified=False)]), False),
        ('人の PR', judge(pr(user={'login': 'someone'})), False),
        ('下書き', judge(pr(draft=True)), False),
        ('fork', judge(pr(head={'sha': 'h', 'repo': None})), False),
        ('中身が変わった', judge(head='old'), False),
        ('ワークフローの変更', judge(files=['.github/workflows/ci.yml']), False),
        ('メジャーを許してもワークフローは止める', judge(files=['.github/workflows/ci.yml'], major=True), False),
        ('人が確かめる場所', judge(files=['apps/manual/package.json']), False),
        ('build の失敗', judge(checks=[check(1, 'build', 'success'), check(2, 'build', 'failure')]), False),
        ('build がない', judge(checks=[]), False),
        ('ほかのチェックが途中', judge(checks=passed + [check(9, 'android', None)]), False),
    ]
    assert decode_pages('{"a": 1}\n{"a": 2}') == [{'a': 1}, {'a': 2}]
    assert merge_pages('[1, 2]\n[3]') == [1, 2, 3] and merge_pages('{"k": [1]}{"k": [2]}', 'k') == [1, 2] and merge_pages('') == []
    bad = [(name, got) for name, got, merge in cases if (got is None) != merge]
    assert not bad, bad
    print(f'dependabot-auto-merge self-test: OK（{len(cases)} 件）')


if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']:
        self_test()
    else:
        sys.exit(main())
