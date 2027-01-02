/*
 * manifest と配布物の検査
 *
 * 目的は「気づかないうちに権限が増える」「外部コードが混ざる」を止めること。
 * 権限は allowlist で固定しているので、増やすときはこのテストも直すことになる。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/load.mjs';
import { PACKAGE_FILES } from '../scripts/package-files.mjs';

const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));

test('Manifest V3 の必須項目がそろっている', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+(\.\d+){1,3}$/);
  assert.ok(manifest.name.length <= 75, 'name が75文字を超えている');
  assert.ok(manifest.description.length <= 132, 'description が132文字を超えている');
  assert.ok(manifest.background && manifest.background.service_worker, 'service_worker が無い');
});

test('package.json と manifest.json のバージョンが一致する', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, manifest.version,
    `package.json=${pkg.version} / manifest.json=${manifest.version}`);
});

test('依存は許可した開発用パッケージだけ（配布物には入らない）', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  // 実行時の依存はゼロを維持する。拡張が読み込むのは src/ の自前コードだけ。
  assert.deepEqual(pkg.dependencies || {}, {});
  // 開発用は allowlist。増やすときはここも直すことになる。
  assert.deepEqual(pkg.devDependencies || {}, { 'twitter-text': '3.1.0' });
  // 版は範囲指定ではなく完全固定であること
  for (const [name, range] of Object.entries(pkg.devDependencies || {})) {
    assert.match(range, /^\d+\.\d+\.\d+$/, `${name} が完全固定でない: ${range}`);
  }
});

test('開発用依存が配布物へ混ざらない', () => {
  for (const f of PACKAGE_FILES) {
    const body = readFileSync(join(ROOT, f));
    if (!f.endsWith('.js')) continue;
    assert.ok(!/require\(|from ['"]twitter-text/.test(body.toString('utf8')),
      `配布物が外部パッケージを参照している: ${f}`);
  }
});

test('権限は allowlist と完全一致する（増えたら落ちる）', () => {
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'storage']);
  assert.equal(manifest.host_permissions, undefined, 'host_permissions は使わない');
  assert.equal(manifest.optional_permissions, undefined);
});

test('content script は github.com と x.com だけ', () => {
  const matches = manifest.content_scripts.flatMap((cs) => cs.matches).sort();
  assert.deepEqual(matches, ['https://github.com/*', 'https://x.com/*']);
});

test('manifest が指すファイルが実在する', () => {
  const refs = [
    manifest.background.service_worker,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((cs) => cs.js)
  ];
  for (const r of refs) {
    assert.ok(existsSync(join(ROOT, r.replace(/^\//, ''))), `参照先が無い: ${r}`);
  }
});

test('外部コードを読み込む書き方が無い', () => {
  const forbidden = [
    [/\bimportScripts\(\s*['"](?!\/src\/)/, 'importScripts で拡張外を読んでいる'],
    [/\beval\s*\(/, 'eval がある'],
    [/new\s+Function\s*\(/, 'new Function がある'],
    [/\bfetch\s*\(/, 'fetch がある'],
    [/XMLHttpRequest/, 'XMLHttpRequest がある'],
    [/new\s+WebSocket/, 'WebSocket がある'],
    [/<script[^>]+src=/, '外部スクリプトタグがある']
  ];
  for (const f of ['src/share.js', 'src/content.js', 'src/background.js', 'src/esc-close.js']) {
    const s = readFileSync(join(ROOT, f), 'utf8');
    for (const [re, why] of forbidden) {
      assert.ok(!re.test(s), `${f}: ${why}`);
    }
  }
});

test('配布物の一覧が固定されている', () => {
  assert.deepEqual(PACKAGE_FILES, [
    'manifest.json',
    '_locales/en/messages.json',
    '_locales/ja/messages.json',
    'icons/icon16.png',
    'icons/icon32.png',
    'icons/icon48.png',
    'icons/icon128.png',
    'src/share.js',
    'src/content.js',
    'src/background.js',
    'src/esc-close.js'
  ]);
  for (const f of PACKAGE_FILES) {
    assert.ok(existsSync(join(ROOT, f)), `配布対象が無い: ${f}`);
  }
});

test('言語ファイルの鍵がそろっていて、manifest の参照が解決する', () => {
  const manifest2 = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest2.default_locale, 'en');

  const locales = ['en', 'ja'];
  const tables = {};
  for (const loc of locales) {
    tables[loc] = JSON.parse(readFileSync(join(ROOT, `_locales/${loc}/messages.json`), 'utf8'));
  }
  const base = Object.keys(tables[manifest2.default_locale]).sort();
  assert.ok(base.length >= 5, `鍵が少なすぎる: ${base.length}`);
  for (const loc of locales) {
    assert.deepEqual(Object.keys(tables[loc]).sort(), base, `${loc} の鍵が既定と違う`);
    for (const [k, v] of Object.entries(tables[loc])) {
      assert.ok(v.message && v.message.trim(), `${loc}/${k} が空`);
    }
  }

  // manifest 内の __MSG_x__ が既定の言語で解決すること
  const refs = [...readFileSync(join(ROOT, 'manifest.json'), 'utf8').matchAll(/__MSG_([A-Za-z0-9_]+)__/g)]
    .map((m) => m[1]);
  assert.ok(refs.length >= 2, `__MSG__ 参照が少なすぎる: ${refs.length}`);
  for (const r of refs) {
    assert.ok(base.includes(r), `既定の言語に ${r} が無い`);
  }
});

test('コードが呼ぶ翻訳キーが、言語ファイルに全部ある', () => {
  /*
   * 鍵の綴りを間違えても chrome.i18n.getMessage は空文字を返すだけで、
   * 落ちも警告も出ない（バッジの見出しが空になる）。第16回監査 R16-003 で
   * noticeReloadRequired を足したので、コード側から見た取りこぼしも見張る。
   */
  const used = new Set();
  for (const f of ['src/background.js', 'src/content.js', 'src/esc-close.js']) {
    const src = readFileSync(join(ROOT, f), 'utf8');
    for (const m of src.matchAll(/getMessage\(\s*'([^']+)'\s*\)/g)) used.add(m[1]);
    for (const m of src.matchAll(/\bt\(\s*'([^']+)'\s*,/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 5, `拾えたキーが少なすぎる（拾い方が壊れている）: ${used.size}`);
  for (const loc of ['en', 'ja']) {
    const table = JSON.parse(readFileSync(join(ROOT, `_locales/${loc}/messages.json`), 'utf8'));
    for (const k of used) {
      assert.ok(k in table, `${loc} に ${k} が無い（空文字が表示される）`);
    }
  }
  /* 対照: 拾い方が効いていること（実在するキーを1つ名指しで確かめる） */
  assert.ok(used.has('noticeReloadRequired'), 'キーの拾い方が効いていない');
});

test('利用者に見える文字列をコードへ直書きしていない', () => {
  const content = readFileSync(join(ROOT, 'src/content.js'), 'utf8');
  const code = content.replace(/\/\*[\s\S]*?\*\//g, '').split('\n')
    .filter((l) => !/^\s*\/\//.test(l)).join('\n');
  // ボタンの title / aria-label / 表示文字は _locales から取る
  for (const re of [/\.title\s*=\s*'[^']*[ぁ-んァ-ヶ一-龠]/, /aria-label',\s*'[^']*[ぁ-んァ-ヶ一-龠]/]) {
    assert.ok(!re.test(code), '日本語の文字列が直書きされている');
  }
  assert.ok(/chrome\.i18n\.getMessage/.test(code), 'i18n を使っていない');
});

test('CIワークフローが供給網の最低条件を満たす', () => {
  // 改行はLFへ揃えてから見る（Windowsのチェックアウトで CRLF になっても判定を変えない）
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const uses = [...wf.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
  assert.ok(uses.length >= 3, `uses が少なすぎる: ${uses.length}`);
  for (const u of uses) {
    // 可変タグ（@v7）は付け替えられるので、完全なcommit SHAで固定する
    assert.match(u, /@[0-9a-f]{40}$/, `GXS_MARK.M33 commit SHA で固定されていない: ${u}`);
  }
  assert.match(wf, /^permissions:\n  contents: read$/m, 'permissions: contents: read が無い');
  assert.match(wf, /timeout-minutes:\s*\d+/, 'timeout-minutes が無い');
  assert.ok(!/pull_request_target/.test(wf), 'pull_request_target は使わない');
  assert.ok(!/\$\{\{\s*secrets\./.test(wf), 'secret を参照している');

  // チェックアウトのたびにトークンを .git/config へ残さない
  const checkouts = uses.filter((u) => u.startsWith('actions/checkout@'));
  assert.ok(checkouts.length >= 2, `checkout の数が想定と違う: ${checkouts.length}`);
  assert.equal(
    (wf.match(/persist-credentials: false/g) || []).length,
    checkouts.length,
    'persist-credentials: false が付いていない checkout がある'
  );
});

/*
 * PRのCIが作るZIPは、GitHubがPR検証のために作る一時マージコミットから出来ている。
 * それを提出候補と同じ名前で残していたので、所有者が取り違えられた（第5回監査 R5-003）。
 * ここは文言ではなくワークフローの構造を見る。
 */
test('PRのCIは提出候補の成果物を残さない', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const steps = wf.split(/\n      - /).slice(1);
  const uploads = steps.filter((s) => /uses:\s*actions\/upload-artifact@/.test(s));
  assert.ok(uploads.length >= 1, 'upload-artifact のステップが無い');

  /*
   * **提出候補になりうる成果物**（`reposhout-package-…`）と、それ以外を分ける
   * （第21回監査 R21-004 で変異対照の証跡を残すようにしたため）。
   * 守りたいことは変わらない——**PRやfeatureブランチから作った物が、
   * 提出候補と見分けのつかない名前で残らないこと**。
   */
  const candidateUploads = uploads.filter((s) => /name:\s*reposhout-package-/.test(s));
  assert.ok(candidateUploads.length >= 1, '提出候補を残すステップが無い');

  for (const step of candidateUploads) {
    /*
     * 「PRでなければ残す」では緩い。workflow_dispatch は実行するブランチを選べるので、
     * feature ブランチやタグから回した成果物まで提出候補の名前で残りえた（R6-001）。
     * 残してよいのは main への push だけ。
     */
    assert.match(step, /if:\s*github\.event_name\s*==\s*'push'\s*&&\s*github\.ref\s*==\s*'refs\/heads\/main'/,
      'GXS_MARK.M32 upload-artifact の条件が「main への push」に限定されていない');
    assert.match(step, /name:\s*reposhout-package-\$\{\{\s*github\.sha\s*\}\}/,
      '成果物の名前にコミットが入っていない（どのコミット由来か辿れない）');
  }

  /*
   * 提出候補以外の成果物（証跡など）は、**提出候補の名前を名乗ってはいけない**。
   * ここを外すと、PRから作った物が候補と同じ名前で残せるようになる。
   */
  for (const step of uploads.filter((s) => !/name:\s*reposhout-package-/.test(s))) {
    /* ステップ自身の name: ではなく、with: の中の成果物名を見る */
    const name = (step.match(/with:[\s\S]*?\bname:\s*([^\n]+)/) || [])[1] || '';
    assert.ok(!/^reposhout-package/.test(name.trim()),
      `提出候補でない成果物が候補の名前を使っている: ${name.trim()}`);
    assert.ok(name.includes('${{ github.sha }}'),
      `成果物の名前にコミットが入っていない: ${name.trim()}`);
  }

  // PRでも package は走らせる（作れることは確かめる）
  assert.match(wf, /run: npm run package/, 'package を走らせていない');
  // PRの head / base を package へ渡している
  assert.match(wf, /PR_HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/,
    'PRの head SHA を記録へ渡していない');
  assert.match(wf, /PR_BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/,
    'PRの base SHA を記録へ渡していない');
});

/*
 * 「作れること」のステップが、何も作らないまま成功していた（2026-08-06・CIで発覚）。
 * 直接実行の判定を `file://${process.argv[1]}` で書いていたため、Windows では
 * 絶対に一致せず、CLIの出口が丸ごと動いていなかった。走らなかったのか成功したのかを
 * 出力から見分けられない、いちばん危ない失敗の形。
 */
test('スクリプトの直接実行の判定が、Windowsのパスでも成立する', () => {
  const src = readFileSync(join(ROOT, 'scripts/package.mjs'), 'utf8');
  assert.ok(!/import\.meta\.url === `file:\/\/\$\{process\.argv\[1\]\}`/.test(src),
    'file://${process.argv[1]} との比較は Windows で一致しない');
  assert.ok(/pathToFileURL\(process\.argv\[1\]\)\.href/.test(src),
    'pathToFileURL でURL同士を比べていない');

  // 対照: 旧い書き方は Windows 形式のパスで実際に一致しない
  const winPath = 'D:\\a\\repo\\scripts\\package.mjs';
  const winUrl = 'file:///D:/a/repo/scripts/package.mjs';
  assert.notEqual(winUrl, `file://${winPath}`, '対照が成立していない');
});

/*
 * タグを打ったときに走るCIが、そのタグ自身を検証していなかった（第8回監査 R8-004）。
 * 過去の確定済みの行を突き合わせるだけでは、いま付けたタグが正しいかを見ていない。
 * 別の版のタグを同じコミットへ付けても通る構造だった。
 */
test('タグpushのCIが、いま付けたタグ自身を検証する', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const i = wf.indexOf('いま付けたタグを検証する');
  assert.ok(i > 0, 'タグ検証のステップが無い');
  const step = wf.slice(i, wf.indexOf('\n      - name:', i + 10));

  assert.match(step, /if:\s*startsWith\(github\.ref, 'refs\/tags\/v'\)/,
    'タグpushのときだけ走る条件になっていない');
  for (const [needle, why] of Object.entries({
    'v$VERSION': 'タグ名と manifest の版の一致',
    '^{}': 'タグの指す先（peeled）',
    'GITHUB_SHA': '走っているコミットとの一致',
    'merge-base --is-ancestor': 'main に入っていること'
  })) {
    assert.ok(step.includes(needle), `タグ検証に「${why}」が無い: ${needle}`);
  }
  // 失敗したら止まること（警告で流さない）
  assert.equal((step.match(/exit 1/g) || []).length, 3, '3つの判定すべてで停止していない');
});

/*
 * 決定論のステップが、2回目のビルドが何もしなくても通る形だった（第9回監査 R9-006）。
 * 前の dist を消さずにハッシュを読み直していたため。第7回で見つけた
 * 「何もしないまま成功する」型と同じ。
 */
test('決定論のステップが、2回目を作り直させている', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const i = wf.indexOf('同じ内容から同じZIPができることを確かめる');
  assert.ok(i > 0, '決定論のステップが無い');
  const step = wf.slice(i, wf.indexOf('\n      - name:', i + 10));

  assert.ok(step.includes('rm -rf dist'), '2回目の前に dist を消していない');
  assert.ok(step.includes('release-manifest.json'), '2回目が記録を作ったか見ていない');
  assert.ok(/-eq 3/.test(step), '出力が3点そろったか見ていない');
  assert.ok(step.includes('cmp '), 'バイト列を比べていない');
  // 何も無いまま成功する成果物アップロードを許さない
  assert.ok(wf.includes('if-no-files-found: error'),
    'upload-artifact が空でも成功する設定になっている');
});

test('成果物のアップロードは、1つ残らず「空なら失敗」になっている（R22-004）', () => {
  /*
   * ⚠️ 以前の検査は `wf.includes('if-no-files-found: error')` だけだった。
   * **ファイルのどこか1箇所にあれば通る**ので、変異対照の証跡が `warn` の
   * ままでも緑になっていた——証跡が1つも残らなくてもCIは成功していた。
   * 検査の対象は「ファイル全体」ではなく「ステップ1つずつ」。
   */
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const steps = wf.split(/\n      - /).slice(1);
  const uploads = steps.filter((s) => /uses:\s*actions\/upload-artifact@/.test(s));
  assert.ok(uploads.length >= 2, `アップロードのステップが少なすぎる: ${uploads.length}`);
  for (const step of uploads) {
    const name = (step.match(/with:[\s\S]*?\bname:\s*([^\n]+)/) || [])[1] || '(名前不明)';
    assert.match(step, /if-no-files-found:\s*error/,
      `GXS_MARK.N30 空でも成功する成果物がある: ${name.trim()}`);
  }
});

test('変異対照の証跡は、作った場所と拾う場所が同じ（R22-004）', () => {
  /*
   * ランナーが `--receipt A` へ書き、アップロードが `path: B` を拾っていたら、
   * **どちらも単体では正しく見えるのに証跡は残らない**。
   * 片方だけ直したときに落ちるよう、2つのステップを突き合わせる。
   */
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const steps = wf.split(/\n      - /).slice(1);

  const runStep = steps.find((s) => /run:\s*npm run test:mutations/.test(s));
  assert.ok(runStep, '変異対照を走らせるステップが無い');
  const written = (runStep.match(/--receipt\s+(\S+)/) || [])[1];
  assert.ok(written, `ランナーに証跡の出力先を渡していない: ${runStep.split('\n')[0]}`);

  const upStep = steps.find((s) => /uses:\s*actions\/upload-artifact@/.test(s)
    && /name:\s*mutation-receipt-/.test(s));
  assert.ok(upStep, '証跡を拾うアップロードのステップが無い');
  const picked = (upStep.match(/\bpath:\s*([^\n]+)/) || [])[1];
  assert.ok(picked, 'アップロードが拾う場所を書いていない');

  assert.equal(picked.trim(), written.trim(),
    `GXS_MARK.N29 証跡を書く場所と拾う場所が違う: 書く=${written} / 拾う=${picked}`);
  /* 走らせるステップが先、拾うステップが後 */
  assert.ok(wf.indexOf(runStep) < wf.indexOf(upStep), '証跡を書く前に拾おうとしている');
  /* 失敗しても拾う（部分的な証跡も残す）が、**証跡自体が無いのは異常** */
  assert.match(upStep, /if:\s*always\(\)/, 'ランナーが落ちたとき証跡を拾わない');
  assert.match(upStep, /if-no-files-found:\s*error/, '証跡が無くても成功する');
});

test('配布するファイルに CRLF が混ざっていない', () => {
  /*
   * 改行が混ざると、同じコミットでもOSによってZIPの中身が変わり、
   * SHA-256 が一致しなくなる。.gitattributes でLFへ固定しているが、
   * 効いていることをここで実測する。
   */
  for (const f of PACKAGE_FILES) {
    if (f.endsWith('.png')) continue;
    const body = readFileSync(join(ROOT, f), 'utf8');
    assert.ok(!body.includes('\r'), `CRLF が混ざっている: ${f}`);
  }
});

test('配布物にテスト・ストア素材・文書を含めない', () => {
  for (const f of PACKAGE_FILES) {
    assert.ok(!f.startsWith('test/'), f);
    assert.ok(!f.startsWith('store/'), f);
    assert.ok(!f.startsWith('scripts/'), f);
    assert.ok(!f.endsWith('.md'), f);
  }
});

/*
 * ワークフローをジョブ単位・ステップ単位に切って、**コメントを除いた**本文だけを読む（第27回監査 R27-109）。
 * YAML の構文解析器は足さない。このリポジトリの ci.yml の書き方（ジョブは2字下げ・ステップは
 * 6字下げの「- 」）に限った読み手で、その形でなければ null を返して試験を落とす。
 */
function ciJobs(wf) {
  const body = wf.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#.*$/, '')).join('\n');
  const start = body.indexOf('\njobs:\n');
  if (start < 0) return null;
  const jobs = {};
  const re = /^ {2}([a-z][a-z0-9-]*):\n([\s\S]*?)(?=^ {2}[a-z][a-z0-9-]*:\n|(?![\s\S]))/gm;
  for (const m of body.slice(start).matchAll(re)) {
    const block = m[2];
    const head = block.split('\n    steps:\n')[0];
    const items = (block.split('\n    steps:\n')[1] || '').split(/\n(?= {6}- )/).filter((x) => /^ {6}- /.test(x));
    jobs[m[1]] = { head, steps: items.map(stepKeys) };
  }
  return jobs;
}

/*
 * ステップ1つをキーの表に読む（第28回監査 R28-005）。第27回はステップを文字列のまま扱い、
 * `if` と `continue-on-error` を「改行＋8字下げ」の形でしか探さなかったので、**ステップの先頭のキー**
 *（`- if: false`）を見落とした。検証器の名前もステップ全体から探していたので、`name` にだけ
 * 残して `run` を差し替えても通った。先頭のキーも含めて読み、値が次の行へ続くもの（`run: |` など）は
 * 深い字下げの行を値に入れる。**読めない形（流れ形式・字下げの崩れ）は unreadable に入れて拒む。**
 */
function stepKeys(item) {
  const lines = item.split('\n');
  const keys = {};
  const unreadable = [];
  let last = null;
  const first = /^ {6}- (.*)$/.exec(lines[0]);
  const rows = [`        ${first ? first[1] : ''}`, ...lines.slice(1)];
  for (const l of rows) {
    if (!l.trim()) continue;
    const ind = l.length - l.trimStart().length;
    const kv = /^([A-Za-z][A-Za-z0-9_-]*):(?:\s+(.*))?$/.exec(l.trim());
    if (ind === 8 && kv) { last = kv[1]; keys[last] = (kv[2] || '').trim(); continue; }
    if (ind > 8 && last) { keys[last] += `\n${l.trim()}`; continue; }
    unreadable.push(l.trim());
  }
  return { keys, unreadable };
}

/* 必須の検証が「実行される構造」になっているか。問題を文で返す（空なら合格） */
function ciStructureProblems(wf) {
  const jobs = ciJobs(wf);
  if (!jobs) return ['jobs: が読めない'];
  const out = [];
  const needs = (j) => { const m = /\n {4}needs:\s*\[([^\]]*)\]/.exec(`\n${(jobs[j] || {}).head || ''}`); return m ? m[1].split(',').map((x) => x.trim()) : null; };
  for (const j of ['test', 'windows', 'mutations', 'mutation-coverage', 'package-candidate']) {
    if (!jobs[j]) { out.push(`ジョブ ${j} が無い`); continue; }
    if (/\n {4}if:/.test(`\n${jobs[j].head}`)) out.push(`ジョブ ${j} に if: がある（飛ばせる）`);
    if (/\n {4}continue-on-error:/.test(`\n${jobs[j].head}`)) out.push(`ジョブ ${j} に continue-on-error がある`);
    for (const st of jobs[j].steps) {
      if (st.unreadable.length) out.push(`ジョブ ${j} に読めない形のステップがある: ${st.unreadable[0]}`);
    }
  }
  const pc = needs('package-candidate');
  if (!pc || ['test', 'windows', 'mutation-coverage'].some((x) => !pc.includes(x))) out.push(`package-candidate の needs が足りない: ${JSON.stringify(pc)}`);
  const mc = needs('mutation-coverage');
  if (!mc || !mc.includes('mutations')) out.push(`mutation-coverage の needs が足りない: ${JSON.stringify(mc)}`);
  /* 束はちょうど 1〜6 を1回ずつ（重なり・抜け・余分を拒む） */
  const shardList = /\n {8}shard:\s*\[([^\]]*)\]/.exec(`\n${(jobs.mutations || {}).head || ''}`);
  const shards = shardList ? shardList[1].split(',').map((x) => x.trim()) : [];
  if (JSON.stringify([...shards].sort()) !== JSON.stringify(['1', '2', '3', '4', '5', '6'])) {
    out.push(`変異の束が 1〜6 を1回ずつになっていない: ${JSON.stringify(shards)}`);
  }
  /*
   * 必須の検証のステップは、**run の全文が決めた命令と同じ**で、name と run 以外のキーを持たないこと。
   * 第28回は行頭のコマンドと禁じる語を見ていた（R28-108）が、YAML が行を畳む `run: >` では、2行目が
   * 表示される文字列になっても命令と読んだ（第29回監査 R29-004）。実行されない書き方は数え切れないので、
   * 外す形を並べず、いまの書き方だけを認める。run は1行か `|` だけを読み、ほかの書き方は null で拒む。
   */
  const MUST_RUN = [
    ['test', ['npm run test:unit']], ['test', ['npm run test:e2e']], ['windows', ['npm run test:unit']],
    ['mutations', ['npm run test:mutations -- --shard ${{ matrix.shard }}/6 --receipt mutation-receipt.json']],
    ['mutations', ['node scripts/verify-mutation-receipt.mjs mutation-receipt.json --expected-commit "$GITHUB_SHA" --spec test/mutations.json']],
    ['mutation-coverage', ['ls -R receipts',
      'node scripts/verify-mutation-coverage.mjs receipts/*/mutation-receipt.json --expected-commit "$GITHUB_SHA" --spec test/mutations.json']]
  ];
  const runLines = (run) => {
    const [head, ...rest] = String(run || '').split('\n');
    if (!rest.length) return [head];
    if (!/^\|[-+]?$/.test(head)) return null;
    return rest.join('\n').replace(/\\\n/g, '').split('\n');
  };
  for (const [j, want] of MUST_RUN) {
    const steps = jobs[j] ? jobs[j].steps : [];
    const cmd = want[want.length - 1].split(' ').slice(0, 3).join(' ');
    const step = steps.find((st) => JSON.stringify(runLines(st.keys.run)) === JSON.stringify(want));
    if (!step) { out.push(`${j} に「${cmd}」だけを走らせるステップが無い`); continue; }
    const extra = Object.keys(step.keys).filter((k) => k !== 'name' && k !== 'run');
    if (extra.length) out.push(`${cmd} のステップに ${extra[0]}: がある（飛ばす・握りつぶす・別の場所で走らせることができる）`);
  }
  /* コメントを先に除くので、続きの行の途中のコメント（そこで命令が切れる）は読み落とす。形として拒む */
  if (/\\\n\s*#/.test(wf)) out.push('続きの行の途中にコメントがある（そこで命令が切れる）');
  /* ジョブの段の引用符つきのキー（"if": など）と、既定のシェルの付け替えは読めない形として拒む */
  for (const j of Object.keys(jobs)) {
    const odd = jobs[j].head.split('\n').filter((l) => /^ {4}["']/.test(l));
    if (odd.length) out.push(`ジョブ ${j} に引用符つきのキーがある（読めない形）: ${odd[0].trim()}`);
    if (/\n {4}defaults:/.test(`\n${jobs[j].head}`)) out.push(`ジョブ ${j} に defaults: がある（既定のシェルを変えうる）`);
  }
  if (/^defaults:/m.test(wf)) out.push('ワークフローに defaults: がある（既定のシェルを変えうる）');
  return out;
}

test('CI の構造が、必須の検証を飛ばせない形になっている（R27-109）', () => {
  /*
   * 第27回監査 R27-109。下の試験はワークフロー全体に文字列があるかしか見ていなかったので、
   * 数え直しのステップに `if: false` を足しても、needs をコメントにしても通った。
   */
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.deepEqual(ciStructureProblems(wf), [], 'GXS_MARK.X21 いまの ci.yml が必須の検証を飛ばせる形になっている');
  /* 読み手そのものの対照: 監査の3つの壊し方と、辺の削除を当てて、どれも拒むこと */
  const broken = [
    ['数え直しのステップに if: false', wf.replace('      - name: 全部を1回ずつ覆えているか数え直す\n', '      - name: 全部を1回ずつ覆えているか数え直す\n        if: false\n')],
    ['束の検証のステップに if: false', wf.replace('      - name: 証跡が証拠として使える形か、外から確かめる\n', '      - name: 証跡が証拠として使える形か、外から確かめる\n        if: false\n')],
    ['package-candidate の needs をコメントに', wf.replace('    needs: [test, windows, mutation-coverage]', '    # needs: [test, windows, mutation-coverage]')],
    ['mutation-coverage の needs から mutations を外す', wf.replace('    needs: [mutations]', '    needs: []')],
    ['数え直しのステップに continue-on-error', wf.replace('      - name: 全部を1回ずつ覆えているか数え直す\n', '      - name: 全部を1回ずつ覆えているか数え直す\n        continue-on-error: true\n')]
  ];
  for (const [name, w] of broken) {
    assert.notEqual(w, wf, `題材が当たっていない（ci.yml の書き方が変わった？）: ${name}`);
    assert.ok(ciStructureProblems(w).length > 0, `読み手が壊れた構造を見逃した: ${name}`);
  }
});

test('CI の構造の読み手が、キーの順・名前だけの検証器・束の重なりを見逃さない（R28-005）', () => {
  /*
   * 第28回監査 R28-005。`if` と `continue-on-error` をステップの先頭のキーに置く、検証器の名前を
   * name にだけ残して run を差し替える、の3つで、第27回の読み手は問題 0 件を返した（監査で実測）。
   */
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const STEP = '      - name: 全部を1回ずつ覆えているか数え直す\n';
  const bad = (w, name) => {
    assert.notEqual(w, wf, `題材が当たっていない（ci.yml の書き方が変わった？）: ${name}`);
    return ciStructureProblems(w);
  };
  assert.ok(bad(wf.replace(STEP, '      - if: false\n        name: 全部を1回ずつ覆えているか数え直す\n'), '先頭の if').length > 0,
    'GXS_MARK.X56 ステップの先頭のキーの if: false を見逃した');
  assert.ok(bad(wf.replace(STEP, '      - continue-on-error: true\n        name: 全部を1回ずつ覆えているか数え直す\n'), '先頭の continue-on-error').length > 0,
    'ステップの先頭のキーの continue-on-error を見逃した');
  const onlyName = wf.replace(/(\n {6}- name: 全部を1回ずつ覆えているか数え直す\n {8}run: )[^\n]*(\n {10}[^\n]*)*/,
    '$1echo no-verification # verify-mutation-coverage.mjs は名前だけ');
  assert.ok(bad(onlyName.replace('全部を1回ずつ覆えているか数え直す', '全部を1回ずつ覆えているか数え直す（verify-mutation-coverage.mjs）'), '名前だけ').length > 0,
    'GXS_MARK.X57 検証器が name にだけ残り run が別の命令でも見逃した');
  assert.ok(bad(wf.replace('shard: [1, 2, 3, 4, 5, 6]', 'shard: [1, 2, 3, 4, 5, 5]'), '束の重なり').length > 0,
    'GXS_MARK.X58 変異の束の重なり（6 が抜けて 5 が2回）を見逃した');
  assert.ok(bad(wf.replace('      - name: 全部を1回ずつ覆えているか数え直す\n', '      - {name: 流れ形式}\n      - name: 全部を1回ずつ覆えているか数え直す\n'), '流れ形式').length > 0,
    '読めない形（流れ形式のステップ）を読み落としたまま合格にした');
});

test('CI の構造の読み手が、実行しない文字列・握りつぶし・引用符つきのキー・必須の試験の飛ばしを見逃さない（R28-108）', () => {
  /* 第28回監査 R28-108。便A の是正の読み手は、下の5つでも問題 0 件を返した（監査で実測） */
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const COV = '          node scripts/verify-mutation-coverage.mjs \\\n';
  const bad = (w, name) => { assert.notEqual(w, wf, `題材が当たっていない: ${name}`); return ciStructureProblems(w); };
  assert.deepEqual(ciStructureProblems(wf), [], `いまの ci.yml を拒んだ: ${ciStructureProblems(wf).join(' / ')}`);
  assert.ok(bad(wf.replace(COV, '          echo node scripts/verify-mutation-coverage.mjs \\\n'), 'echo').length > 0,
    'GXS_MARK.X77 検証器を echo で表示するだけの run を、実行と見なした');
  /* コマンドは行頭に残す（「行頭に無い」の検査が先に止めると、この検査を外しても落ちない） */
  const ARGS = '            receipts/*/mutation-receipt.json --expected-commit "$GITHUB_SHA" --spec test/mutations.json\n';
  assert.ok(bad(wf.replace(COV, `          if false; then\n${COV}`).replace(ARGS, `${ARGS}          fi\n`), 'if 包み').length > 0,
    'GXS_MARK.X78 シェルの if で実行しない run を見逃した');
  assert.ok(bad(wf.replace('        run: node scripts/verify-mutation-receipt.mjs mutation-receipt.json --expected-commit "$GITHUB_SHA" --spec test/mutations.json',
    '        run: node scripts/verify-mutation-receipt.mjs mutation-receipt.json --expected-commit "$GITHUB_SHA" --spec test/mutations.json || true'), '|| true').length > 0,
  '失敗を || true で握りつぶす run を見逃した');
  assert.ok(bad(wf.replace('  mutation-coverage:\n    runs-on: ubuntu-latest\n', '  mutation-coverage:\n    "if": false\n    runs-on: ubuntu-latest\n'), 'ジョブの引用符つきの if').length > 0,
    'GXS_MARK.X79 ジョブの段の引用符つきの "if": false を見逃した');
  assert.ok(bad(wf.replace('      - name: 単体テスト・適合テスト・manifest検査\n', '      - name: 単体テスト・適合テスト・manifest検査\n        if: false\n'), '単体の飛ばし').length > 0,
    'GXS_MARK.X80 Linux の単体試験のステップの if: false を見逃した');
  assert.ok(bad(wf.replace('      - name: 単体テスト（Windows）\n', '      - name: 単体テスト（Windows）\n        shell: bash\n'), 'shell の付け替え').length > 0,
    '必須の手順の shell の付け替えを見逃した');
});

test('CI の構造の読み手が、折り畳まれて表示されるだけの命令を、実行と見なさない（R29-004）', () => {
  /*
   * 第29回監査 R29-004。`run: >` は改行を空白へ畳むので、下の1つ目は `echo npm run test:e2e` になる。
   * 物理行ごとに読んでいた読み手は、2行目を実行される命令と見なして問題 0 件を返した（監査で実測）。
   */
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const E2E = '        run: npm run test:e2e\n';
  const shapes = {
    '折り畳み（>）': '        run: >\n          echo\n          npm run test:e2e\n',
    '折り畳み（>-）': '        run: >-\n          echo\n          npm run test:e2e\n',
    '続きの行のある素の値': '        run: echo\n          npm run test:e2e\n',
    '引用符つきの値': '        run: "echo\n          npm run test:e2e"\n',
    'ヒアドキュメントの中': "        run: |\n          cat <<'EOF'\n          npm run test:e2e\n          EOF\n",
    '閉じない引用符の中': '        run: |\n          echo "\n          npm run test:e2e\n          "\n',
    '命令の前で終わらせる': '        run: |\n          exit 0\n          npm run test:e2e\n'
  };
  for (const [name, run] of Object.entries(shapes)) {
    const w = wf.replace(E2E, run);
    assert.notEqual(w, wf, `題材が当たっていない: ${name}`);
    assert.ok(ciStructureProblems(w).length > 0, `GXS_MARK.X90 実行されない形を、実行と見なした: ${name}`);
  }
  assert.ok(ciStructureProblems(wf.replace(E2E, `${E2E}        working-directory: /tmp\n`)).length > 0,
    'GXS_MARK.X92 別の場所で走らせるステップを、必須の検証と見なした');
  const ARGS = '            receipts/*/mutation-receipt.json';
  assert.ok(wf.includes(ARGS) && ciStructureProblems(wf.replace(ARGS, `            # 途中のコメント\n${ARGS}`)).length > 0,
    'GXS_MARK.X94 続きの行の途中のコメントで引数が切れる命令を見逃した');
  /* 対照: 同じ命令を `run: |` の1行で書いた形は、実行されるので拒まない */
  assert.deepEqual(ciStructureProblems(wf.replace(E2E, '        run: |\n          npm run test:e2e\n')), [], '実行される形を拒んだ');
});

test('CIが、変異の証跡を外から検証している（R25-003）', () => {
  /*
   * ⚠️ ランナーの終了コードだけを信じると、途中で強制終了された run を
   * 「走った」と読んでしまう（SIGKILL では証跡が1つも残らないことを実測）。
   * 証跡を**読む側**が、完了・綺麗な木・件数一致を独立に判定する。
   */
  const wf = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(wf, /verify-mutation-receipt\.mjs/,
    'GXS_MARK.W09 CIが証跡を外から検証していない（ランナーの終了コードだけを信じている）');
  assert.match(wf, /--expected-commit/,
    '証跡がどのコミットを測ったかを、CIが突き合わせていない');
  /* 提出候補は、単体・Windows・変異（の全束）が通ってからでないと作らない */
  assert.match(wf, /needs:\s*\[test, windows, mutation-coverage\]/,
    '提出候補を作るジョブが、単体・Windows・変異の全部を待っていない');
  /*
   * ⚠️ **束に分けたら、覆えているかを数え直す段が要る。**（第26回監査 R26-002 §11）
   * 束を1つ落としても、束の中身が重なっても、走った側の証跡はどれも「完了」に見える。
   * 数え直す段が needs から外れると、提出候補は**測れていない変異があるまま**作られる。
   */
  assert.match(wf, /verify-mutation-coverage\.mjs/,
    'GXS_MARK.W15 束が全体を覆えているかを、CIが数え直していない');
  assert.match(wf, /needs:\s*\[mutations\]/,
    '数え直すジョブが、束のジョブを待っていない');
  assert.match(wf, /--shard \$\{\{ matrix\.shard \}\}\/6/,
    '束の番号と総数が、matrix と噛み合っていない');
  const shards = /shard:\s*\[([^\]]+)\]/.exec(wf);
  assert.ok(shards, '束の一覧が matrix に無い');
  assert.equal(shards[1].split(',').length, 6,
    `束の数が --shard の総数と合っていない: ${shards[1]}`);
});
