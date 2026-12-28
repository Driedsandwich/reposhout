/*
 * 公式実装との突き合わせ — 「Xより少なく数えない」ことの機械証明
 *
 * 実行: node --test test/oracle.test.mjs（npm test に含まれる）
 *
 * ここだけ第三者コードを使う。**配布物には入らない**（開発時だけの依存で、
 * scripts/package-files.mjs の収録一覧にも入っていない）。
 *
 *   パッケージ : twitter-text
 *   バージョン : 3.1.0（package.json で完全固定・integrity は package-lock.json）
 *   出所       : https://github.com/twitter/twitter-text
 *   ライセンス : Apache-2.0（node_modules/twitter-text/LICENSE）
 *
 * ⚠️ 公式リポジトリの conformance コーパス（YAML）は npm パッケージに
 * 同梱されていない（実測: *.yml が0件）。したがってここで走らせているのは
 * 「公式コーパス」ではなく、**公式実装そのものを判定器として使った比較**である。
 * 文書で「conformance を実行した」とは書かないこと。
 *
 * 判定は1つだけ。すべての入力について
 *
 *     自前の weightedLength >= 公式の parseTweet().weightedLength
 *
 * 少なく数える方向にだけ実害がある（Xに弾かれる文面を作る）。
 * 多く数えると、共有を断ることがある（切り詰めはしない・理由は overlong_text。第27回監査 R27-002）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import twitterText from 'twitter-text';
import { loadShare } from './helpers/load.mjs';

const { GXS, FIX } = loadShare();
const official = (s) => twitterText.parseTweet(s).weightedLength;

/* 決定論的な擬似乱数（実行ごとに結果が変わると、落ちたケースを追えない） */
function lcg(seed) {
  let x = seed >>> 0;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

function adversarialCorpus() {
  const schemes = ['', 'http://', 'https://', 'HTTP://'];
  const hosts = [
    'example.com', 'a.co', 'foo.co.jp', 'foobar.みんな', 'twitter.みんな',
    'foo_bar.com', 'xn--r8jz45g.jp', '日本.jp', 'a.b.c.example.io',
    'UPPER.COM', 'x.y', 'ex-ample.dev', 'a1.io', '.com', 'example.',
    // IPホスト。第4回監査で「過少計算するのでは」と指摘された領域（実測では公式も素で数える）
    '1.1.1.1', '192.168.0.1', '[::1]', '[2001:db8::1]', '255.255.255.255', '1.1.1.1.1'
  ];
  const paths = ['', '/', '/path', '/a/b?c=d#e', '/' + 'x'.repeat(40), '/日本語', '?q=1'];
  const prefixes = ['', 'text:', 'see', '（', 'あ', '@', 'mailto:', 'ver.', '1.', 'コード:'];
  const suffixes = ['', '。', 'です', ')', '.', ',', '…', 'テスト', '！', '”'];
  const joiners = [' ', '', '　', '\n', '\t'];
  const noise = ['', '👍', '👨‍👩‍👧‍👦', '✊🏽', 'ｱ', '→', '★', '日本語', 'ASCII text', '©️'];

  const out = [];
  for (const s of schemes) {
    for (const h of hosts) {
      for (const p of paths) out.push(s + h + p);
    }
  }
  for (const pre of prefixes) {
    for (const h of hosts) {
      for (const suf of suffixes) out.push(pre + h + suf);
    }
  }
  const rnd = lcg(20260805);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  for (let i = 0; i < 4000; i++) {
    const parts = [];
    const n = 1 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      parts.push(pick(prefixes) + pick(schemes) + pick(hosts) + pick(paths) + pick(suffixes));
      parts.push(pick(noise));
    }
    out.push(parts.join(pick(joiners)));
  }
  // 繰り返しは差が線形に積み上がるので、まとめて確かめる
  for (const unit of ['a.co', 'foobar.みんな/', 'text:http://example.com', 'http://foo_bar.com/abcdefghij',
                      'http://1.1.1.1', 'http://[::1]', 'https://192.168.0.1/path']) {
    for (const times of [2, 5, 15, 50]) out.push(Array(times).fill(unit).join(' '));
  }
  return out;
}

test('手書きfixtureのすべてで、公式より少なく数えない', () => {
  /*
   * 第15回監査 R15-001 でタイトルを送らなくなったので、TITLES と
   * 「URL+タイトル」の組は無くなった。数え方そのものの検査はここに残す。
   */
  const inputs = [
    ...FIX.WEIGHT.map((r) => r[1]),
    ...FIX.WEIGHT_MIN.map((r) => r[1]),
    ...FIX.BUILD.map((r) => r[2] && r[2].text).filter((t) => typeof t === 'string')
  ];
  let checked = 0;
  for (const s of inputs) {
    const mine = GXS.weightedLength(s);
    const off = official(s);
    assert.ok(mine >= off, `少なく数えた: ${JSON.stringify(s).slice(0, 80)} 自前=${mine} 公式=${off}`);
    checked++;
  }
  assert.ok(checked > 40, `検査した件数が少なすぎる: ${checked}`);
});

test('生成した敵対的コーパスでも、公式より少なく数えない', () => {
  const corpus = adversarialCorpus();
  assert.ok(corpus.length > 4000, `コーパスが小さすぎる: ${corpus.length}`);
  let worst = null;
  for (const s of corpus) {
    const mine = GXS.weightedLength(s);
    const off = official(s);
    if (mine < off && (!worst || off - mine > worst.diff)) worst = { s, mine, off, diff: off - mine };
  }
  assert.equal(worst, null,
    worst ? `少なく数えた: ${JSON.stringify(worst.s).slice(0, 120)} 自前=${worst.mine} 公式=${worst.off}` : '');
});

/* 与えた計数関数が公式を下回る最初のケースを返す。無ければ null */
function findUndercount(counter, inputs) {
  for (const s of inputs) {
    const mine = counter(s);
    const off = official(s);
    if (mine < off) return { s, mine, off };
  }
  return null;
}

test('検査が本当に効いているか（対照）', () => {
  const inputs = [...FIX.WEIGHT.map((r) => r[1]), ...FIX.WEIGHT_MIN.map((r) => r[1])];

  // 本物は1件も下回らない
  assert.equal(findUndercount((s) => GXS.weightedLength(s), inputs), null);

  // わざと少なく数える計数器を通すと、同じ検査が必ず捕まえる
  const brokenByOne = findUndercount((s) => Math.max(0, GXS.weightedLength(s) - 1), inputs);
  assert.ok(brokenByOne, '1減らしても捕まらない＝検査が緩い');

  // URLを素の長さで数えていた旧実装相当も捕まえる
  const brokenUrl = findUndercount((s) => [...s].length, inputs);
  assert.ok(brokenUrl, 'URLを素で数えても捕まらない＝検査が緩い');
});

/*
 * 279 / 280 / 281 の境界。
 *
 * 実際のXの投稿画面で確かめるにはアカウントが要り、投稿してしまう危険もあるので、
 * ここは公式の判定器で見る。280はvalid・281はinvalid、という前提そのものを先に固定してから、
 * 組み立てた下書きがその範囲に収まることを確かめる。
 */
test('279 / 280 / 281 の境目で、公式の判定が期待どおりに変わる', () => {
  const at = (n) => 'a'.repeat(n);
  assert.equal(official(at(279)), 279);
  assert.equal(twitterText.parseTweet(at(279)).valid, true);
  assert.equal(twitterText.parseTweet(at(280)).valid, true, '280 が invalid 扱いになっている');
  assert.equal(twitterText.parseTweet(at(281)).valid, false, '281 が valid 扱いになっている');
  // 自前の計数も同じ値を返す（素のASCIIは重み1）
  assert.equal(GXS.weightedLength(at(280)), 280);
});

test('構造だけの本文は、いちばん長くても公式判定で280を超えない（R15-001）', () => {
  /*
   * 第14回まではタイトルを切り詰めて上限に収めていた。その切り詰めが検査を
   * 外していた（R14-001）ので、いまは切り詰めず、**そもそも超えない**ことを示す。
   *
   * 所有者名は最長39文字、リポジトリ名は最長100文字。前置きがいちばん長い
   * 'Pull requests · ' と組み合わせ、番号も最大にして公式実装で数える。
   */
  const owner = 'a'.repeat(39);
  const name = 'b'.repeat(100);
  let checked = 0;
  let sawMax = 0;
  const urls = [
    `https://github.com/${owner}/${name}`,
    `https://github.com/${owner}/${name}/issues`,
    `https://github.com/${owner}/${name}/pulls`,
    `https://github.com/${owner}/${name}/discussions`,
    `https://github.com/${owner}/${name}/releases`,
    `https://github.com/${owner}/${name}/issues/1234567890`,
    `https://github.com/${owner}/${name}/pull/1234567890`,
    `https://github.com/${owner}/${name}/discussions/1234567890`,
    `https://github.com/${owner}/${name}/commit/${'a'.repeat(40)}`
  ];
  for (const url of urls) {
    const s = GXS.buildShare(url);
    assert.ok(s, `最大の長さで共有できていない: ${url.slice(0, 60)}`);
    const draft = `${s.text} ${s.url}`;
    const off = official(draft);
    assert.ok(off <= 280, `公式判定で ${off} > 280: ${s.text}`);
    assert.equal(twitterText.parseTweet(draft).valid, true, `公式判定で invalid: ${off}`);
    sawMax = Math.max(sawMax, off);
    checked++;
  }
  assert.equal(checked, urls.length);
  /* 最大でどこまで行くかを記録に残す（余裕がゼロでも上限超えでもないこと） */
  assert.ok(sawMax > 100 && sawMax <= 280, `最大 ${sawMax}`);
});

test('ドットの多い名前を多く数えて断るときは、資格情報ではなく長さの理由で断る（R27-002）', () => {
  /*
   * 第27回監査 R27-002。リポジトリ名に `a.co` のようなドメインに見える部分が並ぶと、
   * 自前の weightedLength はそれぞれを URL として数え（多く数える方向）、上限を超えて断る。
   * 断ること自体は「少なく数えない」の側なので許すが、理由を `credential_like` に畳んで
   * 「資格情報らしきものが含まれる」と案内していた（資格情報の検査は何も見つけていない）。
   */
  const name = 'a.co'.repeat(12);
  const url = `https://github.com/o/${name}`;
  assert.equal(GXS.credentialLikeShareUrl(url), null, '前提が崩れている（資格情報の形が無い入力のはず）');
  const r = GXS.buildShareResult(url);
  assert.equal(r.ok, false, '前提が崩れている（多く数えて断る入力のはず）');
  assert.notEqual(r.reason, 'credential_like', 'GXS_MARK.X02 長さで断ったのに資格情報の理由になっている');
  assert.equal(r.reason, 'overlong_text', `長さの理由で断っていない: ${r.reason}`);
  /* 断った本文も、公式より少なく数えてはいない（断る向きの誤差であること） */
  const text = `o/${name}`;
  assert.ok(GXS.weightedLength(text) >= official(text), '公式より少なく数えている');
});

test('ドットの多い名前の境界（11・12・25 回）で、公式の数え方と共有の可否を並べて記録する（R27-202）', () => {
  /*
   * 第27回監査 R27-202 の受入条件（第28回監査で「記録が無い」とされた）。公式の数え方（twitter-text 3.1.0）は
   * 投稿全体（本文＋空白＋URL）で 3 つとも 280 を大きく下回って有効。実装は本文を URL 寄りに多く数えるので、
   * 12 回から `overlong_text` で断る——**公式より厳しい側の差（保守的に断る）**で、少なく数えて X に弾かれる
   * 文面は作らない。この表が変わったら（twitter-text の版や数え方が変わったら）記録を見直す。
   */
  const rows = [11, 12, 25].map((k) => {
    const name = 'a.co'.repeat(k);
    const url = `https://github.com/o/${name}`;
    const text = `o/${name}`;
    const whole = `${text} ${url}`;
    const r = GXS.buildShareResult(url);
    return { k, ownText: GXS.weightedLength(text), officialText: official(text), officialWhole: official(whole),
      officialValid: twitterText.parseTweet(whole).valid, shared: r.ok === true, reason: r.ok ? null : r.reason };
  });
  assert.deepEqual(rows, [
    { k: 11, ownText: 255, officialText: 46, officialWhole: 70, officialValid: true, shared: true, reason: null },
    { k: 12, ownText: 278, officialText: 50, officialWhole: 74, officialValid: true, shared: false, reason: 'overlong_text' },
    { k: 25, ownText: 577, officialText: 102, officialWhole: 126, officialValid: true, shared: false, reason: 'overlong_text' }
  ], `GXS_MARK.X67 境界の記録が実測と違う:\n${JSON.stringify(rows, null, 1)}`);
  /* 差は必ず「多く数える」側（少なく数える側の差は、X に弾かれる文面を作る） */
  for (const r of rows) assert.ok(r.ownText >= r.officialText, `${r.k} 回: 公式より少なく数えている`);
});

test('ドットの多い名前でも、作る本文は公式より少なく数えない（R27-002）', () => {
  /* 多く数える誤差は残るが、少なく数える誤差（Xに弾かれる文面）は作らない */
  const parts = ['a.co', 'x.y', 'foo.co.jp', 'a1.io', 'ex-ample.dev', 'b.c.d'];
  let checked = 0;
  for (const part of parts) {
    for (let k = 1; k <= 25; k++) {
      const name = part.repeat(k).slice(0, 100);
      const url = `https://github.com/o/${name}`;
      const s = GXS.buildShare(url);
      if (!s) continue;                       // 多く数えて断ったもの（上の試験の範囲）
      const draft = `${s.text} ${s.url}`;
      assert.ok(GXS.weightedLength(s.text) >= official(s.text), `本文を少なく数えている: ${name}`);
      assert.ok(official(draft) <= 280, `公式判定で上限を超える投稿を作った: ${name}`);
      checked++;
    }
  }
  assert.ok(checked > 20, `比べた件数が少なすぎる: ${checked}`);
});

test('組み立てた投稿全体を、公式の判定器で280以下と確認する', () => {
  const cases = [
    ['https://github.com/o/r', 'GitHub - o/r: ' + '日'.repeat(400) + ' · GitHub'],
    ['https://github.com/o/r/issues/1', 'あ'.repeat(400) + ' · Issue #1 · o/r'],
    ['https://github.com/o/r/pull/1', '\u{1F44D}'.repeat(300) + ' by me · Pull Request #1 · o/r'],
    ['https://github.com/o/r', 'GitHub - o/r: ' + Array(50).fill('a.co').join(' ') + ' · GitHub'],
    ['https://github.com/o/r', 'GitHub - o/r: ' + Array(15).fill('foobar.みんな/').join(' ') + ' · GitHub'],
    ['https://github.com/o/r', 'GitHub - o/r: ' + Array(9).fill('text:http://example.com').join(' ') + ' · GitHub'],
    ['https://github.com/o/r', 'GitHub - o/r: ' + 'ｱ'.repeat(400) + ' · GitHub'],
    ['https://github.com/o/r/discussions/3', '✊🏽'.repeat(200) + ' · Discussion #3 · o/r']
  ];
  for (const [url, title] of cases) {
    const s = GXS.buildShare(url, title);
    assert.ok(s, `共有できなかった: ${url}`);
    // Xの投稿画面は「本文 + 半角空白 + URL」で構成される
    const draft = `${s.text} ${s.url}`;
    const off = official(draft);
    assert.ok(off <= 280, `公式判定で ${off} > 280: ${JSON.stringify(draft).slice(0, 100)}`);
    assert.equal(twitterText.parseTweet(draft).valid, true, `公式判定で invalid: ${off}`);
  }
});

test('末尾がドットのリポジトリでも、リンクが名前全体を含み、URLの重みは23になる', () => {
  for (const name of ['project.', 'v1.0...', 'a' + '.'.repeat(99)]) {
    const raw = 'https://github.com/owner/' + name;
    const share = GXS.buildShare(raw);
    assert.equal(share.text, 'owner/' + name);
    const params = new URL(share.intentUrl).searchParams;
    const url = params.get('url');
    assert.equal(url, GXS.fallbackUrl(raw));
    assert.equal(GXS.canonicalUrl(url), url);
    const draft = params.get('text') + ' ' + url;
    const link = twitterText.extractUrlsWithIndices(draft).at(-1);
    assert.equal(link.url, url, '名前の末尾がリンクから外れた');
    assert.equal(new URL(link.url).pathname.replace(/\/$/, ''), '/owner/' + name);
    assert.equal(official(draft), official(share.text) + 1 + GXS.URL_WEIGHT);
  }
  assert.equal(GXS.canonicalUrl('https://github.com/owner/project/'), 'https://github.com/owner/project');
  const issue = 'https://github.com/owner/project./issues/1';
  assert.equal(GXS.canonicalUrl(issue), issue);
});
