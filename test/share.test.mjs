/*
 * share.js の単体テスト＋X文字数の適合テスト
 *
 * 実行: node --test test/share.test.mjs   （または npm test）
 *
 * 期待値は test/fixtures.js に手で書いてある。
 * 本番の weightedLength / canonicalUrl で期待値を作らないこと。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadShare } from './helpers/load.mjs';

const { GXS, FIX } = loadShare();

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers/load.mjs';
function readShareSource() {
  return readFileSync(join(ROOT, 'src/share.js'), 'utf8');
}


/* 孤立サロゲート（絵文字が割れた跡）が残っていないか */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])([\uDC00-\uDFFF])/;

test('重み付き文字数（URLを含まない文面の厳密値）', () => {
  for (const [label, input, want] of FIX.WEIGHT) {
    assert.equal(GXS.weightedLength(input), want, `${label} / 入力=${JSON.stringify(input)}`);
  }
});

test('URLを含む文面は、公式が数える値を下回らない', () => {
  for (const [label, input, atLeast] of FIX.WEIGHT_MIN) {
    const got = GXS.weightedLength(input);
    assert.ok(got >= atLeast, `${label}: ${got} < ${atLeast}`);
  }
});

/* ============================================================
 * 出て行くものを、型で決める（第15回監査 R15-001）
 * ============================================================
 *
 * 第14回まで: タイトルとパスをそのままXへ渡し、資格情報の形を検出器で止める。
 * 第15回の実測でこの方式が両側から破れた（配布ZIP 376338a3… で再現）——
 * 定義の外にある現実的な形が37件通り、同時に普通の開発者向け表題4件を誤拒否した。
 *
 * 以下は新しい境界の検査。**タイトルは送らない／型で決まるルートだけ共有する。**
 */

test('共有URLが期待どおり（型で決まるルートだけ）', () => {
  for (const [label, input, want] of FIX.URLS) {
    assert.equal(GXS.canonicalUrl(input, null), want, `${label} / 入力=${input}`);
  }
});

test('フォールバック経路も同じ方針を使う', () => {
  for (const [label, input, want] of FIX.URLS) {
    assert.equal(GXS.fallbackUrl(input), want, `${label} / 入力=${input}`);
  }
});

test('buildShare の総合ケース', () => {
  for (const [label, url, want] of FIX.BUILD) {
    const got = GXS.buildShare(url);
    if (want.isNull) {
      assert.equal(got, null, `${label}: 共有できてしまう`);
      continue;
    }
    assert.ok(got, `${label}: 共有できていない`);
    assert.equal(got.kind, want.kind, label);
    assert.equal(got.text, want.text, label);
    assert.equal(got.url, want.url, label);
  }
});

test('ページのタイトルは、何を渡してもXへ渡らない（R15-001の核心）', () => {
  /*
   * 第2引数は受け取るが使わない。1.1.8 までは、ここに入った値が
   * そのまま投稿本文になっていた。
   */
  const url = 'https://github.com/o/r/issues/1';
  const base = GXS.buildShareResult(url);
  assert.ok(base.ok);
  const titles = [
    'Segfault when requiring native module · Issue #1 · o/r',
    'X-Api-Key: dummy-secret-value-1234567890 · Issue #1 · o/r',
    ['gh', 'p_', 'a'.repeat(24)].join('') + ' · Issue #1 · o/r',
    'How to parse key=value pairs · Issue #1 · o/r',
    '',
    null,
    undefined
  ];
  for (const t of titles) {
    const r = GXS.buildShareResult(url, t);
    assert.ok(r.ok, `共有できない: ${JSON.stringify(t)}`);
    assert.equal(r.share.text, base.share.text,
      `タイトルで本文が変わっている: ${JSON.stringify(t)}`);
    assert.equal(r.share.text, 'Issue #1 · o/r');
  }
});

test('本文に出てよいのは、リポジトリ名と整数・16進だけ（R15-001）', () => {
  const seen = [
    ['https://github.com/o/r', 'o/r'],
    ['https://github.com/o/r/issues/12', 'Issue #12 · o/r'],
    ['https://github.com/o/r/pull/12', 'PR #12 · o/r'],
    ['https://github.com/o/r/discussions/12', 'Discussion #12 · o/r'],
    ['https://github.com/o/r/issues', 'Issues · o/r'],
    ['https://github.com/o/r/pulls', 'Pull requests · o/r'],
    ['https://github.com/o/r/discussions', 'Discussions · o/r'],
    ['https://github.com/o/r/releases', 'Releases · o/r'],
    ['https://github.com/o/r/commit/' + 'ab'.repeat(20), 'Commit ababab a· o/r'.replace('ababab a', 'ababababab'.slice(0, 7) + ' ')]
  ];
  for (const [url, want] of seen) {
    const s = GXS.buildShare(url);
    assert.ok(s, `共有できていない: ${url}`);
    if (want) assert.equal(s.text, want, url);
    /* 本文に出てくる文字は、リポジトリ名の文字種・数字・16進・決まった語だけ */
    assert.ok(/^[A-Za-z0-9._\/#\- ·]+$/.test(s.text), `想定外の文字がある: ${s.text}`);
  }
});

test('認証・設定・管理画面は共有しない（RA-003 / R4-003 / T3-003 の回帰）', () => {
  const refuse = [
    'https://github.com/settings/tokens',
    'https://github.com/settings/applications',
    'https://github.com/login/oauth/authorize?client_id=abc&state=xyz',
    'https://github.com/orgs/acme/settings/secrets/actions',
    'https://github.com/account/billing',
    'https://github.com/sessions/two-factor',
    'https://github.com/%73ettings/tokens',
    'https://github.com/%2573ettings/tokens',
    'https://github.com/%25%32%35settings/tokens'
  ];
  for (const u of refuse) {
    assert.equal(GXS.canonicalUrl(u, null), null, `共有できてしまう: ${u}`);
    assert.equal(GXS.buildShare(u), null, `共有できてしまう: ${u}`);
    assert.equal(GXS.fallbackUrl(u), null, `フォールバックで漏れる: ${u}`);
  }
});

test('解けない・壊れたパスは共有しない（R8-003の回帰）', () => {
  for (const u of ['https://github.com/o/r/issues/%E4%B8%8D%E5',
                   'https://github.com/o/%ZZ/issues/1',
                   'https://github.com/o/r/issues/1%2F2']) {
    assert.equal(GXS.buildShare(u), null, `共有できてしまう: ${u}`);
  }
});

test('github.com 以外は共有対象にしない', () => {
  for (const u of ['https://example.com/o/r', 'http://github.com/o/r',
                   'https://github.com.evil.test/o/r', 'https://gist.github.com/o/r',
                   'not a url']) {
    assert.equal(GXS.buildShare(u), null, `共有できてしまう: ${u}`);
  }
});

test('組み立てたintentUrlがそのままパースできる', () => {
  for (const [, url, want] of FIX.BUILD) {
    if (want.isNull) continue;
    const s = GXS.buildShare(url);
    const u = new URL(s.intentUrl);
    assert.equal(u.origin + u.pathname, 'https://x.com/intent/post');
    assert.equal(u.searchParams.get('text'), s.text);
    assert.equal(u.searchParams.get('url'), s.url);
  }
});

test('投稿全体（本文+空白+URL）が280以下に収まる（切り詰めずに守る）', () => {
  /*
   * 本文は構造だけなので、最長でも上限に届かない。
   * 所有者39文字＋リポジトリ100文字＋いちばん長い前置き（Pull requests）で確かめる。
   */
  const owner = 'a'.repeat(39);
  const name = 'b'.repeat(100);
  const worst = [
    `https://github.com/${owner}/${name}/pulls`,
    `https://github.com/${owner}/${name}/discussions`,
    `https://github.com/${owner}/${name}/issues/1234567890`,
    `https://github.com/${owner}/${name}/commit/${'a'.repeat(40)}`
  ];
  let max = 0;
  for (const u of worst) {
    const s = GXS.buildShare(u);
    assert.ok(s, `最大の長さで共有できていない: ${u}`);
    const total = GXS.weightedLength(s.text) + 1 + GXS.URL_WEIGHT;
    max = Math.max(max, total);
    assert.ok(total <= GXS.MAX_WEIGHTED_TWEET, `${total} > ${GXS.MAX_WEIGHTED_TWEET}: ${u}`);
  }
  /* 余裕がありすぎて検査が形骸化していないかも見る（最大でも半分以下なら、その事実を残す） */
  assert.ok(max > 0 && max < GXS.MAX_WEIGHTED_TWEET,
    `最大 ${max} / 上限 ${GXS.MAX_WEIGHTED_TWEET}`);
});

test('上限を超えるなら、切り詰めずに共有しない', () => {
  /*
   * 「超えたら切り詰める」に戻すと、その変換がまた検査を外しうる（R14-001の型）。
   * 第26回までは「いまの型では到達しない」としていたが、ドメインに見える部分を
   * URL として多く数えるので、`a.co` を並べた名前で実際に到達する（第27回監査 R27-002）。
   */
  const url = 'https://github.com/o/' + 'a.co'.repeat(12);
  assert.equal(GXS.buildShare(url), null, '上限を超えたのに共有している（切り詰めている）');
  const r = GXS.buildShareResult(url);
  assert.deepEqual(r, { ok: false, reason: 'overlong_text' }, `断り方が違う: ${JSON.stringify(r)}`);
  const src = readShareSource();
  assert.ok(!/function truncate\b/.test(src), '切り詰めが復活している');
});

test('資格情報の検出は、多層防御として残っている', () => {
  /*
   * 型で絞ったあとに残る自由度は、所有者名とリポジトリ名だけ。
   * リポジトリ名はトークンの形を取りうるので、出口の検査はここで効く。
   */
  const tokenLike = ['gh', 'p_', 'a'.repeat(24)].join('');
  const u = `https://github.com/o/${tokenLike}`;
  assert.equal(GXS.buildShare(u), null, 'トークンの形のリポジトリ名が出て行く');
  assert.equal(GXS.buildShareResult(u).reason, 'credential_like');
  /* 対照: 普通のリポジトリ名は共有できる */
  assert.ok(GXS.buildShare('https://github.com/o/my-repo_v2.0'), '普通の名前を拒否している');
});

test('判定の理由が、値を含まない決まった語で返る（R12-002）', () => {
  const cases = [
    ['https://example.com/o/r', 'unsupported'],
    ['not a url', 'malformed_url'],
    ['https://github.com/settings/tokens', 'sensitive_route'],
    ['https://github.com/o/r/blob/main/a.js', 'unsupported']
  ];
  const allowed = ['credential_like', 'sensitive_route', 'unsupported', 'malformed_url',
                   'ambiguous_query', 'overlong_url', 'overlong_text'];
  for (const [u, want] of cases) {
    const r = GXS.buildShareResult(u);
    assert.equal(r.ok, false, u);
    assert.equal(r.reason, want, u);
    assert.ok(allowed.includes(r.reason), `決まった語でない: ${r.reason}`);
    /* 理由にURLや値が混ざらない */
    assert.ok(!/[:/.]/.test(r.reason), `理由に記号が混ざっている: ${r.reason}`);
  }
});

test('自由文の名前は、どのページ種別の表にも載っていない', () => {
  for (const name of GXS.FREE_TEXT_PARAMS) {
    for (const [route, rules] of Object.entries(GXS.QUERY_RULES)) {
      if (!rules) continue;
      assert.ok(!(name in rules), `${route} に自由文 ${name} が載っている`);
    }
  }
});

test('型の表に残っているのは int / bool / enum だけ', () => {
  for (const [route, rules] of Object.entries(GXS.QUERY_RULES)) {
    if (!rules) continue;
    for (const [name, rule] of Object.entries(rules)) {
      assert.ok(['int', 'bool', 'enum'].includes(rule.type),
        `${route}.${name} の型が数えられない: ${rule.type}`);
    }
  }
});

test('クエリの表に、共有できないルートが残っていない', () => {
  /*
   * 表にだけ残っていると「まだ共有できる」と読めてしまう。
   * 表のキーは、実際に共有できるルートと一致していること。
   */
  const reachable = ['repo', 'issue-list', 'pr-list', 'discussion-list', 'releases',
                     'issue', 'pr', 'discussion', 'commit'];
  assert.deepEqual(Object.keys(GXS.QUERY_RULES).sort(), reachable.slice().sort());
});

test('資格情報の判定は、ほどける段数に上限がある（止まらなくならない）', () => {
  /*
   * ⚠️ 題材は**エンコードで実際に変わる**ものにする（第27回監査 R27-207）。前の `plain-text` は
   * エンコードしても1文字も変わらず、40回重ねても `plain-text` のままだった——上限の処理を
   * 一度も通らないので、上限を緩めても外しても、この試験は通っていた。
   */
  const encodeTimes = (s, n) => { for (let i = 0; i < n; i++) s = encodeURIComponent(s); return s; };
  const base = 'plain text';
  const deep = encodeTimes(base, 40);
  assert.ok(deep !== base && /%25/.test(deep), `題材が多層になっていない: ${deep.slice(0, 40)}`);
  /* 上限の内側（6段）はほどけて、普通の文として通る */
  assert.equal(GXS.credentialLikeValue(encodeTimes(base, 6)), false, '上限の内側の多層エンコードを拒んでいる');
  /* 上限を超えると「判定できない」ので落とす。時間も有限 */
  const t0 = Date.now();
  assert.equal(GXS.credentialLikeValue(deep), true, 'GXS_MARK.X36 上限を超えた多層エンコードを通している');
  assert.ok(Date.now() - t0 < 1000, '判定が長すぎる');
});

test('走査用の正規化は、出て行く文面を変えない', () => {
  assert.equal(GXS.normalizeForScan('ＡＢＣ'), 'ABC');
  assert.equal(GXS.normalizeForScan('gh' + String.fromCharCode(0x200B) + 'p_x'), 'ghp_x');
});

/* ============================================================
 * 第15回監査の46件を、そのまま当てる
 * ============================================================ */

const D15 = 'dummy-secret-value-1234567890';
const J = (...p) => p.join('');

/* 監査が「通過した」と報告した37件。値が最終出力へ出ないことを見る */
const R15_TITLE_PAYLOADS = [
  `X-Api-Key: ${D15}`, `Private-Token: ${D15}`, `personal_access_token=${D15}`,
  `AWS_SECRET_ACCESS_KEY=${D15}`, `AWS_SESSION_TOKEN=${D15}`, `AccountKey=${D15}`,
  `SharedAccessSignature=${D15}`, `SAMLResponse=${D15}`, `client_assertion=${D15}`,
  `authorization_code=${D15}`, `code_verifier=${D15}`, `Proxy-Authorization: Basic ${D15}`,
  `Set-Cookie: session=${D15}`, `remember_token=${D15}`, 'otp=123456',
  `recovery_code=${D15}`, `https://${D15}@example.com/private`,
  J('ya29', '.', D15), J('1//', D15), J('hf', '_', 'abcdefghijklmnopqrstuvwx'),
  J('rk', '_live_', 'abcdefghijklmnopqrstuvwx'), J('whsec', '_', 'abcdefghijklmnopqrstuvwx'),
  J('sq0atp', '-', 'abcdefghijklmnopqrstuvwx'),
  J('gh', String.fromCharCode(0xFE0F), 'p_', 'a'.repeat(24)),
  J('gh', String.fromCharCode(0x180B), 'p_', 'a'.repeat(24)),
  `access_token${String.fromCharCode(0x2236)}${D15}`,
  `access_token${String.fromCharCode(0xA789)}${D15}`,
  `access_token${String.fromCharCode(0x2254)}${D15}`,
  /* 既知の形（第14回までの対照） */
  `access_token=${D15}`, `https://user:${D15}@example.com`, `foo;jsessionid=${D15}`,
  J('gh', 'p_', 'a'.repeat(24))
];

test('タイトルに何を入れても、値は最終出力へ出ない（R15-001・監査の37件）', () => {
  const url = 'https://github.com/o/r/issues/1';
  for (const payload of R15_TITLE_PAYLOADS) {
    const r = GXS.buildShareResult(url, `${payload} · Issue #1 · o/r`);
    assert.ok(r.ok, `共有できない（誤拒否）: ${payload.slice(0, 30)}`);
    const surface = r.share.text + '\n' + r.share.intentUrl;
    const decoded = (() => {
      try { return decodeURIComponent(surface); } catch (e) { return surface; }
    })();
    for (const probe of [D15, 'abcdefghijklmnopqrstuvwx', 'a'.repeat(24), '123456']) {
      assert.ok(!surface.includes(probe) && !decoded.includes(probe),
        `値が出ている: ${payload.slice(0, 30)} → ${r.share.text}`);
    }
  }
});

test('パスに入れた資格情報のルートは、そもそも共有しない（R15-001・監査の9件）', () => {
  const segs = [`X-Api-Key=${D15}`, `Private-Token=${D15}`, `AWS_SECRET_ACCESS_KEY=${D15}`,
                `SAMLResponse=${D15}`, `client_assertion=${D15}`, `authorization_code=${D15}`,
                J('ya29', '.', D15), J('hf', '_', 'abcdefghijklmnopqrstuvwx'),
                J('whsec', '_', 'abcdefghijklmnopqrstuvwx')];
  for (const seg of segs) {
    for (const u of [`https://github.com/o/r/blob/main/${seg}`,
                     `https://github.com/o/r/tree/main/${seg}`,
                     `https://github.com/o/r/commits/${seg}`]) {
      assert.equal(GXS.buildShare(u), null, `共有できてしまう: ${u.slice(0, 60)}`);
    }
  }
});

/*
 * 所有者名・リポジトリ名の位置に入った資格情報の形（2026-11 の外部点検）。
 *
 * 型で絞ったあとに残る自由度は所有者名とリポジトリ名だけで、そこを見ているのは
 * 出口の検出器（2層目）だけ。上のパスの試験はどれも「共有できないルート」で
 * 止まっていたので、検出器に形が無いことを測れていなかった。
 * ここでは**共有できるルート**に置き、出口（投稿画面のURL）と URL だけの経路の
 * 両方で止まることを見る。
 */
const KEY_TAIL_LOWER = 'abcdefghijklmnopqrstuvwx';
const KEY_TAIL_MIXED = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC2dF4h';
const SHARE_ROUTES = (owner, repo) => [
  `https://github.com/${owner}/${repo}`,
  `https://github.com/${owner}/${repo}/issues/1`,
  `https://github.com/${owner}/${repo}/pull/2`,
  `https://github.com/${owner}/${repo}/commit/${'0123456789abcdef'.repeat(2)}01234567`
];

function assertRefusedAtExit(u, marker) {
  const r = GXS.buildShareResult(u);
  assert.equal(r.ok, false, `${marker} 資格情報の形の名前で共有してしまう: ${u.slice(0, 70)}`);
  assert.equal(r.reason, 'credential_like', `断り方が違う: ${u.slice(0, 70)} → ${r.reason}`);
  assert.equal(GXS.fallbackUrl(u), null, `URLだけの経路が共有してしまう: ${u.slice(0, 70)}`);
}

test('検出器に無かった業者の形を、所有者名とリポジトリ名の位置で止める', () => {
  const repoShapes = [];
  for (const tail of [KEY_TAIL_LOWER, KEY_TAIL_MIXED]) {
    repoShapes.push(J('hf', '_', tail), J('rk', '_live_', tail), J('rk', '_test_', tail),
                    J('whsec', '_', tail), J('sq0atp', '-', tail), J('sq0csp', '-', tail),
                    J('ya29', '.', tail));
  }
  const urls = repoShapes.flatMap((seg) => SHARE_ROUTES('o', seg));
  /* 所有者名の規則（英数字とハイフン・39文字まで）に収まる形は、所有者名の位置でも見る */
  for (const seg of [J('sq0atp', '-', KEY_TAIL_LOWER), J('sq0csp', '-', KEY_TAIL_LOWER)]) {
    urls.push(...SHARE_ROUTES(seg, 'r'));
  }
  for (const u of urls) assertRefusedAtExit(u, 'GXS_MARK.X81');
});

test('名前の見た目の統計では止めない（R30-001・知らない業者の鍵は形だけでは見つけない）', () => {
  /*
   * 第30回監査 R30-001。大小文字の入れ替わりや、単語らしくない断片の数で「乱数らしさ」を決める判定は、
   * 線をどこに引いても、短い技術略語をつないだ普通の名前を止めた（QtQmlCppApplications など）。
   * 普通の名前を止めない線では、乱数もほとんど拾えない（2027-01-02 に実測）。だから判定ごと外した。
   * ここは**乱数にしか見えない名前でも共有できる**ことまで約束する。止めるのは業者の分かっている形だけ。
   */
  const audit = ['QtQmlCppApplications', 'CppGtkGdkApplication', 'CppQmlGtkApplication', 'RtlFftDspApplication'];
  for (const name of audit) {
    for (const seg of [name, name.toLowerCase(), name.replace(/(?<=[a-z])(?=[A-Z])/g, '-')]) {
      for (const u of [...SHARE_ROUTES('owner', seg), ...SHARE_ROUTES(seg, 'repo')]) {
        const r = GXS.buildShareResult(u);
        assert.ok(r.ok, `GXS_MARK.X82 短い略語をつないだ名前を拒否した: ${seg} → ${r.reason}`);
        assert.ok(GXS.fallbackUrl(u), `URLだけの経路が止まった: ${seg}`);
      }
    }
  }
  /* 略語・数字入りの略語・1字の語を、並べ方を変えて総当たりで組む（個別の名前の例外では通らない） */
  const abbr = ['Qt', 'Qml', 'Cpp', 'Gtk', 'Rtl', 'Fft', 'Xml', 'Js', 'Db', 'Sql', 'Http', 'Mqtt', 'C', 'R', 'A',
                'Mp3', 'K8s', 'I18n', 'L10n', 'A11y', 'E2e', 'S3', 'X11', 'P2p', 'Arm64'];
  let made = 0;
  for (const a of abbr) for (const b of abbr) for (const c of abbr) for (const w of ['Application', 'Toolkit', '']) {
    const name = `${a}${b}${c}${abbr[made % abbr.length]}${w}`;
    made += 1;
    const r = GXS.buildShareResult(`https://github.com/o/${name}`);
    assert.ok(r.ok, `GXS_MARK.X93 略語を並べた名前を拒否した: ${name} → ${r.reason}`);
  }
  assert.equal(made, 25 ** 3 * 3, '総当たりの数が違う');
  const noise = 'Zx8Kq2Lm9Vb4Nc7Hd1Fs6Gt3Jw5Ry0Pe';
  for (const u of [...SHARE_ROUTES('o', noise), ...SHARE_ROUTES(noise, 'r')]) {
    assert.ok(GXS.buildShareResult(u).ok, '乱数に見えるだけの名前を止めた（業者の形ではない）');
  }
});

test('鍵の形に似た普通の名前は、今までどおり共有できる（業者の形の逆方向）', () => {
  /*
   * 実在する名前を含む。業者の接頭辞で始まる短い名前・区切りの多い長い名前・
   * 単語をつないだ長い名前・コミットのSHA（小文字と数字だけ）は止めない。
   */
  const benign = ['hf_transfer', 'hf-hub', 'huggingface_hub', 'hf_xet', 'whsec', 'rk_live',
                  'sq0atp', 'ya29', 'ya29.js', 'stripe-webhook-whsec-demo', 'hf_' + 'short_name',
                  'TypeScriptReactComponentLibrary2024', 'awesome-machine-learning-resources',
                  'Qwen2.5-VL-7B-Instruct', 'llama.cpp', 'stable-diffusion-webui', 'GPT4All',
                  'PayloadsAllTheThings', 'FreeCodeCampChina', 'AutoGPT', 'ComfyUI',
                  'my-repo_v2.0', 'a'.repeat(100)];
  for (const name of benign) {
    for (const u of SHARE_ROUTES('o', name)) {
      const r = GXS.buildShareResult(u);
      assert.ok(r.ok, `GXS_MARK.X87 普通の名前を拒否した: ${name} → ${r.reason}`);
    }
  }
  for (const owner of ['huggingface', 'stripe', 'TheAlgorithms', 'microsoft', 'a1b2c3d4e5f6a7b8c9d0']) {
    assert.ok(GXS.buildShareResult(`https://github.com/${owner}/r`).ok, `普通の所有者名を拒否した: ${owner}`);
  }
});

test('短い語・略語・版番号をつないだ普通の名前を、鍵と見誤らない（R29-001）', () => {
  /*
   * 第29回監査 R29-001。文字の種類の入れ替わりだけを数えていたので、単語ごとに大文字で始まる名前が
   * 乱数の列と同じ扱いになった。実在する名前でも起きていた（2行目と3行目は GitHub の検索で見つけた名前）。
   */
  const names = ['HowToUseGitAndGitHub', 'IoT2026DataToCsvConverter', 'CppToCsConverterForUnity2026',
                 'HowToStartOpenSource', 'HowToWriteGoodTestCases', 'DeepLearningZeroToAll',
                 'JavaSpringBootOAuth2JwtCrud', 'DreamOfTheRedChamber', 'AndroidAppToUploadFile',
                 'IntroToMlAndAiInPy2024', 'HowToDoItInGoAndJsAndTs', 'ReactNativeE2ETestKitV2',
                 'GameJam2024TeamA7Unity3D', 'MqttHttpSmtpTcpServer', 'howtousegitandgithub', 'How-To-Use-Git-And-GitHub'];
  for (const name of names) {
    for (const u of [...SHARE_ROUTES('owner', name), ...SHARE_ROUTES(name, 'repo')]) {
      const r = GXS.buildShareResult(u);
      assert.ok(r.ok, `GXS_MARK.X83 普通の名前を鍵と見誤った: ${name} → ${r.reason}`);
    }
  }
});

test('語の途中に鍵の頭と同じ綴りがある普通の名前を、鍵と見誤らない（R29-001 と同じ種類）', () => {
  /*
   * R29-001 の直しの作業中に、実在する名前 7,910 組で測って見つけた。`sk-` をどこにあっても鍵の頭と
   * 読んでいたので、`task-`・`disk-`・`flask-` の後ろが 16字以上ある名前を全部止めていた。
   */
  const names = ['task-management-system', 'flask-rest-api-tutorial', 'disk-usage-analyzer-rust',
                 'helpdesk-ticketing-system', 'risk-assessment-framework', 'task-internationalization-demo', 'task-internationalization2024', 'MSG.NetworkLibrary.Extensions'];
  for (const name of names) {
    for (const u of SHARE_ROUTES('o', name)) {
      const r = GXS.buildShareResult(u);
      assert.ok(r.ok, `GXS_MARK.X95 語の途中を鍵の頭と読んだ: ${name} → ${r.reason}`);
    }
  }
  for (const name of ['sk-internationalization', 'sk-internationalization-demo-v2', 'sk-learnextensionspackage']) {
    assert.ok(GXS.buildShareResult(`https://github.com/o/${name}`).ok, `GXS_MARK.X98 長い1語の名前を鍵と見誤った: ${name}`);
  }
  for (const name of ['sk-learn-tutorial-notebooks', 'sk-management-of-small-words']) {
    assert.ok(GXS.buildShareResult(`https://github.com/o/${name}`).ok, `GXS_MARK.X96 短い語だけの名前を鍵と見誤った: ${name}`);
  }
  /*
   * 対照。止めると約束する `sk-` の形は「語の頭の sk- の後に、数字を含む、区切りの無い16字以上の英数字がある」。
   * `SG.` は「語の頭の SG. の後に、10字以上の連なりがピリオドを挟んで2つある」。
   * リポジトリ名と（文字の規則に収まる形は）所有者名の両方の位置、パーセントで書いた形でも止める。
   */
  const tail = 'abc4defghijklmnopqrstuvw';
  const repoSegs = [J('sk', '-', tail), J('sk', '-proj-', KEY_TAIL_MIXED), J('sk', '-ant-api03-', tail),
                    J('my_sk', '-', tail), J('sk', '-proj-', 'Ab-9_x-', tail)];
  for (const seg of [J('SG', '.', `${tail}.${tail}`), J('my-SG', '.', `${tail}.${tail}`), J('SG', '%2E', `${tail}.${tail}`)]) {
    for (const u of SHARE_ROUTES('o', seg)) assertRefusedAtExit(u, 'GXS_MARK.X99');
  }
  for (const seg of repoSegs) {
    for (const u of SHARE_ROUTES('o', seg)) assertRefusedAtExit(u, 'GXS_MARK.X97');
  }
  for (const seg of [J('sk', '-', tail), J('sk', '-proj-', tail), J('sk', '-ant-api03-', tail), J('my-sk', '-', tail)]) {
    for (const u of SHARE_ROUTES(seg, 'r')) assertRefusedAtExit(u, 'GXS_MARK.X97');
  }
  for (const seg of [J('%73k', '-', tail), J('sk', '%2D', tail), J('%2573k', '-proj-', tail)]) {
    for (const u of SHARE_ROUTES('o', seg)) assertRefusedAtExit(u, 'GXS_MARK.X97');
  }
});

test('普通の開発者向け表題を、誤って拒否しない（R15-001の逆方向）', () => {
  /*
   * 1.1.8 は次の4件を拒否していた。検出器を主たる境界にしていたため。
   * タイトルを見なくなったので、拒否する理由が無くなる。
   */
  const benign = ['How to parse key=value pairs', 'Token=placeholder in documentation',
                  'Fix signature= mismatch in parser', 'Support auth=none mode',
                  'Improve the retry logic'];
  for (const t of benign) {
    const r = GXS.buildShareResult('https://github.com/o/r/issues/1', `${t} · Issue #1 · o/r`);
    assert.ok(r.ok, `誤って拒否した: ${t}`);
  }
});

test('共有URLは、検査したパーツから組み直している（元のパスを素通ししない）', () => {
  /*
   * パーセントエンコードした形で来ても、出て行くのは組み直した素の形。
   * ここが素通しだと、型検査を通ったあとに元の文字列が復活する。
   */
  const s = GXS.buildShare('https://github.com/o/r/issues/%31%32');
  assert.ok(s, '共有できていない');
  assert.equal(s.url, 'https://github.com/o/r/issues/12', `素通ししている: ${s.url}`);
  assert.equal(s.text, 'Issue #12 · o/r');
  /* 大文字小文字や余分なスラッシュも、組み直した形になる */
  assert.equal(GXS.canonicalUrl('https://github.com/o/r/', null), 'https://github.com/o/r');
});

test('セグメントの数と型を1つずつ崩すと、共有できなくなる', () => {
  const ok = 'https://github.com/o/r/issues/12';
  assert.ok(GXS.buildShare(ok), '前提が崩れている');
  const broken = [
    'https://github.com/o/r/issues/12/timeline',   // セグメントが5つ
    'https://github.com/o/r/issue/12',             // 語が違う
    'https://github.com/o/r/issues/012',           // 先頭ゼロ
    'https://github.com/o/r/issues/-1',            // 負
    'https://github.com/o/r/issues/12345678901',   // 桁が多すぎる
    'https://github.com/o/r/commit/' + 'g'.repeat(40),  // 16進でない
    'https://github.com/o/r/commit/' + 'a'.repeat(39),  // 桁が足りない
    'https://github.com/-o/r/issues/12',           // 所有者名がハイフン始まり
    'https://github.com/o/r@x/issues/12'           // リポジトリ名に @
  ];
  for (const u of broken) assert.equal(GXS.buildShare(u), null, `共有できてしまう: ${u}`);
});

test('ルートの表は自分の項目だけを見る。継承した名前を許可ルートにしない（R27-001）', () => {
  /*
   * 第27回監査 R27-001。LIST_ROUTES・NUMBERED_ROUTES を素のオブジェクトで引いていたので、
   * `toString`・`constructor`・`__proto__` のような Object.prototype 由来の名前が
   * 「表にある」と読まれ、9種別の外の `/o/r/toString` を共有していた（配布ZIPで再現）。
   */
  const inherited = ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf'];
  const sha = 'a'.repeat(40);
  for (const name of inherited) {
    for (const u of [`https://github.com/o/r/${name}`, `https://github.com/o/r/${name}/12`,
                     `https://github.com/o/r/${name}/${sha}`]) {
      const r = GXS.buildShareResult(u);
      assert.equal(r.ok, false, `GXS_MARK.X01 継承した名前を許可ルートとして共有してしまう: ${u}`);
      assert.equal(GXS.fallbackUrl(u), null, `URLだけの経路が共有してしまう: ${u}`);
    }
  }
  /* 正規の9種別は今までどおり通る（境界を狭めすぎていない対照） */
  for (const u of ['https://github.com/o/r', 'https://github.com/o/r/issues',
                   'https://github.com/o/r/pulls', 'https://github.com/o/r/discussions',
                   'https://github.com/o/r/releases', 'https://github.com/o/r/issues/1',
                   'https://github.com/o/r/pull/2', 'https://github.com/o/r/discussions/3',
                   `https://github.com/o/r/commit/${sha}`]) {
    const r = GXS.buildShareResult(u);
    assert.equal(r.ok, true, `正規のルートを拒否している: ${u}`);
    /* 成功した結果の種別は、許可した9種別の文字列だけ（第27回監査 便C R27-201） */
    assert.ok(['repo', 'issue-list', 'pr-list', 'discussion-list', 'releases', 'issue', 'pr', 'discussion', 'commit']
      .includes(r.share.kind), `許可した種別の外の kind: ${String(r.share.kind)}（${u}）`);
  }
});

/* ============================================================
 * 出口の境界（第16回監査 R16-001 / R16-002）
 * ============================================================ */

test('GitHubの機能ページを、リポジトリとして共有しない（R16-001）', () => {
  /*
   * 第16回監査 R16-001。同じ境界を2つの配列で持っていた。
   * routeOf は SENSITIVE_FIRST_SEGMENTS を見るのに、出荷の判定をする
   * structuralRoute は RESERVED_OWNERS しか見ていなかったので、
   * 両方に載っていない語（enterprises・oauth・user など）が
   * 「所有者名」として通り、`enterprises/acme` を投稿していた（配布ZIPで再現）。
   */
  const shouldRefuse = [
    'https://github.com/enterprises/acme',        // 公式のenterprise account URL
    'https://github.com/invitations/whatever',
    'https://github.com/oauth/authorize',
    'https://github.com/billing/plans',
    'https://github.com/session/x',
    'https://github.com/sudo/x',
    'https://github.com/verify/x',
    /* 本物の認証ルート（2026-08-11に実測。どちらもログイン画面へ飛ぶ） */
    'https://github.com/login/device',
    'https://github.com/settings/keys',
    'https://github.com/password_reset'
  ];
  for (const u of shouldRefuse) {
    assert.equal(GXS.buildShare(u), null, `リポジトリとして共有してしまう: ${u}`);
  }
});

test('owner単位の拒否をやめた3語が、実在のリポジトリを共有できる（R20-001）', () => {
  /*
   * 第20回監査 R20-001。`user` `devices` `password` を owner単位で拒否していたので、
   * **実在して browser でも開けるリポジトリ**が共有できなかった。
   *
   * この test は以前 `/user/keys` `/devices/x` `/password/x` を「拒否すべき」として
   * いたが、2026-08-11 に実測すると**3つとも github.com で 404**（API専用のパスで、
   * web のルートではない）。前提のほうが誤っていた。
   */
  for (const u of ['https://github.com/user/bitmap-fonts',
                   'https://github.com/devices/submit-site-to-marginalia-search',
                   'https://github.com/password/python-code-shifter']) {
    assert.ok(GXS.buildShare(u), `GXS_MARK.M22 実在のリポジトリを拒否している: ${u}`);
  }
  /*
   * 外しても本物の認証ルートが漏れないこと。
   * `/password_reset` は所有者名にアンダースコアを許していないので**文法で**落ちる
   * ——語の一覧ではなく、そちらが効いていることをここで確かめる。
   */
  const src = readShareSource();
  const m = src.match(/var SENSITIVE_FIRST_SEGMENTS = \[([\s\S]*?)\];/);
  const words = m[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  for (const gone of ['user', 'devices', 'password']) {
    assert.ok(!words.includes(gone), `${gone} が一覧に残っている`);
  }
  for (const kept of ['login', 'settings', 'password_reset', 'oauth', 'auth']) {
    assert.ok(words.includes(kept), `GXS_MARK.M23 認証系を守る語が消えている: ${kept}`);
  }
  assert.equal(GXS.buildShare('https://github.com/password_reset/x'), null,
    'アンダースコアを含む名前が所有者名として通っている');
});

test('2つの配列の差が、境界の穴にならない（R16-001の一般形）', () => {
  /*
   * 個別に列挙するだけでは、次に語が増えたときまた片方だけに入る。
   * **どちらの表に載っている語も**、所有者名として通らないことを見る。
   */
  const src = readShareSource();
  const listOf = (name) => {
    const m = src.match(new RegExp(`var ${name} = \\[([\\s\\S]*?)\\];`));
    assert.ok(m, `${name} が読めない`);
    return m[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  };
  const names = [...new Set([...listOf('RESERVED_OWNERS'), ...listOf('SENSITIVE_FIRST_SEGMENTS')])];
  assert.ok(names.length > 30, `語が少なすぎる: ${names.length}`);
  /* 単一の正本が、両方の表を漏れなく含んでいること */
  for (const n of names) {
    assert.ok(GXS.NON_REPOSITORY_TOP_LEVEL.includes(n.toLowerCase()),
      `単一の一覧に ${n} が入っていない`);
  }
  for (const n of names) {
    assert.equal(GXS.buildShare(`https://github.com/${n}/anything`), null,
      `所有者名として通してしまう: ${n}`);
    /* 大文字・パーセントエンコードで回り込めない */
    assert.equal(GXS.buildShare(`https://github.com/${n.toUpperCase()}/anything`), null,
      `大文字で通してしまう: ${n}`);
  }
  /* 対照: 普通のリポジトリは共有できる */
  assert.ok(GXS.buildShare('https://github.com/Driedsandwich/reposhout'), '普通のリポジトリを拒否した');
});

test('所有者名の型が、GitHubの規則どおり（R16-001）', () => {
  /* GitHubは末尾ハイフン・連続ハイフンを許さない。型のほうを寄せる */
  const bad = ['o-', 'a--b', '-o', 'a'.repeat(40)];
  for (const owner of bad) {
    assert.equal(GXS.buildShare(`https://github.com/${owner}/r`), null,
      `所有者名として通してしまう: ${owner}`);
  }
  const good = ['o', 'a-b', 'Driedsandwich', 'a'.repeat(39), '0abc'];
  for (const owner of good) {
    assert.ok(GXS.buildShare(`https://github.com/${owner}/r`), `普通の所有者名を拒否した: ${owner}`);
  }
});

test('同じクエリを繰り返しても、任意長の列を運べない（R16-002）', () => {
  /*
   * 第16回監査 R16-002。値は int / bool / enum に絞っていたが、
   * **同じキーが何回出てもすべて残していた**ので、open/closed の並びで
   * 任意長のビット列をXへ渡せた（1,000回で12,029文字・配布ZIPで再現）。
   */
  for (const n of [2, 10, 100, 1000]) {
    const q = Array.from({ length: n }, (_, i) => 'state=' + (i % 2 ? 'open' : 'closed')).join('&');
    const r = GXS.canonicalResult(`https://github.com/o/r/issues?${q}`);
    assert.equal(r.ok, false, `${n}回の繰り返しを通している`);
    assert.equal(r.reason, 'ambiguous_query', `理由が違う（${n}回）: ${r.reason}`);
  }
});

test('重複の判定は、値が型に合うかより先に行う（R17-001）', () => {
  /*
   * 第17回監査 R17-001。「同じ名前が2回以上あればURLごと拒否」と書いていたのに、
   * 実装は**型に合う値を数えてから**重複を見ていた。そのため片方の値が型に合わないと、
   * 2回書いてあるのに1回として通り、残った側を黙って共有していた（配布ZIPで再現）。
   *
   *   ?state=open&state=invalid → state=open を共有（本来は拒否）
   *   ?page=1&page=1000000      → page=1 を共有（1000000 は桁数超過で落ちていた）
   *
   * 漏えいではないが、**利用者が見ている画面と共有URLの意味が黙って変わる**。
   */
  const dup = [
    'https://github.com/o/r/issues?state=open&state=closed',   // 有効＋有効（前から拒否）
    'https://github.com/o/r/issues?state=open&state=invalid',  // 有効＋無効
    'https://github.com/o/r/issues?state=invalid&state=open',  // 無効＋有効（順序を逆に）
    'https://github.com/o/r/issues?state=invalid&state=bogus', // 無効＋無効
    'https://github.com/o/r/issues?page=1&page=1000000',       // 有効＋範囲外
    'https://github.com/o/r/issues?page=1&page=',              // 有効＋空
    'https://github.com/o/r/issues?page=&page=2'               // 空＋有効
  ];
  for (const u of dup) {
    const r = GXS.canonicalResult(u);
    assert.equal(r.ok, false, `重複を通している: ${u}`);
    assert.equal(r.reason, 'ambiguous_query', `理由が違う: ${u} → ${r.reason}`);
  }
  /* 対照1: 1回しか書いていなければ、値が型に合わなくても落とすだけで拒否はしない */
  assert.equal(GXS.canonicalUrl('https://github.com/o/r/issues?state=invalid', null),
    'https://github.com/o/r/issues', '1回だけの不正値でページごと拒否している');
  /* 対照2: 表に無い名前は、重複していても「拒否」ではなく「落とす」 */
  assert.equal(GXS.canonicalUrl('https://github.com/o/r/issues?utm_source=a&utm_source=b', null),
    'https://github.com/o/r/issues', '表に無い名前の重複でページごと拒否している');
  assert.equal(GXS.canonicalUrl('https://github.com/o/r/issues?q=x&q=y', null),
    'https://github.com/o/r/issues', '自由文の重複でページごと拒否している');
  /* 対照3: 普通の1回ずつは今までどおり共有できる */
  assert.equal(GXS.canonicalUrl('https://github.com/o/r/issues?state=open&page=2', null),
    'https://github.com/o/r/issues?page=2&state=open');
});

test('GitHub の機能ページを、あとから見つけたぶんも拒否する（R17-002）', () => {
  /*
   * 第17回監査 R17-002。単一正本にした形は正しかったが、**中身に漏れ**があった。
   * 実際に github.com 上で運営されている機能ページが、リポジトリとして共有できていた。
   *
   * 追加の基準は実測した: `github.com/<名前>` が github.com 上で開けて、
   * かつ users API にアカウントが**無い**もの（＝そこにリポジトリは作れない＝
   * 拒否しても実在のリポジトリを巻き込まない）。
   */
  for (const ns of ['customer-stories', 'resources', 'education', 'solutions',
                    /* 第18回監査 R18-002。基準は合っていたが、候補に入れていなかった */
                    'trust-center', 'mcp', 'newsletter', 'sitemap']) {
    assert.equal(GXS.buildShare(`https://github.com/${ns}/anything`), null,
      `リポジトリとして共有してしまう: ${ns}`);
  }
  /*
   * 対照: **実在する組織**は巻き込まない。どれも github.com/<名前> は開くが、
   * アカウントがあり公開リポジトリを持っている（実測: skills 52 / accessibility 16 /
   * security-lab 6）。ここを一緒に消すと、普通のリポジトリが共有できなくなる。
   */
  for (const org of ['skills', 'accessibility', 'security-lab', 'github', 'octocat']) {
    assert.ok(GXS.buildShare(`https://github.com/${org}/some-repo`),
      `実在する所有者まで拒否している: ${org}`);
  }
  /*
   * 台帳（判断の根拠と日付）が、一覧と一緒に更新されていること。
   * **正本は JSON**（第19回監査 R19-002 で機械可読へ移した）。
   * Markdown は考え方だけを持ち、名前と判定は書き写さない。
   */
  const ledger = JSON.parse(
    readFileSync(join(ROOT, 'store/GITHUB_NAMESPACE_INVENTORY.json'), 'utf8'));
  const record = (n) => ledger.namespaces.find((e) => e.namespace === n);
  for (const ns of ['trust-center', 'mcp', 'newsletter', 'sitemap']) {
    const e = record(ns);
    assert.ok(e, `台帳に判定の記録が無い: ${ns}`);
    assert.equal(e.decision, 'deny');
    assert.equal(e.accountApi.present, false, `${ns}: アカウント不在の実測が記録されていない`);
    assert.equal(e.browserPathProbe.httpCode, 200, `${ns}: browser の実測が記録されていない`);
  }
  /* 足さないと判定した実在組織も、開けることを測ったうえで記録してある */
  const gh = record('github');
  assert.ok(gh && gh.decision === 'allow', '足さないと判定した実在組織の記録が台帳に無い');
  assert.ok(gh.accountApi.publicRepos > 500, `実在組織の公開件数が記録されていない: ${gh.accountApi.publicRepos}`);
  assert.equal(gh.repositoryProbe.repositoryUiRendered, true);
});

test('クエリの出力は、入力の並び順で変わらない（R16-002）', () => {
  const a = GXS.canonicalUrl('https://github.com/o/r/issues?page=2&state=open', null);
  const b = GXS.canonicalUrl('https://github.com/o/r/issues?state=open&page=2', null);
  assert.ok(a, '共有できていない');
  assert.equal(a, b, `並び順で出力が変わる: ${a} / ${b}`);
});

test('整数と真偽値は、決まった書き方へ直してから出す（R16-002）', () => {
  /* 先頭ゼロは同じページの別表記。組み直した形が2通りある状態にしない */
  assert.equal(GXS.canonicalUrl('https://github.com/o/r/issues?page=007', null),
    'https://github.com/o/r/issues?page=7');
  assert.equal(GXS.canonicalUrl('https://github.com/o/r/pull/1?w=true', null),
    'https://github.com/o/r/pull/1?w=1');
  assert.equal(GXS.canonicalUrl('https://github.com/o/r/pull/1?w=false', null),
    'https://github.com/o/r/pull/1?w=0');
});

test('9種別の最大寸法を実際に作って測っても、外へ出る長さは有限（R16-002）', () => {
  /*
   * 長さを本当に縛っているのは**文法**であって、定数のほうではない。
   * だから「上限を書いた」ことを証拠にせず、**9種別すべてを最大寸法で作って測る**。
   * 文法をゆるめれば（自由文のクエリを足す・リポジトリ名を伸ばす）この値が動き、
   * ここが落ちる。
   */
  const owner = 'a'.repeat(39);
  const repo = 'b'.repeat(100);
  const biggest = [
    `https://github.com/${owner}/${repo}`,
    `https://github.com/${owner}/${repo}/issues?page=999999&sort=help-wanted-issues&direction=desc&state=merged`,
    `https://github.com/${owner}/${repo}/pulls?page=999999&sort=help-wanted-issues&direction=desc&state=merged`,
    `https://github.com/${owner}/${repo}/discussions?page=999999`,
    `https://github.com/${owner}/${repo}/releases?page=999999`,
    `https://github.com/${owner}/${repo}/issues/1234567890`,
    `https://github.com/${owner}/${repo}/pull/1234567890?diff=unified&w=1`,
    `https://github.com/${owner}/${repo}/discussions/1234567890`,
    `https://github.com/${owner}/${repo}/commit/${'a'.repeat(40)}?diff=unified&w=1`
  ];
  assert.equal(biggest.length, Object.keys(GXS.QUERY_RULES).length,
    '9種別すべてを測っていない');
  let maxUrl = 0, maxIntent = 0;
  for (const u of biggest) {
    const s = GXS.buildShare(u);
    assert.ok(s, `最大寸法の普通のURLを拒否した: ${u}`);
    maxUrl = Math.max(maxUrl, s.url.length);
    maxIntent = Math.max(maxIntent, s.intentUrl.length);
  }
  assert.ok(maxUrl <= GXS.MAX_SHARE_URL_BYTES, `共有URLの実測最大が上限を超えた: ${maxUrl}`);
  assert.ok(maxIntent <= GXS.MAX_INTENT_URL_BYTES, `投稿URLの実測最大が上限を超えた: ${maxIntent}`);
  /* 監査の再現値（12,029 / 16,100）と桁が違うことを、数で残す */
  assert.ok(maxUrl < 300, `実測最大が想定より大きい: ${maxUrl}`);
  assert.ok(maxIntent < 700, `実測最大が想定より大きい: ${maxIntent}`);
});

test('名前の長さの上限そのものが、動いていない（上の「最大」が最大である根拠）', () => {
  /*
   * 上のテストは所有者39文字・リポジトリ100文字で組んだ最大を測っている。
   * **その2つが本当に上限であること**をここで別に見る。
   * ここが無いと、文法をゆるめても上のテストは古い寸法で測り続けて通ってしまう
   * （長さの定数を外す変異が素通りしたので、効いている場所を測り直した）。
   */
  const ok = (u) => GXS.buildShare(u) !== null;
  assert.ok(ok(`https://github.com/o/${'b'.repeat(100)}`), 'リポジトリ名100文字を拒否した');
  assert.ok(!ok(`https://github.com/o/${'b'.repeat(101)}`), 'リポジトリ名101文字を通した');
  assert.ok(ok(`https://github.com/${'a'.repeat(39)}/r`), '所有者名39文字を拒否した');
  assert.ok(!ok(`https://github.com/${'a'.repeat(40)}/r`), '所有者名40文字を通した');
  assert.ok(ok('https://github.com/o/r/issues/999999999'), '9桁の番号を拒否した');
  assert.ok(!ok('https://github.com/o/r/issues/12345678901'), '11桁の番号を通した');
  assert.ok(!ok(`https://github.com/o/r/commit/${'a'.repeat(41)}`), '41桁の16進を通した');
});

test('素の % を含む普通のページを、拒否しない（R12-002の回帰）', () => {
  /*
   * 第12回で、`?q=100%25 coverage` のような素の % を含む検索を拒否していた
   * （decodeURIComponent が投げるため）。クエリを型で絞ったいまも、
   * 「解けない % があるとページごと拒否する」に戻っていないことを見る。
   * 第15回の書き換えでこの回帰テストを落としていたので、新しい形で戻した。
   */
  for (const u of ['https://github.com/o/r/issues?q=100%25+coverage',
                   'https://github.com/o/r/issues?q=100%+coverage',
                   'https://github.com/o/r/issues?state=open&q=50%25']) {
    const s = GXS.buildShare(u);
    assert.ok(s, `拒否している: ${u}`);
    assert.ok(!s.url.includes('%25') && !s.url.includes('q='), `検索語が残っている: ${s.url}`);
  }
  /* 対照: パスの側で解けない % は、いまも拒否する */
  assert.equal(GXS.buildShare('https://github.com/o/r/issues/%ZZ'), null,
    'パスの壊れたエスケープを通している');
});
