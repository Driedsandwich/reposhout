#!/usr/bin/env node
/*
 * 変異対照ランナー
 *   第21回監査 R21-004 で新設
 *   第22回監査 R22-004 で「変異前の対照」を必須にした
 *   第23回監査 R23-001 / R23-002 で「落ちた理由」と「書き込む範囲」を締めた
 *
 * 「その検査は、落ちるべきときに落ちるか」を1件ずつ確かめる。
 *
 * ⚠️ **このランナーが在る理由**
 * 第20回の作業中、面を1件ずつ落とす変異15件が **全件「素通り」と表示された**。
 * 置換の正規表現を誤っていて、**変異が一度も適用されていなかった**。
 *
 *   **当たらなかった変異と、素通りした変異は、出力の見た目が同じ。**
 *
 * ⚠️ **第22回 R22-004 で見つかった、その裏返し**
 * 「終了コードが 0 でなければ検知」としていたので、変異と関係なく失敗するもの
 * （元から落ちる／存在しない／終わらないテスト）が全部「検知」に化けていた。
 * → **変異を当てる前に対象テストを素で1回走らせ**、通らなければ `runner_error`。
 *
 * ⚠️ **第23回 R23-001 で見つかった、さらにその裏返し**
 * 変異前に通っていても、**落ちた理由まで見ていなかった**。隔離した題材で測ると:
 *
 *   意図した検査が落ちた         → 検知（これだけが正しい）
 *   構文が壊れただけ（SyntaxError）→ 検知
 *   import に失敗しただけ         → 検知
 *   読み込み時に例外（setup 失敗） → 検知
 *   **別のテストだけ**が落ちた     → 検知
 *
 * 5つとも同じ「検知」でした。**守りたい検査は無傷なのに、守られていることに
 * なってしまう。** そこで各変異に「どのテストが落ちるはずか」を宣言させ、
 * `not ok` の名前と突き合わせます。宣言が無い変異は `runner_error` にします。
 *
 * ⚠️ **第23回 R23-002**
 * 変異する対象（`m.file`）にはリポジトリ境界の検査が無く、`../outside.txt` を
 * 指すと**リポジトリの外を書き換えて**「検知」と報告していました。
 * また復旧が例外を投げると**証跡が1行も残らず**、書き込んだのに読み戻せなかった
 * 経路は復旧を呼ばないまま `restored: true` と記録していました。
 *
 * 結果は4つに分けて必ず区別する:
 *
 *   applied_and_killed    変異が当たり、**宣言したテストが**落ちた
 *   applied_but_survived  変異が当たったのに、テストが通った（＝検査の穴）
 *   not_applied           変異が当たらなかった（＝**結果は何も言えない**）
 *   runner_error          ランナー側／前提／落ち方の失敗（＝**結果は何も言えない**）
 *
 * 使い方:
 *   npm run test:mutations                          全部
 *   npm run test:mutations -- --id M03              1件だけ
 *   npm run test:mutations -- --receipt out.json    証跡をJSONで残す
 *   npm run test:mutations -- --timeout 5000        1件あたりの上限（既定 300000ms）
 */
import { readFileSync, writeFileSync, renameSync, unlinkSync, lstatSync, realpathSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, isAbsolute, resolve, relative, basename, sep } from 'node:path';
import { countTestName as countDeclaredTestName, testSpanText } from './lib/test-decls.mjs';
import { MARKER_PREFIX, MARKER_RE } from './lib/marker-format.mjs';
import { parseShard, shardOf } from './lib/shard.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER_FILE = fileURLToPath(import.meta.url);
const sha = (s) => createHash('sha256').update(s).digest('hex');

/*
 * ⚠️ **引数を厳格に読む。**（第24回監査 R24-002）
 * 前は `Number(argOf('--timeout') || 300000)` だったので:
 *   ・`--timeout 0` が通り、Node では **0 は「上限なし」**（実測: 打ち切られない）
 *   ・`--timeout abc` が NaN のまま渡り、実行時に ERR_OUT_OF_RANGE で落ちる
 *   ・知らない綴りの引数は黙って無視される
 * 上限は有限の正整数だけ。知らない引数は受け取らない。
 */
const KNOWN_FLAGS = ['--id', '--receipt', '--spec', '--timeout', '--shard'];
const KNOWN_SWITCHES = ['--allow-dirty'];
/* 目印の形は `scripts/lib/marker-format.mjs` に1つだけ置く（第26回監査 R26-001） */
const MAX_TIMEOUT_MS = 3600000;
const argv = process.argv.slice(2);
function parseArgs() {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (KNOWN_SWITCHES.includes(a)) {
      if (out[a] !== undefined) return { error: `${a} が2回ある` };
      out[a] = true;
      continue;
    }
    if (!KNOWN_FLAGS.includes(a)) return { error: `知らない引数: ${a}` };
    if (out[a] !== undefined) return { error: `${a} が2回ある` };
    const v = argv[i + 1];
    /*
     * ⚠️ **次に来るのが引数の名前なら、それは値ではない。**（第26回監査 R26-004）
     * 前は `KNOWN_FLAGS` しか見ていなかったので、`--receipt --allow-dirty` が
     * 「`--allow-dirty` という名前の証跡ファイル」として通り、しかも
     * **汚れた木を許す指定は効かないまま**走っていた（4通りとも実測）。
     */
    /*
     * ⚠️ **知っているかどうかに関わらず、`--` で始まる語は値にしない。**（第27回監査 R27-110）
     * R26-004 は知っている名前だけを外していたので、`--receipt --bogus` が `--bogus` という
     * 名前の証跡ファイルを作って exit 0 だった。そういう名前のファイルは `./--name` と書かせる。
     * **空の値も受け取らない。** `--id ""` は全件、`--receipt ""` は証跡なし、`--spec ""` は
     * 既定の正本へ黙って戻っていた（空の環境変数が展開されたとき、測る範囲が意図と変わる）。
     */
    if (v === undefined || v.startsWith('--')) {
      return { error: `${a} に値が無い（「--」で始まる名前のファイルなら ./--name のように書く）` };
    }
    if (v === '') return { error: `${a} の値が空` };
    out[a] = v;
    i++;
  }
  return { out };
}
const parsed = parseArgs();
if (parsed.error) {
  console.error(`${parsed.error}\n使える引数: ${KNOWN_FLAGS.join(' ')}`);
  process.exit(2);
}
const onlyId = parsed.out['--id'] || null;
const receiptPath = parsed.out['--receipt'] || null;

/*
 * ⚠️ **証跡を書かずに死ぬ経路を残さない。**（第24回監査 R24-002 の続き・N19 で実測）
 * 途中で予期しない例外が出ると、ここまでの分も含めて**証跡が1行も残らなかった**。
 * 受け取る側から見ると「まだ走っていない」と「途中で死んだ」が区別できない
 * （実際、N19 の変異で受け取り側は null を読んで TypeError になり、
 *   守りたい検査は一度も走らなかった）。
 * **JavaScript が普通に終わるとき**（正常終了・未捕捉の例外）は、最後に必ず何か書く。
 * ⚠️ SIGKILL・電源断・ホスト消失では listener 自体が動かないので**保証できない**
 *（第25回監査 R25-003。実測でも SIGKILL では証跡が1つも残らなかった）。
 * その穴は CI 側の `if-no-files-found: error` が外から塞ぐ。
 */
/*
 * ⚠️ **証跡の一生を、名前のついた状態にする。**（第25回 R25-003 / 第26回 R26-003）
 *
 *   none        まだ1バイトも書いていない（ここで倒れたら exit 側が aborted を書く）
 *   running     測っている最中（いまどの変異か・どこまで終えたかを持つ）
 *   settled     最後の1枚を書き終えた（complete か、前提失敗の記録）。**もう触らない**
 *   unwritable  そもそも書けない場所だった。同じ理由で失敗するので、もう試さない
 *
 * 証跡に入る `state` は `running` / `complete` / `aborted` の3つ。
 * **証拠として使えるのは `complete` だけ**。
 *
 * ⚠️ 第25回では `running` を1回書くだけで、**どこまで進んだかを更新していなかった**。
 * 強制終了された証跡を見ても、どの変異の途中でどのファイルが変異したままか
 * 分からない（第26回監査 R26-003）。変異ごとに atomic に書き直す。
 */
/*
 * 相対パスが基準の**外**を指すか（第28回監査 R28-105）。前は `startsWith('..')` で見ていたので、
 * 同じディレクトリの `..notes.md` のような通常の名前まで「外」と読み、出力先の保護を抜けられた。
 * セグメントの境目で見る（`..` そのもの、または `..` の直後が区切り文字のときだけ外）。
 */
function isOutsideRel(rel) {
  return rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../') || isAbsolute(rel);
}
let receiptPhase = 'none';
let currentMutationId = null;
let lastCompletedMutationId = null;
let lastErrorKind = null;
/*
 * ⚠️ **証跡の出力先が入力を指していたら、1バイトも書く前に止まる。**（第27回監査 R27-106）
 * 前は出力先の検査が無く、`--receipt notes.md`（追跡しているファイル）を指すと、その文書を
 * 証跡の JSON で上書きしたうえで exit 0・証拠に使える、と報告した（比較の基準を最初の
 * 書き込みの**後**に取っていたので、上書きした変更が「初めからあった状態」に入った）。
 * 追跡しているファイル・正本・ランナー自身は出力先にさせない。拒んだときは、終了時の処理も
 * 同じ危ない場所へ書かないよう「書けない場所」として扱う。
 */
let receiptRelInRepo = null;   /* 作業ツリーの比較で、証跡そのものの行を外すために使う */
if (receiptPath) {
  /* ⚠️ 実体のパスにそろえてから比べる（macOS の /var は /private/var の別名・題材で実測） */
  const real = (p) => {
    try { return join(realpathSync(dirname(p)), basename(p)); } catch (e) { return p; }
  };
  const rootReal = (() => { try { return realpathSync(ROOT); } catch (e) { return ROOT; } })();
  const abs = real(resolve(receiptPath));
  const rel = relative(rootReal, abs);
  const insideRepo = rel !== '' && !isOutsideRel(rel);
  if (insideRepo) receiptRelInRepo = rel.split('\\').join('/');
  const specAbsForReceipt = real(resolve(ROOT, parsed.out['--spec'] || 'test/mutations.json'));
  const forbidden = [specAbsForReceipt, real(resolve(ROOT, 'scripts/run-mutations.mjs'))];
  const tracked = insideRepo
    && gitOut(['ls-files', '--error-unmatch', '--', rel.split('\\').join('/')]) !== null;
  /*
   * ⚠️ git の管理先（`.git` の中・worktree の実際の管理先・共有の管理先）も出力先にさせない
   *（第28回監査 R28-001。`--receipt .git/config` が事前検査を通り、設定を証跡の JSON で上書きした）。
   */
  const gitDirs = [gitOut(['rev-parse', '--absolute-git-dir']), gitOut(['rev-parse', '--git-common-dir'])]
    .filter(Boolean).map((d) => { try { return realpathSync(resolve(rootReal, d)); } catch (e) { return resolve(rootReal, d); } });
  const insideGitDir = gitDirs.some((d) => abs === d || !isOutsideRel(relative(d, abs)))
    || rel === '.git' || rel.startsWith(`.git${sep}`) || rel.startsWith('.git/');
  if (tracked || insideGitDir || forbidden.includes(abs)) {
    console.error(`★ 証跡の出力先が入力を指している（${receiptPath}）。何も書かずに止まる`);
    receiptPhase = 'unwritable';
    process.exit(2);
  }
}
/*
 * ⚠️ **途中の状態が「完了」に見えないようにする。**（第25回監査 R25-003）
 * 一時ファイルへ書いてから rename する。rename は同じファイルシステム上で
 * 不可分なので、読み手が半分だけ書かれた JSON を読むことがない。
 */
/*
 * ⚠️ 一時ファイルは**新しく作れたときだけ**使う（第28回監査 R28-001）。
 * 前は `${証跡}.tmp-<pid>` へ普通に書いていたので、その名前に symlink を置かれると
 * リンク先（追跡中の文書など）を書き換えた。名前に乱数を足し、`wx`（無ければ作る・あれば失敗。
 * symlink も辿らない）で作る。失敗しても**自分が作っていない物は消さない**。
 */
function saveReceipt(obj) {
  if (!receiptPath) return true;
  const tmp = `${receiptPath}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  let created = false;
  try {
    writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { flag: 'wx' });
    created = true;
    renameSync(tmp, receiptPath);
    return true;
  } catch (e) {
    if (created) { try { unlinkSync(tmp); } catch (e2) { /* 消せなくても本題ではない */ } }
    console.error(`★ 証跡を書けなかった: ${receiptPath}\n  ${e && e.message}`);
    return false;
  }
}
process.on('exit', (code) => {
  /*
   * ⚠️ 最後の1枚を書き終えているなら、上書きしない（前提失敗の記録を消さないため）。
   * 書けない場所だと分かっているなら、ここで書いても同じ理由で失敗するので試さない。
   * ⚠️ 書き方は **saveReceipt と同じ（一時ファイル→rename）**にする。
   * 第25回はここだけ直接 writeFileSync していて、`state` も持っていなかった（R26-003）。
   */
  if (!receiptPath || receiptPhase === 'settled' || receiptPhase === 'unwritable') return;
  saveReceipt({
    spec: parsed.out['--spec'] || 'test/mutations.json',
    state: 'aborted', precondition: 'aborted', evidenceEligible: false, total: 0,
    currentMutationId, lastCompletedMutationId, errorKind: lastErrorKind,
    error: `証跡を完了させる前に終了した（exit ${code}）。結果は何も言えない`,
    results: []
  });
});
/*
 * 倒れ方の種類だけ覚えて、**既定どおり**落ちる（握りつぶさない）。
 * これが無いと aborted の証跡に「なぜ倒れたか」が1文字も残らない（R26-003）。
 */
process.on('uncaughtException', (e) => {
  lastErrorKind = (e && (e.code || e.name)) || 'Error';
  console.error(e && e.stack ? e.stack : String(e));
  process.exit(1);
});
const specPath = parsed.out['--spec'] || 'test/mutations.json';
let timeoutMs = 300000;
if (parsed.out['--timeout'] !== undefined) {
  const raw = parsed.out['--timeout'];
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0 || n > MAX_TIMEOUT_MS) {
    console.error(`--timeout は 1〜${MAX_TIMEOUT_MS} の整数（受け取った値: ${JSON.stringify(raw)}）`
      + '\n※ 0 は Node では「上限なし」になるので受け付けない');
    process.exit(2);
  }
  timeoutMs = n;
}

/* --spec は絶対パスでも渡せる（対照用の定義を repo の外へ置けるため）。
   ただし **spec が指す対象は repo の中だけ**（下の validatePath）。 */
const specFile = isAbsolute(specPath) ? specPath : join(ROOT, specPath);
const specText = readFileSync(specFile, 'utf8');
const spec = JSON.parse(specText);
/* ⚠️ IDが重複していると、証跡のどの行がどの変異か決まらない（第24回監査 R24-001） */
const idCount = {};
for (const m of spec.mutations) idCount[m.id] = (idCount[m.id] || 0) + 1;
const dupIds = Object.keys(idCount).filter((k) => idCount[k] > 1);
if (dupIds.length) {
  console.error(`変異IDが重複している: ${dupIds.join(' ')}`);
  process.exit(2);
}

/*
 * 束に分けて走らせる（第26回監査 R26-002 §11）。
 * ⚠️ **代表を選ぶのではない。** 全部の束を必ず走らせ、
 * 読む側（検証器）が「どのIDもちょうど1回」を自分で数え直す。
 * ⚠️ `--id` と併用させない——1件だけ測っているのか束を測っているのか、
 * 証跡から決まらなくなる。
 */
let shard = null;
if (parsed.out['--shard'] !== undefined) {
  if (onlyId) {
    console.error('--id と --shard は同時に使えない（何を測ったか決まらない）');
    process.exit(2);
  }
  const s = parseShard(parsed.out['--shard']);
  if (s.error) { console.error(s.error); process.exit(2); }
  shard = s;
}

const mutations = spec.mutations.filter((m) => {
  if (onlyId) return m.id === onlyId;
  if (shard) return shardOf(m.id, shard.total) === shard.index - 1;
  return true;
});
if (!mutations.length) {
  console.error(shard
    ? `変異が1件も選ばれていない（--shard ${shard.index}/${shard.total}）`
    : `変異が1件も選ばれていない（--id ${onlyId}）`);
  process.exit(2);
}

const startedAt = new Date().toISOString();

function gitOut(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (e) {
    return null;
  }
}
const gitStatusStart = gitOut(['status', '--porcelain']);
const sourceCommit = gitOut(['rev-parse', 'HEAD']);
const sourceTree = gitOut(['rev-parse', 'HEAD^{tree}']);
/*
 * ⚠️ **由来が取れないまま成功させない。**（第24回監査 R24-002）
 * `gitOut` は git の失敗をすべて null に変えるので、`.git` の無い複製や
 * git の入っていない環境でも、commit も tree も dirty も null のまま走り切り、
 * 最後の条件（`workspaceUnchanged !== false`）は **null を成功側**として扱っていた。
 * 何を測ったのか言えない証跡は、証跡ではない。
 */
/*
 * ⚠️ **測る前から汚れている木では、証跡を作らない。**（第25回監査 R25-002）
 * 前は `workingTreeDirty` を記録するだけで、成功条件は
 * 「実行前後で同じか」だけを見ていた。**汚れたまま戻れば成功**なので、
 * `sourceCommit` / `sourceTree` が指すバイト列と、実際に測ったバイト列が違う。
 * 第三者はそのコミットから証跡を再現できない。
 * 手元で試すときだけ `--allow-dirty` を明示し、その証跡は証拠にしない。
 */
const allowDirty = parsed.out['--allow-dirty'] === true;
if (gitStatusStart !== null && gitStatusStart !== '' && !allowDirty) {
  const msg = '測る前から作業ツリーが汚れている。'
    + 'commit した状態で走らせるか、手元で試すだけなら --allow-dirty を付ける';
  console.error(`★ ${msg}\n${gitStatusStart.split('\n').slice(0, 10).join('\n')}`);
  saveReceipt({
    spec: specPath, state: 'aborted', total: 0, precondition: 'failed', error: msg,
    evidenceEligible: false,
    provenance: { sourceCommit, sourceTree, workingTreeDirty: true,
      nodeVersion: process.version, platform: process.platform, timeoutMs,
      startedAt, completedAt: new Date().toISOString() },
    results: []
  });
  receiptPhase = 'settled';        /* 前提失敗の記録を、exit 側に上書きさせない */
  process.exit(2);
}

if (sourceCommit === null || sourceTree === null || gitStatusStart === null) {
  const missing = [['sourceCommit', sourceCommit], ['sourceTree', sourceTree],
    ['gitStatus', gitStatusStart]].filter(([, v]) => v === null).map(([k]) => k);
  const msg = `git から由来を取れない（${missing.join(' / ')}）。何を測ったか言えないので走らない`;
  console.error(`★ ${msg}`);
  saveReceipt({
    spec: specPath, state: 'aborted', total: 0, precondition: 'failed', error: msg,
    provenance: { sourceCommit, sourceTree, nodeVersion: process.version,
      platform: process.platform, timeoutMs, startedAt, completedAt: new Date().toISOString() },
    results: []
  });
  receiptPhase = 'settled';        /* 同上 */
  process.exit(2);
}
const provenance = {
  sourceCommit,
  sourceTree,
  workingTreeDirty: gitStatusStart !== '',
  runnerSha256: sha(readFileSync(RUNNER_FILE, 'utf8')),
  specSha256: sha(specText),
  nodeVersion: process.version,
  platform: process.platform,
  timeoutMs
};

/* ------------------------------------------------------------------
 * 書き込んでよい場所（第23回監査 R23-002）
 * ------------------------------------------------------------------
 * `m.file`（変異させる対象）と `m.test`（走らせるテスト）の**両方**に当てる。
 * 前は `m.test` にしか当てていなかったので、`m.file: '../outside.txt'` で
 * リポジトリの外を書き換えられた（隔離した題材で実測）。
 *
 * symlink は **realpath より先に lstat で弾く**——realpath は追ってしまうので、
 * 「repo の中の symlink が外を指している」形を見逃す。
 */
const REAL_ROOT = (() => {
  try { return realpathSync(ROOT); } catch (e) { return ROOT; }
})();

function validatePath(rel, label) {
  if (typeof rel !== 'string' || !rel) return `${label} が指定されていない`;
  if (isAbsolute(rel)) return `${label} に絶対パスは使えない: ${rel}`;
  const abs = resolve(ROOT, rel);
  let st;
  try {
    st = lstatSync(abs);
  } catch (e) {
    return `${label} のファイルが無い: ${rel}`;
  }
  if (st.isSymbolicLink()) return `${label} が symlink を指している: ${rel}`;
  if (!st.isFile()) return `${label} が通常ファイルでない: ${rel}`;
  /*
   * ⚠️ **hardlink は字面でも realpath でも中に見える。**（第27回監査 R27-107）
   * 外の名前と実体を共有していると、変異を書いた瞬間に外のファイルも変わる。
   */
  if (st.nlink > 1) return `${label} が他の名前と実体を共有している（hardlink・${st.nlink} 個）: ${rel}`;
  let real;
  try {
    real = realpathSync(abs);
  } catch (e) {
    return `${label} の実体を解決できない: ${rel}`;
  }
  const inside = relative(REAL_ROOT, real);
  if (inside === '' || isOutsideRel(inside)) {
    return `${label} がリポジトリの外を指している: ${rel}`;
  }
  return null;
}

/*
 * ⚠️ **同じ名前のテストが2つあると、どちらが落ちたか決まらない。**（第24回監査 R24-001）
 * 守りたい方は通り、無関係な同名だけが落ちても、名前の一致は成立してしまう。
 * 走らせる前に、対象ファイルの中で宣言名が一意であることを確かめる。
 */
/*
 * ⚠️ 宣言を探す読み手は `scripts/lib/test-decls.mjs` に1つだけ置く（第26回 R26-001）。
 * 素の正規表現だと、**題材としてテンプレート文字列の中に書いたテスト宣言**まで
 * 本物として数える（実測: `test/mutation-runner.test.mjs` で 50 対 35）。
 * そのせいで対象テストの範囲が題材の位置で切れ、assertion に置いた目印が
 * 「テストの外」に見えていた。
 */
const fileTextCache = new Map();
function readTestSource(rel) {
  if (!fileTextCache.has(rel)) {
    try { fileTextCache.set(rel, readFileSync(resolve(ROOT, rel), 'utf8')); }
    catch (e) { fileTextCache.set(rel, null); }
  }
  return fileTextCache.get(rel);
}
/* 対象テストのソースに、その文字列がいくつあるか（目印の一意性を静的に見る） */
function countInFile(rel, needle) {
  const src = readTestSource(rel);
  return src === null ? 0 : src.split(needle).length - 1;
}

function countTestName(rel, want) {
  const src = readTestSource(rel);
  return src === null ? 0 : countDeclaredTestName(src, want);
}

/*
 * ⚠️ **テストを起動する環境を、必ず素にする。**（第22回監査 R22-004 の作業中に発見）
 * `node --test` は、自分が別の test runner の子だと判断すると（`NODE_TEST_CONTEXT`）
 * **失敗しても終了コード 0 で終わる**。自己検査がまさにその形で起動するので、
 * 剥がさないと**すべての変異が「素通り」に化ける**。
 */
const CHILD_ENV = (() => {
  const e = { ...process.env };
  delete e.NODE_TEST_CONTEXT;
  delete e.NODE_OPTIONS;
  return e;
})();

/* ------------------------------------------------------------------
 * 落ち方を読む（第23回監査 R23-001）
 * ------------------------------------------------------------------
 * ⚠️ 見分け方は**実測してから**書いた（2026-08-12・Node 22）。
 *
 *   assertion が落ちた   → `not ok N - <テストの名前>`（他のテストは通る）
 *   SyntaxError          → `not ok 1 - <テストファイルのパス>` ＋ `# SyntaxError:`
 *   import に失敗        → `not ok 1 - <テストファイルのパス>` ＋ `ERR_MODULE_NOT_FOUND`
 *   読み込み時の例外     → `not ok 1 - <テストファイルのパス>`（pass 0）
 *
 * つまり**ファイルごと読めなかったときは、落ちた名前がテストファイルのパスになる**。
 * ここが assertion 失敗との境目。想像で書くと、この境目を取り違える。
 */
const NOT_OK = /^(\s*)not ok \d+ - (.+?)\s*$/gm;

/*
 * ⚠️ **名前が一致しただけでは「その検査が落とした」と言えない。**（第24回監査 R24-001）
 * 宣言したテストが落ちていても、実際には
 *   ・正本の JSON が壊れて `JSON.parse` が投げた（SyntaxError）
 *   ・null/undefined を読んで TypeError
 *   ・unhandledRejection
 * ということがある。その場合、**守りたい assertion は一度も走っていない**。
 * 111件を1件ずつ測って、5件がこれだった。
 *
 * TAP は `not ok` の直後の YAML に `failureType` / `code` / `name` を書く。
 * そこまで読んで、`AssertionError`（`ERR_ASSERTION`）だけを検知として認める。
 *
 * ⚠️ **読むのは診断の最上位のキーだけ**（第26回監査 R26-002 の作業中に発見）。
 * Node は落ちた値を `actual: |-` のブロックスカラーで出す。その本文が
 * ワークフロー定義やソースだと、中に `name:` / `code:` の行が入る:
 *
 *     code: 'ERR_ASSERTION'
 *     name: 'AssertionError'
 *     actual: |-
 *       with:
 *         name: mutation-receipt-…      ← 字下げを見ないと、これをキーとして拾う
 *
 * 以前は `^name:` を字下げなしで拾っていたので、**本文の値が落ち方を上書き**
 * していた。本番の189件のうち5件（N30・M32・W09・S27 は ci.yml、W14 は
 * ランナー自身の本文）がこれを踏み、ランナーは「検知」、外の検証器は
 * 「assertion として落ちたことになっていない」と読んだ＝CI が進めなくなった。
 * 診断は `---` で開き `...` で閉じる。**開きと同じ字下げの行だけ**をキーにする。
 */
/*
 * 目印は **assertion に明示したメッセージ**の中にあるときだけ数える（第28回監査 R28-106）。
 * Node は、メッセージの無い assertion では本文を自動の見出し（`Expected values to be …`・
 * `The expression evaluated to a falsy value:` など）で始め、メッセージがあってもその後ろに比べた値の
 * 差分（`+ actual - expected` 以下）を付ける。Map・Set の要素は actual／expected の欄に出ず、
 * この差分の中にだけ出る（Node 22 で実測）。差分や自動の見出しにある目印は、目印を持つ assertion が
 * 落ちた証拠にならない。
 */
const GENERATED_HEADS = [/^Expected values to be /, /^Expected "actual" /, /^The expression evaluated to a falsy value/,
  /^Values have same structure but are not reference-equal/, /^Values identical but not reference-equal/,
  /^The input did not match the regular expression/, /^The input was expected to not match/];
function explicitMessage(body) {
  const text = String(body || '');
  /*
   * `Missing expected rejection: <メッセージ>`・`Got unwanted exception: <メッセージ>` は、明示のメッセージを
   * 見出しの後ろに付ける（Node 22 で実測）。後者は投げた側の文（`Actual message:` 以下）を明示の部分に入れない。
   */
  if (/^Got unwanted (?:exception|rejection)/.test(text)) return text.split('\nActual message:')[0];
  if (GENERATED_HEADS.some((re) => re.test(text.split('\n')[0]))) return '';
  const legend = text.indexOf('\n+ actual - expected');
  return legend >= 0 ? text.slice(0, legend) : text;
}
function failureDetails(output) {
  const lines = output.split('\n');
  const out = [];
  const indentOf = (l) => l.length - l.trimStart().length;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)not ok \d+ - (.+?)\s*$/.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    const rec = { name: m[2].trim(), failureType: null, code: null, errName: null, body: '', values: '' };
    /*
     * ⚠️ **その `not ok` の中だけ**を読む（第25回監査 R25-001）。
     * 目印を出力全体から探すと、別のテストが出した同じ文字列で満たされてしまう。
     */
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    const open = j < lines.length ? /^(\s*)---\s*$/.exec(lines[j]) : null;
    /* 診断が付いていない `not ok` は、落ち方を何も名乗れない（＝検知にしない） */
    if (open && open[1].length > indent) {
      const keyIndent = open[1].length;
      const body = [];
      const values = [];   /* 比べた値（actual / expected）。目印がここに出ても検知にしない（R27-104） */
      let inError = false;
      let inValue = false;
      for (let k = j + 1; k < lines.length; k++) {
        const l = lines[k];
        const t = l.trim();
        if (!t) { if (inError) body.push(''); continue; }
        const ind = indentOf(l);
        /*
         * キーより深い行は、キーではなく**値の中身**（ブロックスカラー・入れ子）。
         * `error:` のブロックスカラーのときだけ本文として拾い、他は読み飛ばす。
         */
        if (ind > keyIndent) {
          if (inError) body.push(l.slice(keyIndent + 2));
          else if (inValue) values.push(l.slice(keyIndent + 2));
          continue;
        }
        inError = false;
        inValue = false;
        if (ind < keyIndent || t === '...' || t === '---') break;
        let g;
        if (/^error:\s*[|>][-+]?\s*$/.test(t)) { inError = true; continue; }
        /*
         * 値が次の行から始まる形も比べた値として読む（第28回監査 R28-002）。Node はオブジェクト・配列・
         * 入れ子を `actual:` の後ろを空にして、字下げした行で出す（配列は添字のキーになる・実測）。
         */
        if (/^(?:actual|expected):\s*(?:[|>][-+]?)?\s*$/.test(t)) { inValue = true; continue; }
        if ((g = /^(?:actual|expected):\s*(.+)$/.exec(t))) { values.push(g[1]); continue; }
        if ((g = /^error:\s*(.+)$/.exec(t))) body.push(g[1].replace(/^'|'$/g, ''));
        else if ((g = /^failureType:\s*'?([^']+)'?/.exec(t))) rec.failureType = g[1];
        else if ((g = /^code:\s*'?([^']+)'?/.exec(t))) rec.code = g[1];
        else if ((g = /^name:\s*'?([^']+)'?/.exec(t))) rec.errName = g[1];
      }
      rec.body = body.join('\n');
      rec.values = values.join('\n');
    }
    out.push(rec);
  }
  return out;
}
/*
 * ⚠️ **`code` と `name` の両方**が揃って初めて assertion と認める（第26回監査 R26-002 の作業中に発見）。
 * 以前は OR で、片方だけで認めていた。外から読む検証器
 * （verify-mutation-receipt.mjs）は AND なので、同じ証跡をランナーは「検知」、
 * 検証器は「証拠にならない」と読む——片方だけ直しても噛み合わない。
 * **厳しい側（AND）へ揃える**: Node 22.22.3 実測で、assert.ok / strictEqual /
 * deepStrictEqual / match / fail / throws はどれも `code: 'ERR_ASSERTION'` と
 * `name: 'AssertionError'` を必ず両方出す。片方だけの失敗は assertion を
 * 名乗るだけの別の例外（`e.code = 'ERR_ASSERTION'` を持たせた TypeError 等）で、
 * 守りたい assertion は一度も走っていない。
 */
const isAssertionFailure = (f) => !!f && f.errName === 'AssertionError' && f.code === 'ERR_ASSERTION';

/*
 * 実際の落ち方を、宣言できる語へ落とす。
 * 既定は `assertion` で、それ以外を検知にしたいときは**変異の側で宣言させる**
 * （`expectedFailure.kind` ＋ 理由）。宣言の無い種類は検知にしない。
 *
 * ⚠️ **`failureType` を先に見る**（第25回監査 R25-001）。
 * 未処理の rejection の中で assertion が落ちると、TAP は
 *   failureType: unhandledRejection / code: ERR_ASSERTION / name: AssertionError
 * を**同時に**出す（Node 22 実測）。error 名や code を先に見ると、
 * **テスト本体では一度も assertion を通っていない**のに assertion と分類できてしまう。
 */
const ALLOWED_KINDS = ['assertion', 'unhandledRejection'];
function actualKind(f) {
  if (!f) return 'unknown';
  if (f.failureType === 'unhandledRejection') return 'unhandledRejection';
  if (f.failureType === 'testCodeFailure' && isAssertionFailure(f)) return 'assertion';
  if (!f.failureType && isAssertionFailure(f)) return 'assertion';
  return f.errName || f.failureType || 'unknown';
}

function parseFailure(rel, output) {
  const details = failureDetails(output);
  const names = details.map((d) => d.name);

  /*
   * ⚠️ **区切り文字と絶対パスに依らず判定する。**（Windows の CI で実測）
   * `test/guard.test.mjs` を、Windows の node は `test\guard.test.mjs` の形で
   * 報告する。前は「文字列が一致するか」で見ていたので**対象ファイルだと
   * 気づけず**、SyntaxError を「別のテストが落ちた」と読み違えていた。
   * 区切りを `/` へ揃え、末尾一致でも認める。
   */
  const norm = (x) => String(x).replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const relN = norm(rel), baseN = norm(basename(rel));
  const isTargetFile = (n) => {
    const x = norm(n);
    return x === relN || x === baseN || x.endsWith('/' + relN) || x.endsWith('/' + baseN);
  };
  const bootstrap = names.filter(isTargetFile);
  const testNames = names.filter((n) => !isTargetFile(n));

  let kind;
  if (bootstrap.length) {
    if (/SyntaxError/.test(output)) kind = 'syntax_error';
    else if (/ERR_MODULE_NOT_FOUND|Cannot find module|ERR_UNKNOWN_FILE_EXTENSION|ERR_UNSUPPORTED_DIR_IMPORT/.test(output)) kind = 'module_resolution_error';
    else kind = 'bootstrap_error';
  } else if (testNames.length) {
    kind = 'assertion_failure';
  } else {
    kind = 'no_failure_reported';
  }
  /*
   * ⚠️ **生の本文を証跡へ載せない**（第23回監査 R23-002 で塞いだ穴を戻さない）。
   * 目印の照合は生の本文で行い、**残すのは伏字にしたもの**だけにする。
   */
  return { failureKind: kind, failedTestNames: testNames, bootstrapNames: bootstrap,
    failedTests: details.filter((d) => !isTargetFile(d.name)) };
}

/*
 * 診断の一部だけを、伏せてから残す（絶対パスと資格情報らしき列を消す）。
 *
 * ⚠️ 最初は「`#` で始まる行」を先頭から12行取っていたが、それは
 * `# Subtest: …` の見出しばかりで、**なぜ落ちたのかが1行も入らなかった**。
 * 落ちた所の情報（`location:` / `error:` / `code:` / `failureType:`）と、
 * 見出しではない `#` の行（SyntaxError などの診断）を集める。
 */
function sanitizeDiagnostic(output, limit = 600) {
  /*
   * ⚠️ `error:` の**中身**は次の行から始まる（TAP のブロック）。見出しの行だけを
   * 集めていたので、**落ちた理由の本文が1文字も入っていなかった**
   * （伏字の検査が、当たるものが無いまま通っていた——変異 P25 で判明）。
   */
  const all = output.split('\n');
  const lines = [];
  for (let i = 0; i < all.length; i++) {
    const l = all[i];
    const head = /^\s*(location:|error:|code:|failureType:)/.test(l);
    const diag = /^\s*#/.test(l)
      && !/^\s*# (Subtest:|tests |pass |fail |cancelled |skipped |todo |duration_ms)/.test(l);
    if (!head && !diag) continue;
    lines.push(l);
    if (/^\s*error:/.test(l)) {
      const indent = l.length - l.trimStart().length;
      for (let j = i + 1; j < all.length && lines.length < 24; j++) {
        const b = all[j];
        if (!b.trim()) continue;
        if (b.length - b.trimStart().length <= indent) break;
        lines.push(b);
      }
    }
  }
  return maskSecrets(lines.slice(0, 24).join('\n'), limit);
}

/*
 * 伏字だけを行う（第25回監査 R25-001）。
 * ⚠️ `sanitizeDiagnostic` は **TAP の形から本文を抜き出す**器なので、
 * すでに抜き出した本文に通すと**空になる**（実測: matchedBody が 152 件とも空だった）。
 * 伏字の規則はここ一箇所に持たせ、両方から呼ぶ。
 */
function maskSecrets(text, limit = 600) {
  /* ⚠️ `/` だけ見ていたので、Windows の `D:\a\…` が伏せられていなかった（CIで実測） */
  text = text.replace(/(\/[^\s'"]+){2,}/g, '<path>');
  /* ⚠️ 2つの規則で同じ入力を覆っていたので、片方を外しても何も起きなかった
     （変異 P25 が素通り）。**1つにまとめて**、外したら落ちるようにする */
  text = text.replace(/(?:[A-Za-z]:)?(?:\\[^\s'"\\]+){2,}/g, '<path>');
  text = text.replace(/[A-Za-z0-9_-]{24,}/g, '<token>');
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

/* テストを1回走らせ、プロセスの終わり方と落ち方まで記録する */
function runTest(rel) {
  const out = { exitCode: null, signal: null, timedOut: false, spawnError: null,
    stdoutSha256: null, stderrSha256: null };
  let stdout = '', stderr = '';
  try {
    // 失敗の診断を TAP で読むため、Node の既定の出力形式に任せない。
    stdout = execFileSync(process.execPath, ['--test', '--test-reporter=tap', rel],
      { cwd: ROOT, stdio: 'pipe', timeout: timeoutMs, encoding: 'utf8', env: CHILD_ENV }) || '';
    out.exitCode = 0;
    out.passed = true;
  } catch (e) {
    out.exitCode = typeof e.status === 'number' ? e.status : null;
    out.signal = e.signal || null;
    /*
     * ⚠️ 上限で打ち切ったことは `killed` や `signal` では見分けられない。
     * Node 22 の実測は status=1 / signal=null / killed=undefined / code='ETIMEDOUT'。
     */
    out.timedOut = e.code === 'ETIMEDOUT' || e.killed === true || e.signal === 'SIGTERM';
    if (e.code && e.code !== 'ETIMEDOUT' && typeof e.status !== 'number') out.spawnError = String(e.code);
    stdout = String(e.stdout || '');
    stderr = String(e.stderr || '');
    out.passed = false;
  }
  out.stdoutSha256 = sha(stdout);
  out.stderrSha256 = sha(stderr);
  const combined = `${stdout}\n${stderr}`;
  Object.assign(out, parseFailure(rel, combined));
  out.sanitizedDiagnostic = out.passed ? null : sanitizeDiagnostic(combined);
  return out;
}

/*
 * 変異前の対照。同じ対象テストは1回だけ走らせて覚える。
 * 覚えてよいのは「毎回きちんと元へ戻せている」あいだだけ。
 */
const baselineCache = new Map();
function baselineFor(rel) {
  if (!baselineCache.has(rel)) baselineCache.set(rel, runTest(rel));
  return baselineCache.get(rel);
}

/* 対象ファイルを読み、期待した回数だけ現れることを確かめてから**全部**置換する */
/*
 * ⚠️ 書き込んだ事実は、**この変数**にだけ持たせる。
 * applyMutation の途中で例外が出ても finally から辿れるようにするため
 * （戻り値に持たせると、throw したときに誰も知らないまま変異が残る）。
 */
let pendingWrite = null;

function applyMutation(m) {
  const path = join(ROOT, m.file);
  const before = readFileSync(path, 'utf8');
  const parts = before.split(m.find);
  const actualMatches = parts.length - 1;
  const expected = m.expectMatches === undefined ? 1 : m.expectMatches;

  if (actualMatches !== expected) {
    return { applied: false, wrote: false, before, actualMatches, expected, replacements: 0,
      why: `一致数が期待と違う（期待 ${expected} / 実際 ${actualMatches}）` };
  }
  /*
   * ⚠️ `String.prototype.replace` に文字列を渡すと最初の1個しか置換しない。
   * split/join で**期待した数だけ**置き換え、実際に置き換えた数を記録する。
   */
  const after = parts.join(m.replace);
  /*
   * ⚠️ **置き残しを数える。**（第23回監査 R23-001 の作業中に発見）
   * 「1個だけ置換する」旧挙動へ戻す変異が素通りした——置換した数を
   * 一致数から計算していたので、実際に置き換わったかを見ていなかった。
   * 置換後に `find` が残っていたら、期待した数だけ当たっていない。
   * （`replace` の中に `find` を含む変異だけは、残って当たり前なので除く）
   */
  const remainingAfter = after.split(m.find).length - 1;
  if (remainingAfter !== 0 && !m.replace.includes(m.find)) {
    return { applied: false, wrote: false, before, actualMatches, expected, replacements: 0,
      remainingAfter,
      why: `置き換え残しがある（${remainingAfter} 箇所）。期待した数だけ当たっていない` };
  }
  if (after === before) {
    return { applied: false, wrote: false, before, actualMatches, expected, replacements: 0,
      why: '置換しても中身が変わらなかった' };
  }
  pendingWrite = { file: m.file, before };
  writeFileSync(path, after);
  const readBack = readFileSync(path, 'utf8');
  if (readBack !== after) {
    /*
     * ⚠️ **もう書いてしまっている。**（第23回監査 R23-002）
     * 前はここを `not_applied` かつ `restored: true` として、復旧を呼ばずに
     * 次へ進んでいた——ファイルは変異したまま、証跡は「戻した」と言っていた。
     */
    return { applied: false, wrote: true, before, after, actualMatches, expected,
      replacements: actualMatches, readbackSha256: sha(readBack),
      why: '書き込んだ内容が読み戻せない' };
  }
  return { applied: true, wrote: true, before, after, actualMatches, expected,
    replacements: actualMatches, remainingAfter };
}

function restoreExact(m, before) {
  const path = join(ROOT, m.file);
  writeFileSync(path, before);
  return readFileSync(path, 'utf8') === before;
}

/*
 * ⚠️ **測り始める前に「走っている」と書く。**（第25回監査 R25-003）
 * これが無いと、途中で強制終了された痕跡が「まだ始まっていない」と区別できない。
 * 正常に終わったときだけ state=complete へ置き換える。
 */
function saveRunning() {
  return saveReceipt({
    spec: specPath, state: 'running', evidenceEligible: !allowDirty,
    startedAt, currentMutationId, lastCompletedMutationId, shard,
    provenance: { ...provenance }, total: mutations.length, results: []
  });
}
/*
 * ⚠️ **「走っている」を置けなかったら、1件も測らない。**（第26回監査 R26-003）
 * 前は書き込みの成否を見ずに測り始めていたので、証跡を置けない場所を指したまま
 * 全部走り、最後に「書けなかった」とだけ言っていた。**測る前に残す**という
 * 設計が成り立っていない（この時点ではまだ何も書けていないので、
 * 対象のファイルには1バイトも残らない）。
 */
/*
 * ⚠️ 実行前後の比較の基準は、**最初に証跡を書く前**に取る（第27回監査 R27-106）。
 * 前は書いた後に取っていたので、出力先が追跡中のファイルだと、その上書きが基準に入って
 * 「作業ツリーは変わっていない」になった。比べるときに外すのは、証跡そのもの
 *（未追跡の1行）だけ。未追跡のフォルダが「?? out/」とまとめて出ると外せないので、
 * 未追跡はファイル1件ずつ出させる。
 */
const workspaceBaseline = gitOut(['status', '--porcelain', '--untracked-files=all']);
const receiptRelForStatus = receiptRelInRepo;
const withoutOwnReceipt = (st) => st === null ? null : st.split('\n')
  .filter((l) => !(receiptRelForStatus && l === `?? ${receiptRelForStatus}`)).join('\n');

if (!saveRunning()) {
  console.error('★ 測る前に「走っている」と書けなかった。1件も測らずに止まる');
  receiptPhase = 'unwritable';     /* 同じ理由で失敗するので、exit 側でも試さない */
  process.exit(2);
}
receiptPhase = 'running';


const results = [];
let fatal = null;

for (const m of mutations) {
  /*
   * ⚠️ **どこまで進んだかを、その都度残す。**（第26回監査 R26-003）
   * `currentMutationId` は「いま手を付けている1件」、`lastCompletedMutationId` は
   * 「復旧まで終わった直前の1件」。強制終了されたとき、**どのファイルが変異したまま
   * 残っているか**を証跡から名指しできるようにするため。
   */
  /*
   * ⚠️ **「復旧まで終わった」と言えるのは、直前の結果が戻せていたときだけ。**（第27回監査 R27-105）
   * ⚠️ **進み具合を書けなければ、新しい変異を当てない。** 前は初回だけ戻り値を見て、
   * 2件目からは無視していたので、置き場が一時的に書けなくなると証跡は前の変異のまま、
   * 次の変異を当て、後で置き場が戻ると complete・証拠に使える、で終わっていた。
   * 強制終了されたら、どのファイルが変異したままか証跡から名指しできない。
   */
  const prev = results.length ? results[results.length - 1] : null;
  if (currentMutationId !== null && prev && prev.id === currentMutationId && prev.restored === true) {
    lastCompletedMutationId = currentMutationId;
  }
  currentMutationId = m.id;
  if (!saveRunning()) {
    fatal = 'progress_save_failed';
    currentMutationId = null;          /* この変異にはまだ手を付けていない */
    console.error(`★ 進み具合を証跡へ書けなかった。${m.id} 以降は当てずに止まる`);
    break;
  }

  const base = { id: m.id, file: m.file, desc: m.desc, test: m.test,
    expectedFailure: m.expectedFailure || null };

  /* ① 変異する対象と対象テストの両方が、書いてよい場所にあるか */
  const problem = validatePath(m.file, '変異する対象') || validatePath(m.test, '対象テスト');
  if (problem) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'target_rejected',
      error: problem, restored: true });
    continue;
  }

  /* ② どのテストが落ちるはずかを宣言していること（宣言が無ければ測れない） */
  if (!m.expectedFailure || typeof m.expectedFailure.testName !== 'string'
      || !m.expectedFailure.testName.trim()) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'expectation_missing',
      error: 'expectedFailure.testName が宣言されていない（何が落ちれば正解か決まらない）',
      restored: true });
    continue;
  }
  /*
   * 落ち方の種類も宣言できる（既定は assertion）。assertion 以外を検知にしたいなら、
   * **なぜそれが欠陥の姿なのか**を書かせる。書かせないと、ただの逃げ道になる。
   */
  const want0 = m.expectedFailure.testName.trim();
  const wantKind = m.expectedFailure.kind || 'assertion';
  if (!ALLOWED_KINDS.includes(wantKind)) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'expectation_invalid',
      error: `expectedFailure.kind が不正: ${wantKind}`, restored: true });
    continue;
  }
  if (wantKind !== 'assertion'
      && !(typeof m.expectedFailure.why === 'string' && m.expectedFailure.why.trim().length >= 10)) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'expectation_invalid',
      error: `assertion 以外（${wantKind}）を検知にするなら、理由（why）を書く`, restored: true });
    continue;
  }

  /*
   * ⚠️ **どの assertion が落ちたのかまで決める。**（第25回監査 R25-001）
   * 一意なテスト名の中に独立した assertion が2つあると、守りたい方が通って
   * 無関係な方だけが落ちても、名前と種類は一致してしまう。
   * 変異ごとに「その assertion のメッセージにしか出ない目印」を宣言させ、
   * **その `not ok` の本文の中だけ**で照合する。
   */
  /*
   * 宣言した名前が、対象ファイルの中で一意であること。
   * ⚠️ **目印より先に見る**（第26回監査 R26-001 の作業中に判明）。同名が2つあると
   * 「どのテストの範囲か」も決まらないので、後ろの目印の検査が
   * `expectation_invalid` を先に返し、**同名だと気づけない診断になっていた**。
   */
  const nameCount = countTestName(m.test, want0);
  if (nameCount !== 1) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'duplicate_test_name',
      error: nameCount === 0
        ? `宣言した名前のテストが ${m.test} に無い`
        : `宣言した名前のテストが ${m.test} に ${nameCount} 件ある（どれが落ちたか決まらない）`,
      restored: true });
    continue;
  }

  const marker = m.expectedFailure.diagnosticMarker;
  /*
   * ⚠️ **第26回監査 R26-001 で分かった、ここの穴**
   * 前は「6文字以上」「対象ファイルの中で1回」しか見ていなかった。実測すると、
   * P18／P19 の目印 `xpected ` は
   *   ・**対象テストには1文字も無く**、無関係な別テストの
   *     `throw new Error('unexpected internal error')` で「ファイル内に1回」を満たし、
   *   ・Node が自動で出す `Expected values to be strictly equal:` に偶然一致していた。
   * つまり**どの assertion が落ちたかを、何も決めていなかった**。
   *
   * そこで3つに分ける:
   *   ① 形  … `GXS_MARK.<名前>` の予約形だけ。一般的な文言を目印にできない
   *   ② 置き場 … 対象ファイルで一意、かつ**対象テストの範囲の中**にある
   *   ③ 残り方 … 伏字を通しても変わらない（証跡に残って外から再照合できる）
   */
  if (typeof marker !== 'string' || !MARKER_RE.test(marker)) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'expectation_invalid',
      error: `expectedFailure.diagnosticMarker が予約形（${MARKER_PREFIX}<名前>）でない: ${JSON.stringify(marker)}`
        + '——Node が自動で出す文言を目印にしないため', restored: true });
    continue;
  }
  if (maskSecrets(marker, 4096) !== marker) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'expectation_invalid',
      error: `目印「${marker}」は伏字で変わってしまう（証跡に残らない）`, restored: true });
    continue;
  }
  /*
   * 目印の名前が**別の変異のID**を名乗っていたら止める。
   * 1対1のときは変異IDをそのまま名前にしているので、あとから同じ assertion へ
   * 2件目の変異を足すと、名前が実態と食い違う（そのまま通ると誤読のもとになる）。
   */
  const markerKey = marker.slice(MARKER_PREFIX.length);
  if (idCount[markerKey] !== undefined && markerKey !== m.id) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'expectation_invalid',
      error: `目印が別の変異のID（${markerKey}）を名乗っている。共有するなら ${MARKER_PREFIX}SHARED_… にする`,
      restored: true });
    continue;
  }
  const markerCount = countInFile(m.test, marker);
  if (markerCount !== 1) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'expectation_invalid',
      error: markerCount === 0
        ? `目印「${marker}」が ${m.test} に無い`
        : `目印「${marker}」が ${m.test} に ${markerCount} 個あり、どの assertion か決まらない`,
      restored: true });
    continue;
  }
  /*
   * ⚠️ **対象テストの範囲の中にあること。**（第26回監査 R26-001）
   * ファイル全体で1回では足りない——別のテストやコメント、module 直下の定数でも
   * 満たせてしまう（P18／P19 が実例）。
   */
  const spanText = testSpanText(readTestSource(m.test), m.expectedFailure.testName.trim());
  if (spanText === null) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'expectation_invalid',
      error: `宣言したテストの範囲を ${m.test} から一意に取れない`, restored: true });
    continue;
  }
  if (!spanText.includes(marker)) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'expectation_invalid',
      error: `目印「${marker}」が対象テストの外にある——別のテストやコメントで一意になっているだけ`,
      restored: true });
    continue;
  }

  /* ③ 変異前に、その対象テストが素で通ること */
  const bl = baselineFor(m.test);
  if (!bl.passed) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'baseline_failed',
      error: bl.timedOut ? `対象テストが ${timeoutMs}ms で終わらない（変異前）`
        : bl.spawnError ? `対象テストを起動できない（${bl.spawnError}）`
          : bl.signal ? `対象テストが signal ${bl.signal} で落ちた（変異前）`
            : `対象テストが変異前から落ちている（exit ${bl.exitCode} / ${bl.failureKind}）`,
      baseline: { exitCode: bl.exitCode, failureKind: bl.failureKind,
        failedTestNames: bl.failedTestNames, sanitizedDiagnostic: bl.sanitizedDiagnostic },
      restored: true });
    continue;
  }

  /* ④ 変異を当て、**必ず**元へ戻す */
  let r = null, run = null, restored = null, restoredSha256 = null, restoreError = null;
  let thrown = null;
  try {
    r = applyMutation(m);
    if (r.applied) run = runTest(m.test);
  } catch (e) {
    thrown = String((e && e.message) || e);
  } finally {
    /* 一度でも書いたなら、当たったかどうかに関わらず戻す（R23-002）。
       判断の根拠は pendingWrite——applyMutation が途中で throw しても効く */
    if (pendingWrite) {
      const w = pendingWrite;
      pendingWrite = null;
      try {
        restored = restoreExact({ file: w.file }, w.before);
        restoredSha256 = sha(readFileSync(join(ROOT, w.file), 'utf8'));
      } catch (e) {
        restored = false;
        restoreError = String(e && e.message);
        baselineCache.clear();      // 前提が崩れたので覚えを捨てる
      }
    }
  }

  if (thrown) {
    results.push({ ...base, outcome: 'runner_error', failureKind: 'apply_failed',
      error: thrown, restored: restored === null ? true : restored, restoreError });
    continue;
  }

  const common = {
    ...base,
    expectedMatches: r.expected, actualMatches: r.actualMatches,
    appliedReplacementCount: r.replacements,
    remainingAfter: r.remainingAfter === undefined ? null : r.remainingAfter,
    beforeSha256: sha(r.before),
    afterSha256: r.after ? sha(r.after) : null,
    changed: r.after ? sha(r.before) !== sha(r.after) : false,
    wrote: r.wrote === true,
    restored: r.wrote ? restored : true,
    restoredSha256, restoreError
  };

  /* 復旧できなかったのは、何より先に報告する */
  if (r.wrote && restored !== true) {
    results.push({ ...common, outcome: 'runner_error', failureKind: 'restore_failed',
      error: restoreError || '変異したファイルを元へ戻せなかった' });
    /*
     * ⚠️ 戻せなかったら、そこで止まる（第27回監査 R27-105）。前は次の変異へ進み、
     * 進み具合に「終えた」と書いていた。currentMutationId はこの変異を指したまま残す
     * ——証跡から「このファイルが変異したままかもしれない」と名指しできるように。
     */
    fatal = 'restore_failed';
    break;
  }

  if (!r.applied) {
    if (r.wrote) {
      /* 書いたが読み戻せなかった＝当たったとも当たらなかったとも言えない */
      results.push({ ...common, outcome: 'runner_error', failureKind: 'readback_mismatch',
        error: r.why, readbackSha256: r.readbackSha256 });
    } else {
      /* ★ ここを survived と数えない。結果は「何も言えない」 */
      results.push({ ...common, outcome: 'not_applied', why: r.why });
    }
    continue;
  }

  const withRun = {
    ...common,
    baseline: { exitCode: bl.exitCode, stdoutSha256: bl.stdoutSha256 },
    exitCode: run.exitCode, signal: run.signal, timedOut: run.timedOut,
    spawnError: run.spawnError, stdoutSha256: run.stdoutSha256, stderrSha256: run.stderrSha256,
    failedTestNames: run.failedTestNames,
    failedTests: (run.failedTests || []).map(({ body, ...rest }) => rest),
    sanitizedDiagnostic: run.sanitizedDiagnostic
  };

  /* ⑤ 落ち方で分ける。**検知にしてよいのは、宣言したテストが落ちたときだけ** */
  if (run.timedOut) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'timeout',
      error: `変異後に ${timeoutMs}ms で終わらない` });
    continue;
  }
  if (run.spawnError) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'spawn_error',
      error: `変異後にテストを起動できない（${run.spawnError}）` });
    continue;
  }
  if (run.signal && run.exitCode === null) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'signal',
      error: `変異後に signal ${run.signal} で死んだ` });
    continue;
  }
  if (run.passed) {
    results.push({ ...withRun, outcome: 'applied_but_survived', failureKind: 'survived',
      expectedFailureMatched: false });
    continue;
  }
  if (run.failureKind !== 'assertion_failure') {
    /* 構文・import・読み込み時の例外は、検査が落としたのではない */
    results.push({ ...withRun, outcome: 'runner_error', failureKind: run.failureKind,
      error: '検査が落としたのではなく、テストを読み込めていない',
      bootstrapNames: run.bootstrapNames, expectedFailureMatched: false });
    continue;
  }
  const want = want0;
  const hits = (run.failedTests || []).filter((f) => f.name === want);
  if (!hits.length) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'wrong_test_failure',
      error: `宣言したテストが落ちていない（宣言: ${want}）`, expectedFailureMatched: false });
    continue;
  }
  /*
   * ⚠️ 同じ名前のテストが2つ以上落ちたら、**どちらが落ちたのか決まらない**。
   * 「守りたい方は通り、無関係な同名だけが落ちた」でも名前は一致してしまう。
   */
  if (hits.length > 1) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'ambiguous_test_name',
      error: `同じ名前のテストが ${hits.length} 件落ちていて、どれが落ちたか決まらない（宣言: ${want}）`,
      expectedFailureMatched: false });
    continue;
  }
  /* ⚠️ **宣言した種類で落ちたときだけ検知にする。**（第24回監査 R24-001） */
  const gotKind = actualKind(hits[0]);
  if (gotKind !== wantKind) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'unexpected_failure_kind',
      error: `宣言したテストは落ちたが、落ち方が違う（宣言: ${wantKind} / 実際: ${gotKind}）`
        + '——守りたい検査は走っていない',
      expectedFailureKind: wantKind, actualFailureKind: gotKind,
      expectedFailureMatched: false });
    continue;
  }
  /*
   * ⚠️ **目印は、その `not ok` の本文の中だけ**で探す（第25回監査 R25-001）。
   * 出力全体から探すと、別のテストが出した同じ文字列で満たされてしまう。
   */
  /*
   * ⚠️ **比べた値に目印が出ているなら、目印のある assertion が落ちたとは言えない。**（第27回監査 R27-104）
   * `assert.equal(value === 1 ? 'ok' : mark, 'ok')` のように、目印が**比べる値**として
   * 出てくると、Node が自動で作る差分（error 欄）にも actual 欄にも目印が載る。
   * 守りたい `assert.ok(true, mark)` は通っているのに、検知に数えていた。
   */
  if (String(hits[0].values || '').includes(marker)) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'marker_in_compared_value',
      error: `目印「${marker}」が比べた値（actual / expected）に出ている——目印を持つ assertion が落ちたとは言えない`,
      expectedFailureKind: wantKind, actualFailureKind: gotKind,
      expectedFailureMatched: false,
      matchedBody: maskSecrets(String(hits[0].body || ''), 600) });
    continue;
  }
  if (String(hits[0].body || '').includes(marker) && !explicitMessage(hits[0].body).includes(marker)) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'marker_in_generated_message',
      error: `目印「${marker}」が Node の自動の見出しか比べた値の差分にだけ出ている——目印を持つ assertion が落ちたとは言えない`,
      expectedFailureKind: wantKind, actualFailureKind: gotKind,
      expectedFailureMatched: false,
      matchedBody: maskSecrets(String(hits[0].body || ''), 600) });
    continue;
  }
  if (!String(hits[0].body || '').includes(marker)) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'marker_not_found',
      error: `宣言したテストは宣言した種類で落ちたが、目印「${marker}」が本文に無い`
        + '——同じテストの別の assertion が落ちた疑い',
      expectedFailureKind: wantKind, actualFailureKind: gotKind,
      expectedFailureMatched: false,
      matchedBody: maskSecrets(String(hits[0].body || ''), 600) });
    continue;
  }
  /*
   * ⚠️ **証跡に残った本文にも、目印が在ること。**（第26回監査 R26-001）
   * 生の本文で照合できても、伏字を通したら消えていることがある
   * （`[A-Za-z0-9_-]{24,}` が `<token>` になる／パスが `<path>` になる。実測10件）。
   * 消えていると、**外の検証器は目印を再照合できない**——つまり証跡としては
   * 「どの assertion が落ちたか」を言えていない。
   */
  const savedBody = maskSecrets(String(hits[0].body || ''), 600);
  if (!savedBody.includes(marker)) {
    results.push({ ...withRun, outcome: 'runner_error', failureKind: 'marker_not_in_receipt',
      error: `目印「${marker}」が、証跡に残す本文には無い（伏字か長さで消えている）`,
      expectedFailureKind: wantKind, actualFailureKind: gotKind,
      expectedFailureMatched: false, matchedBody: savedBody });
    continue;
  }
  results.push({ ...withRun, outcome: 'applied_and_killed',
    failureKind: wantKind === 'assertion' ? 'expected_assertion_failure' : 'expected_declared_failure',
    expectedFailureKind: wantKind, actualFailureKind: gotKind,
    expectedFailureMatched: true,
    expectedFailureDetail: { name: hits[0].name, failureType: hits[0].failureType,
      code: hits[0].code, errName: hits[0].errName },
    matchedBody: savedBody });
}

/* 最後の1件も「終わった」に数える（R26-003）。止まったとき（R27-105）は数えない */
if (currentMutationId !== null && !fatal) {
  lastCompletedMutationId = currentMutationId;
  currentMutationId = null;
  /*
   * ⚠️ 終わりの進み具合を書けなかったら、後の1枚が書けても成功にしない（第28回監査 R28-004）。
   * 前は戻り値を見ていなかったので、ここで失敗しても最後の1枚が書ければ complete・証拠に使える、になった。
   */
  if (!saveRunning()) fatal = 'progress_save_failed';
}

/* 作業ツリーが元に戻っているか（第23回監査 R23-002 §6.6） */
const gitStatusEnd = gitOut(['status', '--porcelain', '--untracked-files=all']);
const workspaceUnchanged = workspaceBaseline === null || gitStatusEnd === null
  ? null : withoutOwnReceipt(workspaceBaseline) === withoutOwnReceipt(gitStatusEnd);

const by = (o) => results.filter((r) => r.outcome === o);
const killed = by('applied_and_killed'), survived = by('applied_but_survived');
const notApplied = by('not_applied'), errors = by('runner_error');
const badRestore = results.filter((r) => r.restored !== true);

for (const r of results) {
  const mark = { applied_and_killed: '  OK 落ちた       ', applied_but_survived: '★ 素通り         ',
    not_applied: '★ 変異が当たらない', runner_error: '★ ランナー失敗   ' }[r.outcome];
  console.log(`${r.id.padEnd(5)} ${mark} ${String(r.file).padEnd(34)} ${r.desc}`);
  if (r.outcome === 'not_applied') console.log(`        理由: ${r.why}`);
  if (r.outcome === 'runner_error') console.log(`        [${r.failureKind}] ${r.error}`);
}

console.log();
console.log(`変異 ${results.length} 件: 落ちた ${killed.length} / 素通り ${survived.length}`
  + ` / 当たらなかった ${notApplied.length} / ランナー失敗 ${errors.length}`);
if (survived.length) console.log('★ 素通り（検査の穴）:\n  ' + survived.map((r) => `${r.id} ${r.desc}`).join('\n  '));
if (notApplied.length) console.log('★ 当たらなかった（結果は何も言えない）:\n  ' + notApplied.map((r) => `${r.id} ${r.why}`).join('\n  '));
if (errors.length) console.log('★ ランナー失敗（結果は何も言えない）:\n  ' + errors.map((r) => `${r.id} [${r.failureKind}] ${r.error}`).join('\n  '));
if (badRestore.length) console.log('★ 復旧できなかったファイルがある:\n  ' + badRestore.map((r) => r.file).join('\n  '));
if (workspaceUnchanged === false) {
  console.log('★ 作業ツリーが実行前と違う（何かを残している）');
  console.log(`  実行前: ${JSON.stringify(workspaceBaseline).slice(0, 200)}`);
  console.log(`  実行後: ${JSON.stringify(gitStatusEnd).slice(0, 200)}`);
}

if (fatal) console.log(`★ 途中で止まった（${fatal}）。この証跡は証拠に使えない`);
const summary = {
  spec: specPath, state: fatal ? 'aborted' : 'complete',
  evidenceEligible: !fatal && !allowDirty && provenance.workingTreeDirty === false,
  currentMutationId, lastCompletedMutationId, shard,
  total: results.length,
  applied_and_killed: killed.length, applied_but_survived: survived.length,
  not_applied: notApplied.length, runner_error: errors.length,
  workspaceUnchanged,
  provenance: { ...provenance, startedAt, completedAt: new Date().toISOString() },
  baselines: [...baselineCache.entries()].map(([test, b]) => ({
    test, passed: b.passed, exitCode: b.exitCode, stdoutSha256: b.stdoutSha256
  })),
  results
};
if (fatal) summary.fatal = fatal;

if (receiptPath) {
  if (!saveReceipt(summary)) process.exit(2);
  console.log(`証跡: ${receiptPath}`);
}
/* ここまで来て初めて最後の1枚。以後、exit 側は aborted を書かない（R26-003） */
receiptPhase = 'settled';

const ok = !fatal && survived.length === 0 && notApplied.length === 0
  && errors.length === 0 && badRestore.length === 0 && workspaceUnchanged === true;
process.exit(ok ? 0 : 1);
