# Security Policy / セキュリティ

## English

### Supported versions

Only the latest published version is supported. Fixes are shipped as a new Chrome Web Store release rather than backported.

### Reporting a vulnerability

**Do not put the details in a public issue.** A public issue is readable by everyone the moment you press submit, including before a fix exists.

GitHub's private vulnerability reporting is **not currently enabled** on this repository (checked 2026-08-05), so the route is:

1. Open an issue titled `Security report — requesting a private channel`, with **no technical detail** in it.
2. The maintainer will reply with a way to send the details privately.

If you would rather not open anything public at all, the Chrome Web Store listing shows the developer's contact address; that address is published by Google as part of the listing, not by this repository, so it is not repeated here.

### What to expect

This is a side project maintained by one person. There is no bounty and no guaranteed response time. What is promised is that a report will not be dismissed without being reproduced.

### Scope

In scope — anything in this repository, in particular:

- The Escape-to-close path on `x.com`. The rule is that only a window the extension opened itself may be closed. A page-controlled way to close a window the user opened is a vulnerability.
- The outbound model in `src/share.js`, which the service worker (`src/background.js`) is the only caller of. The post text is generated from the route and the page title is never read or sent; a page is shareable only when every path segment is an owner name, a repository name, a positive integer or a 40-character hex SHA, and the URL is rebuilt from those validated parts. GitHub's own function namespaces (`/enterprises/…`, `/oauth/…`, `/settings/…`) are refused by a single shared list, and a query parameter on a route's table may appear at most once (unlisted names are dropped). **Any way to get free text or an arbitrary path into the draft post — beyond the owner and repository names, which are sent by design — is a vulnerability** -- a route that should not be shareable, a segment that passes the type check but carries free text, or a transformation of ours that reintroduces raw input. The credential detector is a second layer over what is about to leave; it covers the patterns it defines and is not a guarantee, so a report naming a shape it misses is welcome too.
- Anything that causes the extension to post without the user pressing Post on X.
- **Any way to open X's composer without the current policy having been applied by the service worker.** Since 1.1.8 the in-page button sends only "the button was pressed"; it never builds a composer URL and never opens a window itself. A path that lets a caller hand the service worker a finished URL, or that opens one from the page, is a vulnerability.

Out of scope:

- GitHub's or X's own behaviour
- Attacks that require the user to install a modified copy of the extension
- The absence of a feature (for example, that the extension does not post on your behalf — that is deliberate)

A known limitation: **A tab that was open before an update keeps the previous version's in-page button** until it is reloaded, and that button follows the previous version's rules. Chrome does not replace the content script of a page that is already open, and stopping it from the extension's side would need an extra permission, so the README asks users to reload instead. A way for the *current* version's code to open X's composer without the service worker's policy is still in scope.

---

## 日本語

### 対象バージョン

サポートするのは公開中の最新版だけです。修正は新しいバージョンとして Chrome ウェブストアへ出す形で、古い版への差し戻しは行いません。

### 脆弱性の報告方法

**詳細を公開Issueに書かないでください。** 公開Issueは投稿した瞬間から誰でも読めます。修正ができる前でも同じです。

このリポジトリでは GitHub の非公開脆弱性報告（Private vulnerability reporting）を**現時点で有効にしていません**（2026-08-05確認）。そのため手順は次のとおりです。

1. `Security report — requesting a private channel` という題で、**技術的な詳細を書かずに** Issue を立てる
2. 作者が非公開で詳細を送る方法を返信する

公開の場に何も出したくない場合は、Chrome ウェブストアの掲載ページに開発者の連絡先が表示されています。あれは掲載の仕様としてGoogleが出しているもので、このリポジトリが公開しているものではないため、ここには転記しません。

### 期待できること

個人の趣味で維持しているものです。報奨金はなく、対応期限の保証もありません。約束できるのは、再現を試みずに却下することはしない、という点だけです。

### 対象範囲

対象に含まれるもの——このリポジトリの内容すべて。特に次の3つ。

- `x.com` 上のEscで閉じる処理。ルールは「拡張自身が開いたウィンドウだけを閉じてよい」です。ページ側の操作で利用者のウィンドウを閉じられるなら、それは脆弱性です
- `src/share.js` の出口の設計（呼ぶのは service worker（`src/background.js`）だけです）。投稿本文はルートから生成し、ページのタイトルは読みも送りもしません。GitHubの機能ページ（`/enterprises/…`・`/oauth/…`・`/settings/…`）は単一の一覧で拒否し、表に載っている名前のクエリは1回までです（表に無い名前は落とします）。共有できるのは、パスの全セグメントが所有者名・リポジトリ名・正の整数・40桁の16進のどれかで決まるページだけで、URLはその検査済みパーツから組み直します。**所有者名・リポジトリ名（設計どおり送るもの）のほかに、自由文や任意のパスを下書きへ入れられる経路があれば、それは脆弱性です**——共有できてはいけないルート、型検査を通るのに自由文を運べるセグメント、こちらの変換で生の入力が戻る箇所。資格情報の検出器は出て行く直前の2層目で、定義した形だけを見ています（保証ではありません）。拾えていない形の指摘も対象に含みます
- 利用者がX側で投稿ボタンを押していないのに投稿が行われる経路
- **いまの方針を service worker が当てないまま、Xの投稿画面が開く経路。** 1.1.8 以降、画面内のボタンが送るのは「押されました」だけで、投稿画面のURLを組み立てることも、自分でウィンドウを開くこともありません。完成済みのURLを service worker に渡せる経路や、ページ側から開ける経路があれば、それは脆弱性です

対象外——GitHub や X 自体の挙動、改造した拡張を利用者が自分で入れることを前提とする攻撃、機能が無いこと（例: 代理投稿をしないのは意図的な設計です）。

既知の限界——**更新の前から開いていたタブ**には、読み込み直すまで前の版の画面内ボタンが残り、前の版の決まりで動きます。Chromeはすでに開いているページのコンテンツスクリプトを入れ替えず、拡張の側から止めるには権限を足す必要があるため、READMEで読み込み直しを案内しています。**今の版**のコードで、service worker の方針を通さずにXの投稿画面を開ける経路は、引き続き対象です。
