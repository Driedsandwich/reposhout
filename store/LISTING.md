# Chrome ウェブストア 提出手順書

更新: 2026-08-06 / 対象: RepoShout **1.1.8**（未提出。公開状態の正本は [RELEASE_STATUS.md](../RELEASE_STATUS.md)）
**この文書は原稿と手順です。提出（Submit for review）はあなたが実行します。**

> **提出の前提（2026-08-05 決定）**: 外部監査（ChatGPT の GPT-5.6 Sol Pro）に**合格してから**提出する。
> **合格が出るまでこの手順は実行しない。** 何回目まで済んでいて判定がどうだったかは、
> ここへ書くと必ず古くなるので書かない。最新の判定は `~/dev/ClaudeCode` の監査応答ファイル
> （`REPOSHOUT_*_AUDIT_RESPONSE_*.md`）の日付が新しいものを見ること。
初回提出と更新提出の両方でこの文書を使います。

> **⚠️ 今回（1.0.1 → 1.1.8）の更新では、§0 事前確認・§1 パッケージ・§2 Store listing・§3 Privacy practices を
> すべて完了させてください（第10回監査 R10-004）。**
> <!-- HISTORICAL_CLAIM:start reason="第10回監査より前の、この手順書自身の記述。製品仕様の説明ではない" -->以前ここには「更新なら §1 と §2 だけで足りる」と書いていました。<!-- HISTORICAL_CLAIM:end -->
> 今回は §3 も必ず直す必要があります。掲載中の 1.0.1 は9項目を**すべて No** で申告して
> おり、そのままにすると事実と違う申告を残したまま提出することになります。§3 で直すのは次の4つです。
>
> - データの取り扱い（すべて No → PII / Web history / Website content を Yes へ。残り2欄は本人確認待ち）
> - プライバシーポリシーURL
> - Limited Use の3つの証明（チェック）
> - `storage` 権限の説明（1.1.0 で追加した権限）

デベロッパーダッシュボードの画面順に並べてあります。上から順に進めてください。
各欄はコードブロックをそのままコピペできます。

- 提出用ZIP: **手元で `npm run package` して作ったものは提出しません**（名前に `NON-SUBMITTABLE` が付きます）。使うのは main への push で走ったCIが残した成果物だけです（→ §1「どのZIPを出すか」）。収録一覧は `scripts/package-files.mjs`・allowlist方式で、同じ内容なら何度作っても同じZIPになります
- 公開リポジトリ: https://github.com/Driedsandwich/reposhout
- ダッシュボード: https://chrome.google.com/webstore/devconsole

---

## 0. 事前確認

- [ ] デベロッパー登録が有効か（$5 は支払い済みとのことですが、**AIからは確認できません**）。ダッシュボードに入って「新しいアイテム」が押せれば有効です
- [ ] Googleアカウントが意図したものか（公開者名として表示されます）

---

## 1. パッケージのアップロード

**⚠️ これは「更新」です。「新しいアイテムを追加」を押さないでください。**

RepoShout は既に `1.0.1` がストアで公開中です。新規登録の入口から入ると、
**別のIDの拡張機能がもう1つ出来てしまい**、いまの利用者・評価・自動更新は引き継がれません
（第8回監査 R8-001）。既存のアイテムを開いて、そこへ新しいZIPを載せます。

1. デベロッパーダッシュボードで、既存のアイテム `joaipdjaiefbenoijcekdnjagiadikkd` を開く
2. **Package** タブを開く
3. **Upload New Package** から、検証済みのZIPをアップロードする
4. Store listing タブと Privacy practices タブを、下の §2・§3 のとおりに直す
5. **Submit for review**

載せるZIP:

```
reposhout-1.1.8.zip
```

（初回登録の手順は §7 にまとめてあります。**いまは使いません。**）

### どのZIPを出すか（2026-08-06 追加・第5回監査 R5-003）

**PRのCIが作ったZIPは使わないでください。** GitHubはPRを検証するとき、そのブランチと main を
仮に合わせた**一時的なコミット**を作り、CIはそこからZIPを作ります。そのコミットは main のどれとも
一致しないので、あとから「提出したものはどのコミットか」を辿れません。

1.1.4 からは、機械側でも人間側でも見分けられるようにしてあります。

| 見るところ | 提出してよいもの | 出してはいけないもの |
|---|---|---|
| ファイル名 | `reposhout-1.1.8.zip` | `…-NON-SUBMITTABLE.zip` / `…-dirty-NON-SUBMITTABLE.zip` |
| `dist/release-manifest.json` の `submittable` | `true` | `false` |
| 同 `ci.eventName` | `push` | `pull_request` / `workflow_dispatch` / `local` |
| 同 `ci.ref` | `refs/heads/main` | それ以外 |
| 同 `sourceCommit` | main のコミットと一致（`ci.githubSha` とも一致） | 一致しない |

**提出候補になるのは「main への push で走ったCI」だけです**（1.1.5 で厳しくしました・第6回監査 R6-001）。
手元で `npm run package` して作ったZIPも、feature ブランチやタグから手で回したCIのZIPも、
名前に `NON-SUBMITTABLE` が付き、記録の `submittable` は `false` になります。
PRのCIはそもそも成果物を残しません（作れることの確認だけ）。

使うのは、**main へマージしたあとに走った CI が残した `reposhout-package-<コミットSHA>`** です。

1. Actions で main の該当 run を開き、成果物 `reposhout-package-<SHA>` をダウンロードする
2. 展開して `release-manifest.json` を開き、上の表の5点を確かめる
3. `shasum -a 256 reposhout-1.1.8.zip` の値が、同梱の `.sha256` と一致することを確かめる
4. **新しい空のフォルダを作り、そこへ `reposhout-1.1.8.zip` を展開する**
   （ダウンロードした成果物のフォルダには `release-manifest.json` とZIPとハッシュしか入っておらず、
   `manifest.json` がありません。そのまま読み込もうとしても拡張として認識されません）
5. 展開したフォルダの直下に `manifest.json` があること、その `version` が上げた版であることを確かめる
6. **そのフォルダ**を「パッケージ化されていない拡張機能」として読み込み、動作を見る
7. **手順3で確かめたのと同じZIPファイルをアップロードする**（手元で作り直したものと差し替えない）

**今回出す正本**（正本のファイルは [SUBMISSION_CANDIDATE.json](SUBMISSION_CANDIDATE.json)）:

```
成果物 : reposhout-package-8dc4f9c2386f0201403e9167776ab587629e7f6e
中のZIP : reposhout-1.1.8.zip
大きさ : 46,429 B / 11ファイル
SHA-256 : 54cbd938089130a36be8614d6d8f32dd368f736d3355b9f95a6d27d887f50d95
```

第27回監査の是正（PR #29）を main へマージしたあと、main への push で走った CI（run 38044141102）が
作ったものを、ダウンロードして実測した値です（外側の成果物のバイト数とハッシュも、
GitHub の API が申告する digest と一致することを確かめました）。同じコミットを独立に
クローンして作り直したZIPとも**バイト一致**します。第27回の是正は出荷物（`src` の3ファイル）も
直したので、第26回・第27回で却下した候補とは別のバイト列です。
**タグはまだ打っていません**（外部監査に合格してから打ちます）。
却下した成果物は提出しません（理由は正本の `history` にあります）。

**「最新の main」で成果物を選ばないでください。** 選ぶ基準は上の成果物名とSHA-256です
（第10回監査 R10-006）。実物が正本どおりかは、次で機械的に確かめられます。

```
npm run verify:submission-ready -- --artifact <ダウンロードした成果物.zip> \
    --audit-report <監査報告書> --audit-attestation <監査申告.json>
```

**手元に控えを残す**: ダウンロードした成果物のZIPそのもの・`release-manifest.json`・
`reposhout-1.1.8.zip`・`reposhout-1.1.8.zip.sha256` の4点を、Actions の保存期限（14日）が
切れる前に手元へ保存しておいてください。GitHub Release は作りません。

やってはいけないこと: ダウンロードした成果物のフォルダをそのまま読み込む／リポジトリの
フォルダで代わりに動作確認する／手元で作り直したZIPを出す／ハッシュを確かめていないZIPを出す。

同梱物は `scripts/package-files.mjs` に挙げたファイルだけです（`npm run package` の出力に一覧と件数が出ます）。`store/` `test/` `scripts/` `.github/` と文書は動作に不要なので、収録一覧（allowlist）に入れていません。
アップロード後、名前は `manifest.json` から自動で入ります（入力欄はありません）。

| 自動で入る値 | 内容 |
|---|---|
| Name | `RepoShout — Share GitHub repos, issues & PRs to X`（49文字 / 上限75） |
| Version | `1.1.8`（manifest の値。前回より大きくないと弾かれます） |
| Short description | 下の §2 と同一（manifest の `description`・117文字 / 上限132） |

---

## 2. Store listing タブ

### Product details

**Detailed description**（掲載本文）

```
RepoShout adds a Share button to GitHub, so you can post a repository, issue,
or pull request to X without copying and pasting.

Click it and X's post composer opens with a one-line description of the page and
its link already filled in.
Edit it however you like, then press Post yourself. RepoShout never posts for you.
Changed your mind? Press Escape in the share window to dismiss it — this works for the popup window the extension opened and recorded. If it could not be recorded, the extension tells you once and you close the window yourself; if the composer opened in an ordinary tab, close it like any other tab.

── What you get ──

• A Share button on repository pages, placed to the left of Pin / Watch / Fork / Star
• A Share button on issues and pull requests, placed to the left of New issue / Code
• A toolbar icon and a keyboard shortcut (Alt+Shift+X, or Option+Shift+X on macOS)
  that work on other shareable GitHub pages too
• Post text generated from the page's route:
    Repository   →  owner/repo
    Issue        →  Issue #123 · owner/repo
    Pull request →  PR #123 · owner/repo
• Authentication, account, settings and organisation admin pages are never shared
• The page title is never sent. The post text is generated from the route:
  owner/repo, Issue #123 · owner/repo, PR #123 · owner/repo, Issues · owner/repo,
  Releases · owner/repo, Commit 0123456 · owner/repo
• A page can be shared only when every path segment is typed -- an owner name, a
  repository name, a positive integer, or a 40-character hex commit SHA. File views,
  trees, comparisons, wikis, search results, Actions and profiles are refused, and
  the shared URL is rebuilt from the validated parts
• Fragments are dropped. Query strings keep only values whose set can be enumerated
  or checked mechanically: page numbers, open/closed state, sort order, ?diff=split&w=1
• Character counting follows X's published rules, including Japanese, Chinese and
  Korean text, emoji and links. The generated line is short by construction, so
  nothing is ever trimmed
• Light and dark mode follow GitHub's own theme automatically
• Press Escape in the share window to dismiss it if you change your mind
• After an update, reload GitHub tabs that were already open: a tab opened before
  the update keeps the previous version's button until it is reloaded. The toolbar
  icon and the shortcut always use the current version

── Privacy ──

RepoShout requests two API permissions: activeTab and storage. activeTab lets it
read the current tab's URL when you invoke it; RepoShout reads that URL once, at
that moment, purely to build the post text, and does not watch the tab afterwards.
The page title is not read at all. storage holds two values for each window the
extension itself opened: the window's identifier and the time it was opened. They
are kept in memory and cleared when you quit the browser.

Nothing is sent to the developer, and there is no analytics or tracking. The page
generated line and URL are sent to X, because that is what the extension does: they are
placed in X's own composer link and reach X when the composer opens, before you
decide whether to post. Authentication, account, settings and organisation
admin pages are refused outright and are never shared.

It runs a script on x.com for one reason only: it registers a single keydown
listener and checks event.key on each press, ignoring anything other than an
unmodified Escape, so you can dismiss the share window. If the extension cannot record the window it just opened, Escape will not close it, and the extension tells you once, so you know to close it yourself. That script reads no
field values or page content from X, and it will only close a window this
extension itself opened -- never a tab you opened.

Full policy: https://github.com/Driedsandwich/reposhout/blob/main/PRIVACY.md

── Open source ──

MIT licensed. Source, tests and full verification notes:
https://github.com/Driedsandwich/reposhout

── Trademarks ──

This extension is not affiliated with, endorsed by, or sponsored by X Corp. or
GitHub, Inc. X and the X logo are trademarks of X Corp. GitHub is a trademark of
GitHub, Inc.
```

**Primary category**

```
仕事効率化 ＞ デベロッパー ツール
（英語UIなら Productivity ＞ Developer Tools）
```

同種の [RepoCast](https://chromewebstore.google.com/detail/lpkhpmjlkjgdlnajljaipakcnhgdodfe) も Developer Tools に入っていることを実測で確認（2026-08-01）。投稿先はXだが、使うのはGitHubで作業している開発者なので、「ソーシャル ネットワーク」（消費者向けSNSツールの棚）ではなくここが正しい。

> 2026-08-01時点の実際の選択肢は次のとおり。古い資料にある「Social & Communication」は**存在しない**。
> **仕事効率化**: コミュニケーション / ツール / デベロッパー ツール / ワークフローと計画 / 教育
> **ライフスタイル**: アート＆デザイン / エンタテイメント / ゲーム / ショッピング / ソーシャル ネットワーク / ニュース＆天気

**Language**

```
English (United States)
```

日本語の掲載を足したくなったら §6 を参照してください。初版は英語のみで問題ありません。

### Graphic assets

| 欄 | 要件 | 用意したファイル | 実測 |
|---|---|---|---|
| Store icon | 128×128 | `icons/icon128.png` | ✅ 128×128 |
| Screenshots | 1280×800・最大5枚 | `store/screenshot-1-repo.png`<br>`store/screenshot-2-issue.png`<br>`store/screenshot-3-dark.png` | ✅ 3枚とも 1280×800 |
| Small promo tile | 440×280 | `store/promo-tile-440x280.png` | ✅ 440×280 |
| Marquee promo tile | 1400×560（任意） | 未作成 | — |
| YouTube video | 任意 | 無し | — |

スクリーンショットは推奨順に並べてあります。1枚目（リポジトリページ）を先頭にしてください。
すべて `octocat/Hello-World` で撮影しており、個人のリポジトリは写っていません。

> 公式ドキュメントの表記では Small promo tile と YouTube video に「required」と読める記述がありますが、
> 実際には動画なしで公開されている拡張が多数あります。**画面上で必須マークが付いている欄だけ埋めれば十分**です。
> 迷ったら空欄のまま進み、弾かれたら埋めてください。

### Additional fields

| 欄 | 値 |
|---|---|
| Official URL | 空欄のまま（Search Console での所有権確認が必要なため） |
| Homepage URL | `https://github.com/Driedsandwich/reposhout` |
| Support URL | `https://github.com/Driedsandwich/reposhout/issues` |
| Mature content | オフのまま |

---

## 3. Privacy practices タブ

### Single purpose

```
RepoShout has one purpose: to open X's post composer pre-filled with a one-line
description generated from the route of the GitHub page the user is currently
viewing, together with that page's link. The page title is not read or sent.
```

### Permission justification

**activeTab**

```
RepoShout needs the URL of the tab the user is currently viewing in order to
compose the post text (for example "owner/repo" or "Issue #123 · owner/repo")
and to build the x.com share link. The page title is not read.

activeTab was chosen deliberately over host permissions or the "tabs" permission
because access is granted only when the user explicitly invokes the extension --
by clicking the toolbar icon or pressing the keyboard shortcut -- and only for
that one tab, instead of standing access to every site. RepoShout reads that
tab's URL once, at the moment of invocation, and does not monitor the tab or
browsing in the background.

The URL is used solely to decide whether the page may be shared and to construct
the share link from its validated parts. The extension does not store it, does
not log it, and does not send it to the developer or to any server the developer
operates. They are placed in X's own Web Intent link, so
they reach X when the composer opens -- that is the function the user asked for.
```

**storage**

```
RepoShout opens the X composer in a window it creates itself, and lets the user
dismiss that window with the Escape key. To do that safely it has to know which
window it opened, so that Escape can never close a window the user opened.

Two values are written: the window identifier returned by
chrome.windows.create(), and the time that window was opened. No URLs, no page
titles, no page content, no owner or repository names, no post text, no browsing
history.

It is written to chrome.storage.session, which is held in memory, is never
written to disk, and is not readable by content scripts. An entry is removed
when that window closes, and Chrome clears the whole area when the browser
closes and when this extension is disabled, reloaded or updated.

After 12 hours an entry stops counting as evidence that the extension opened
that window, and it is deleted the next time the extension reads it. That is a
rule about what an old entry may still prove, not a delete timer: no alarm wakes
the extension at the 12-hour mark, so an unused entry can sit in memory until
one of the events above clears it.

This replaces the previous approach of identifying the window by a fixed name,
which any web page could copy.
```

**Host permission: github.com**（content script の欄がある場合）

```
The in-page Share button is injected into GitHub's own action row so that
sharing takes one click from where the user already is.

What the content script does on github.com:

- It locates GitHub's action row. It reads the page structure only to find that
  row, and it does not inspect the body content of the page.
- It adds one <style> element to the document head, and one wrapper containing
  one Share button. The wrapper is an <li> or a <div>, depending on which
  container GitHub uses on that page. To line the button up it also reads a
  little of the surrounding layout: whether the row exists, how its first child
  is built, and the computed display, float, margin and height of the
  neighbouring button. It re-checks that shortly after insertion (about 100, 500
  and 1500 ms), roughly once a second, and when you return to the tab.
- When a page cannot be shared, it adds one small status message near the corner
  of the window. It removes itself after a few seconds and contains no URL, no
  parameter name and no value -- only a fixed sentence for the reason. This is
  added even on pages where the expected container was never found.
- It does not modify, delete, or replace any existing GitHub element. If the
  expected container is not found, no button is added.
- When -- and only when -- the user activates that button with a real click, it
  reads nothing from the page in order to build the X Web Intent: pressing the
  button sends the background service worker a message that carries no data, and
  the service worker builds the link from the tab's URL
  link. A click synthesised by page JavaScript is refused (event.isTrusted).
- It does not read cookies or form fields, runs no analytics, and makes no
  network request of its own.

The toolbar icon and the keyboard shortcut are a separate path: they do not use
this content script to build the post or to read the page. They read the current
tab's URL through the activeTab permission, which is granted when the user
invokes the extension, and only for that one tab. When they cannot share the
page, they ask this content script to show the status message described above.
```

**Host permission: x.com**

```
This script has exactly one job: it registers a single keydown listener, checks
event.key on each press and immediately ignores anything other than an unmodified
Escape, so the user can dismiss the share window the extension just opened.

It reads no page content from X. This script itself stores nothing and transmits
nothing; the extension's storage permission is used only by its service worker,
to remember the identifier and opening time of each window it opened.

Before closing anything it asks the extension's service worker whether this
window is one the extension opened itself. The only evidence accepted is the
window identifier returned by chrome.windows.create. A web page cannot read or
forge that identifier. If it does not match -- which is the case for every X tab
the user opened themselves -- the script does nothing. It cannot close the
user's own X tabs. This is covered by end-to-end tests in the repository that
load the extension into a real browser (test/extension.e2e.mjs), including one
that opens a window imitating the previous version's fixed window name and
asserts that Escape leaves it alone.

Narrowing the match pattern to https://x.com/intent/* was considered and
rejected: Chrome rounds permission warnings to the host, so the narrower pattern
shows the user the same warning while breaking the feature whenever X redirects
the popup (for example to /i/flow/login when the user is signed out).
```

### Data usage

**この欄の答えは [DATA_DISCLOSURE.json](DATA_DISCLOSURE.json) が正本です。** いまは正本から写した表で、ずれるとテストが落ちます。
<!-- HISTORICAL_CLAIM:start reason="第5回監査より前の文書構成。現在の運用ではない" -->以前はこの表と [STORE_DASHBOARD_CHANGES.md](STORE_DASHBOARD_CHANGES.md) で答えが食い違っていて、どちらを見るかで申告が変わる状態でした（第5回監査 R5-001）。<!-- HISTORICAL_CLAIM:end -->

| 質問 | 回答 | 理由 |
|---|---|---|
| Personally identifiable information | **Yes** | 共有できるページでは、GitHubの所有者名とリポジトリ名が**必ず**共有URLと投稿本文に入る（公式FAQはPIIの例に username を挙げている）。ページのタイトルは読まず送らない |
| Health information | No | 扱わない |
| Financial and payment information | No | 扱わない |
| Authentication information | **要確認**（本人の答え: No・設問文の記録待ち） | 資格情報そのものは扱わないが、操作時に現在のタブのURL全体をいったん受け取る。設問文を読んで本人が確定する |
| Personal communications | No | 扱わない |
| Location | No | 扱わない |
| Web history | **Yes** | 利用者が見ているページのURLが、第三者であるXへ渡るため |
| User activity | **要確認**（本人の答え: No・設問文の記録待ち） | クリック・スクロール・入力内容は読まない。x.com で keydown を1つ見て Escape かどうかだけ判定する（保存も送信もしない）。設問文を読んで本人が確定する |
| Website content | **Yes** | ボタンを差し込む位置を探すためにページのDOMを端末内で読むため（ページのタイトルは読まず、Xへも送らない） |

3つの証明にすべてチェック（該当なし・遵守）:

- [ ] 収集データを承認された用途以外に使用・転送しない
- [ ] 収集データを第三者に販売しない
- [ ] 信用力判断・融資目的に使用・転送しない

> **1.0.0 と 1.0.1 は9項目すべてを No で申告して審査を通っています。**
> しかしその根拠として書いていた「何も送信しないから」は**事実ではありませんでした**。
> Shareを押すと、生成した1行とURLは投稿画面が開いた時点でXへ渡ります（タイトルは送りません）。
> **通ったという実績は、回答が正確だったことの証明にはなりません。**
>
> 送り先の区別: **開発者は何も受け取りません**（サーバーが存在しません）。渡る先はXだけで、
> タイミングは投稿画面が開いた時点、Postを押すかどうかは利用者が決めます。
> 送ったものは保存しません（`chrome.storage.session` に入るのはウィンドウIDと時刻だけです）。

### Privacy policy URL

```
https://github.com/Driedsandwich/reposhout/blob/main/PRIVACY.md
```

到達性は 2026-08-01 に HTTP 200 で確認済みです。

---

## 4. Distribution タブ

| 欄 | 値 |
|---|---|
| Payments | Free（課金なし） |
| Visibility | Public |
| Distribution regions | All regions（絞る理由がないため） |

---

## 5. Submit for review

- [ ] 左メニューの各タブに赤い未入力マークが残っていないか確認
- [ ] **Submit for review** を押す
- [ ] 確認ダイアログで「審査通過後すぐ公開」か「手動で公開」かを選ぶ
      （初回は**手動公開**にしておくと、通過後に自分のタイミングで出せます）

審査は通常数日です。差し戻された場合は理由が記載されたメールが届くので、その文面を共有していただければ原因を特定して直します。

**実績**: 1.0.0 は 2026-08-01提出 → 08-02通過。1.0.1 は 08-02提出 → 08-03通過。いずれも1日で、差し戻しはありません。

**1.1.0 は権限を1つ増やします**（`storage`）。Chromeの画面上で新しい警告は出ない種類の権限ですが、権限が増える更新は審査が長くなることがあります。上の「storage」の正当化文をそのまま貼ってください。

---

## 6. あとから日本語の掲載を足す場合

`_locales/en/messages.json` と `_locales/ja/messages.json` を作り、`manifest.json` の `name` / `description` を `__MSG_...__` 形式に変えると、ストア掲載が言語ごとに切り替わります。初版は英語のみで提出し、必要になってから追加するのが簡単です。作業はこちらで実施できます。

---

## 競合状況（掲載文を書くときの前提）

ストアに近い領域の拡張が1件あります。

| 項目 | 実測（2026-08-01） |
|---|---|
| 名称 | [RepoCast — GitHub repo share copy & cards](https://chromewebstore.google.com/detail/lpkhpmjlkjgdlnajljaipakcnhgdodfe) |
| バージョン / 更新 | v1.0.5 / 2026-07-18 |
| 利用者 | **3人**（評価5.0・1件） |
| 機能 | GitHubリポジトリページにボタンを追加し、サイドパネルで X / LinkedIn / Reddit / WhatsApp / Discord 向けの共有文と共有カードを生成 |

RepoShout は宛先をXに絞り、サイドパネルもカード生成も持ちません。差別化は次の3点です（いずれも実測に基づく事実で、README にも記載済み）。

1. ログイン状態とログアウト状態の**両方**に対応（GitHubはこの2つで実装が別物。どちらの操作列にもボタンを置き、ボタンを置けないページはツールバー/ショートカットで補っている）
2. 文字数の数え方を**Xの規則に沿わせ、ずれるときは多めに数える側へ倒している**（半角カタカナ・絵文字・スキーム無しドメインを含む）。固定した公式コーパスの文字数対象節・手書きの期待値・生成した敵対的コーパスを `twitter-text` 3.1.0 と突き合わせた範囲では、過少計数は検出されていない（有限の回帰検査であり、全入力の証明ではない）。実際のChromeへ拡張を読み込む**E2E**も含め、`npm test` の全テストが通ることを確認している
3. Open / Merged / Closed の状態を**意図的に出さない**（ログイン状態で読み取り値が食い違う事象を実測したため）

それ以前の同種拡張（2015 / 2018 / 2021）はいずれも更新停止かつManifest V2世代で、現在は動作しません。

---

## 参考: 名前欄の上限

**75文字**です（[公式ドキュメント](https://developer.chrome.com/docs/extensions/reference/manifest/name)で確認）。2024-02-22に45文字から引き上げられており、[Chromium拡張のアナウンス](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/mpDvFpT0KJM/m/WWFFQZFyAAAJ)に「a universal limit of 75 characters for an extension's name field in their manifest.json」と記載があります。古い資料には45文字と書かれていることがあるので注意してください。

この枠を使って「固有名 — 機能説明」の形にしています。固有名だけでは誰も検索しませんし、機能語だけでは他社商標が名前の主役になってしまうためです。`short_name`（`RepoShout`・9文字）は狭い表示領域用で、12文字以内が推奨されます。

---

## 7. 付録: 初回登録の手順（いまは使いません）

**この節は、まだ公開していない拡張機能を新規に登録するときのものです。**
RepoShout は 1.0.1 が公開済みなので、更新のときは §1 のとおり
既存アイテムの **Package → Upload New Package** を使ってください。

新規登録の場合だけ、次の入口から入ります。

```
「新しいアイテムを追加」→ ZIPをドラッグ
```

そのあとの Store listing / Privacy practices / Distribution の各欄は、
§2 以降と同じ内容を入力します。

