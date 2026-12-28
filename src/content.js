/*
 * content.js — GitHubのボタン群の左端に共有ボタンを足す
 *
 * 設計方針（壊れにくさを最優先）:
 *  1. 依存する目印は3つだけ。見つからなければ**ボタンを置かない**
 *     （⚠️「何もしない」ではない。拒否の案内はこの経路と無関係に出る＝下の 3）
 *  2. GitHubの既存DOMは読むだけ。書き換え・削除は一切しない
 *  3. 足す要素は次の3種類だけ（第22回監査 R22-001 で数え直した）:
 *       ・head へ <style> 1つ
 *       ・操作列へボタンの入れ物1つ（見つかったときだけ）
 *       ・body へ拒否の案内 <div id="gxs-notice"> 1つ
 *         **操作列が無いページでも足す**——ツールバーとショートカットは
 *         そこでも動くので、断った理由を伝える先が要る
 *  4. ボタンの個数・種類（Pin/Watch/Notifications等）は一切見ない。
 *     見ないことでログイン/ログアウトの差と将来の増減を吸収する
 *  5. 置くために読むのは決まった範囲だけ——目印の有無、先頭の子の作り
 *     （children / tagName）、配置合わせの表示値（display / cssFloat /
 *     marginRight）、隣のボタンの高さ。ページの本文も入力欄も読まない。
 *     タイトルは読まない。URLもここでは読まない（見るのは service worker）
 */
(function () {
  'use strict';

  var LI_ID = 'gxs-share-li';
  var BTN_ID = 'gxs-share-btn';
  var STYLE_ID = 'gxs-share-style';

  /*
   * 挿入先の候補。実測（2026-07-31、2026-08-02にIssue/PRを追加）に基づく。
   *  - リポジトリ・ログイン時 : React新UI。data-testid はGitHubの自動テスト用の名前で、
   *                             見た目のクラス名（prc-Button-ButtonBase-9n-Xk 等のハッシュ）と違い
   *                             ビルドごとに変わらない
   *  - リポジトリ・ログアウト時: 旧UI。pagehead-actions はPrimer由来の長寿クラス
   *  - Issue / PR             : Primer PageHeader のアクション枠。data-component も
   *                             ハッシュ化されない安定した名前
   * 実測ではこの3つはページ種別ごとに排他で、同時に存在しない。
   * PH_Actions が出るのは /issues、/issues/N、/pull/N のみで、
   * リポジトリ直下・Actions・ファイル表示・通知・設定には存在しない（2026-08-02実測）。
   */
  var CONTAINERS = [
    { sel: 'ul[data-testid="repo-header-actions"]', drillIn: false },
    { sel: 'ul.pagehead-actions', drillIn: false },
    { sel: '[data-component="PH_Actions"]', drillIn: true }
  ];

  // X のロゴ（24x24）
  var X_ICON =
    '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" focusable="false">' +
    '<path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"></path>' +
    '</svg>';

  /*
   * Issue/PRの PH_Actions は横幅いっぱいの外枠で、実際のボタンは
   * 内側の右寄せ行（justify-content:flex-end）に入っている。外枠へ足すと
   * ボタン群ではなくタイトルの隣に浮いてしまうため、内側の行を使う。
   * 構造が変わって条件に合わなければ外枠のまま扱う（何もしないよりは安全側）。
   * この掘り下げは PH_Actions だけに適用する。ul 側で同じことをすると、
   * ボタンが1個しかないリポジトリでその <li> の中に潜り込んでしまうため。
   */
  function drillIntoActionRow(el) {
    try {
      if (el.children.length !== 1) return el;
      var inner = el.children[0];
      if (!inner || inner.tagName !== 'DIV' || inner.children.length === 0) return el;
      if (window.getComputedStyle(inner).display.indexOf('flex') === -1) return el;
      return inner;
    } catch (e) {
      return el;
    }
  }

  function findContainer() {
    for (var i = 0; i < CONTAINERS.length; i++) {
      var el = document.querySelector(CONTAINERS[i].sel);
      if (el) return CONTAINERS[i].drillIn ? drillIntoActionRow(el) : el;
    }
    return null;
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    /*
     * 色は GitHub が公開しているテーマ変数を使う。
     * これでライト/ダーク、および配色テーマの切替に自動で追従する。
     * 変数が無い環境向けにライトテーマの実測値をフォールバックに置く。
     */
    style.textContent = [
      '#' + LI_ID + '{list-style:none;}',
      '#' + BTN_ID + '{',
      'display:inline-flex;align-items:center;gap:4px;',
      // 高さは既定28px（両状態での実測値）。実際には隣のボタンを測って上書きする
      'box-sizing:border-box;height:28px;padding:0 12px;',
      'font-family:inherit;font-size:12px;font-weight:500;line-height:20px;',
      'color:var(--button-default-fgColor-rest,#25292e);',
      'background-color:var(--button-default-bgColor-rest,#f6f8fa);',
      'border:1px solid var(--button-default-borderColor-rest,#d1d9e0);',
      'border-radius:6px;cursor:pointer;white-space:nowrap;',
      '-webkit-appearance:none;appearance:none;text-decoration:none;',
      '}',
      '#' + BTN_ID + ':hover{background-color:var(--button-default-bgColor-hover,#eff2f5);}',
      '#' + BTN_ID + ':focus-visible{outline:2px solid var(--focus-outlineColor,#0969da);outline-offset:-1px;}',
      '#' + BTN_ID + ' svg{fill:currentColor;flex-shrink:0;}'
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

  function firstSibling(container) {
    for (var i = 0; i < container.children.length; i++) {
      if (container.children[i].id !== LI_ID) return container.children[i];
    }
    return null;
  }

  /*
   * 隣のボタンの並び方に合わせる。
   * ログイン時のコンテナは flex(gap:8px) なので li に余白は不要だが、
   * ログアウト時は float:left + margin-right:8px の旧レイアウト。
   * どちらかを決め打ちせず、実際の兄弟要素の計算済みスタイルを見て真似る。
   */
  function matchSiblingLayout(li, container) {
    var sibling = firstSibling(container);
    if (!sibling) return;
    try {
      var cs = window.getComputedStyle(sibling);
      if (cs.cssFloat && cs.cssFloat !== 'none') li.style.cssFloat = cs.cssFloat;
      if (cs.marginRight && cs.marginRight !== '0px') li.style.marginRight = cs.marginRight;
    } catch (e) {
      // 取得できなくても致命的ではないので黙って諦める
    }
  }

  /*
   * 隣のボタンの実際の高さに合わせる。
   * 高さを決め打ちしないのは、ログイン時（React）とログアウト時（旧UI）で
   * 高さの作り方が違ううえ、ボーダー幅が 0.5556px に解決される環境があり、
   * padding計算では1px弱ずれるため。実測して合わせるほうが確実で、
   * 将来GitHubがボタンサイズを変えても自動で追従する。
   */
  function matchSiblingHeight(container) {
    /* 高さを書き込むのは自分が作ったボタンだけ（同じ ID のページ側の要素に触らない・R27-004） */
    var btn = isMine(ownButton) ? ownButton : null;
    var sibling = firstSibling(container);
    if (!btn || !sibling) return;
    try {
      var target = sibling.querySelector('button, a') || sibling;
      var h = target.getBoundingClientRect().height;
      // レイアウト前(0)や異常値は無視し、CSS既定の28pxのままにする
      if (h >= 16 && h <= 64) btn.style.height = h.toFixed(3) + 'px';
    } catch (e) {
      // 測れなければ既定値のままで問題ない
    }
  }

  function onClick(event) {
    /*
     * 利用者が実際に押したときだけ動かす。
     * ページ側のスクリプトから `btn.click()` を呼べば投稿画面を開けてしまう
     * 状態だった（2026-08-05の第4回監査で指摘）。実害は「勝手に投稿される」
     * ではなく「勝手に投稿画面が開く」だが、利用者の操作を起点にする設計
     * そのものが崩れるので塞ぐ。
     * isTrusted が読めない環境では、従来どおり動かす（機能を壊さない）。
     */
    if (event && event.isTrusted === false) return;
    event.preventDefault();
    event.stopPropagation();
    requestShare();
  }

  /*
   * 共有の依頼。**送るのは「押されました」だけ。**
   *
   * 第16回監査 R16-003。以前はここで共有URLと投稿文を組み立て、
   * 出来上がったXのURLを service worker へ渡していた。service worker 側は
   * 「送信元が github.com」「x.com/intent で始まる」しか見ずに開いていたので、
   * **何を出すかの判断が2か所に分かれていた**。拡張を更新すると、開いたままの
   * タブには古い content script が残る——そこが古い方針でURLを組めば、
   * 新しい service worker を通しても古い方針のまま外へ出る。
   *
   * いまは、何を出すかを決めるのは service worker だけ。この file は
   * URLも投稿文も組み立てない（組み立てる材料も持っていない）。
   */
  function requestShare() {
    try {
      if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
        showNotice('reload_required');
        return;
      }
      var previousNoticeTimer = ownNotice && ownNotice.gxsTimer;
      chrome.runtime.sendMessage({ type: 'gxs:request-share' }, function (res) {
        // 依頼を渡した後は、窓が開いてから応答だけが途切れた可能性もある。
        var error = chrome.runtime.lastError;
        if (error || !res || typeof res.ok !== 'boolean') {
          // 待っている間に案内が表示されたなら、その内容を優先する。
          if (!ownNotice || ownNotice.gxsTimer === previousNoticeTimer) {
            // 受け口が無ければ依頼は届いていないので、再読み込みを案内できる。
            var noReceiver = error &&
              error.message === 'Could not establish connection. Receiving end does not exist.';
            showNotice(noReceiver ? 'reload_required' : 'open_unknown');
          }
          return;
        }
        /*
         * 第20回監査 R20-005。**service worker が案内を出せなかったときだけ**、
         * ここで定型の案内を出す（`notified` が true なら出さない＝二重にしない）。
         * それまでは `{ok:false}` を受け取っても画面側は何もせず、
         * service worker 側でも例外で案内が出ないと、押しても無反応に見えた。
         */
        if (res.ok === false && res.notified !== true) showNotice(res.reason || 'unsupported');
        /*
         * 第24回監査 R24-003。開いてはいるが Esc が効かないとき、
         * service worker が案内を出せなかった場合だけ、ここで出す
         * （出せていれば `notified` が true なので重ねない）。
         * 対象は**記録できなかったポップアップだけ**（第27回監査 R27-003）。
         * ふつうのタブで開いたとき（tab_confirmed）は正本どおり案内しない。
         */
        else if (res.ok === true && res.state === 'popup_confirmed_untracked'
                 && res.escAvailable === false && res.notified !== true) {
          showNotice('esc_unavailable');
        }
      });
    } catch (e) {
      showNotice('reload_required');
    }
  }

  /* ------------------------------------------------------------
   * 画面へ短い案内を出す（値は出さない）。用途は2つ（第25回監査 R25-004）:
   *   ① 開かなかった理由を伝える（第12回監査 R12-002）
   *   ② **開いたが Esc では閉じられない**ことを伝える（第24回監査 R24-003）
   * ②は共有そのものは成功しているので「送っていない」とは書かない。
   * ------------------------------------------------------------
   * ・出すのは決まった文だけ。URL・パラメータ名・値は出さない
   * ・role="status" で読み上げに乗せ、focus は奪わない
   * ・数秒で消す
   */
  var NOTICE_ID = 'gxs-notice';
  var NOTICE_MS = 6000;

  function noticeTextFor(reason) {
    if (reason === 'credential_like') {
      /*
       * 予備の文言も翻訳ファイルと同じにしておく。**ずれると、言語ファイルを
       * 読めなかったときだけ古い説明が利用者に出る**（第18回監査 R18-005）。
       */
      return t('noticeCredential',
        "This page's address may contain sensitive authentication information, " +
        'so the X composer was not opened. Nothing was sent to X.');
    }
    if (reason === 'open_failed') {
      /* 開こうとしたが開けなかった（第15回監査 R15-005）。黙って終わらない */
      return t('noticeOpenFailed',
        'The X composer could not be opened. Nothing was sent to X.');
    }
    if (reason === 'open_unknown') {
      /*
       * 開いたかどうかをブラウザが教えてくれなかった（第23回監査 R23-003）。
       * 二重に開かないため、ここでは何もしない——起きたことをそのまま伝える。
       */
      return t('noticeOpenUnknown',
        'The browser did not confirm whether the X composer window opened. ' +
        'If a window did open, it may not close with Escape. Nothing else was sent to X.');
    }
    if (reason === 'reload_required') {
      /*
       * 拡張を更新した直後で、この画面に残っているのが古い部品（第16回監査 R16-003）。
       * ここで開くと古い方針のまま外へ出るので、開かずに再読み込みを促す。
       */
      return t('noticeReloadRequired',
        'The extension was updated. Reload this GitHub tab and try again. Nothing was sent to X.');
    }
    if (reason === 'esc_unavailable') {
      /*
       * 窓は開いている。閉じる操作だけが効かない（第24回監査 R24-003）。
       * 「送っていない」とは言えないので、そこは書かない。
       */
      return t('noticeEscUnavailable',
        'The X composer window opened, but this extension cannot close it with Escape. ' +
        'Close the window yourself when you are done.');
    }
    return t('noticeUnsupported', 'This page cannot be shared. Nothing was sent to X.');
  }

  /*
   * 案内の要素は**自分が作った物への参照**だけで扱う（第27回監査 R27-004）。
   * 以前は `getElementById(NOTICE_ID)` で見つかった物を使い回していたので、
   * ページ側に同じ ID の要素があると、その中身を案内の文で書き換え、数秒後に要素ごと消していた。
   * 公開された固定の ID は持ち主の証明にならない。
   */
  var ownNotice = null;

  function isMine(el) {
    return !!(el && el.parentNode && el.isConnected !== false);
  }

  function showNotice(reason) {
    var text = noticeTextFor(reason);
    var el = isMine(ownNotice) ? ownNotice : null;
    if (!el) {
      el = document.createElement('div');
      el.id = NOTICE_ID;
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.style.cssText = [
        'position:fixed', 'z-index:2147483647', 'right:16px', 'bottom:16px',
        'max-width:min(92vw,380px)', 'padding:10px 14px', 'border-radius:8px',
        'font:13px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
        'background:#1f2328', 'color:#fff', 'box-shadow:0 4px 16px rgba(0,0,0,.3)'
      ].join(';');
      document.body.appendChild(el);
      ownNotice = el;
    }
    el.textContent = text;          // 文字列として入れる（HTMLとして解釈させない）
    if (el.gxsTimer) clearTimeout(el.gxsTimer);
    el.gxsTimer = setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, NOTICE_MS);
  }

  /*
   * ツールバー・ショートカットから開けなかったときも、同じ案内を出す。
   * service worker からは**理由の語だけ**を送る（値は送らない）。
   */
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function (msg) {
      if (msg && msg.type === 'gxs-notice') showNotice(msg.reason);
    });
  }

  /*
   * 表示する文字は言語ファイル（_locales）から取る。
   * ツールチップが日本語で固定されていたため、英語圏の利用者には
   * 意味の分からない文字列が出ていた（アナリティクスで米国・Windowsからの
   * 利用を確認したのがきっかけ・2026-08-05）。
   * 取得できない場合に備えて英語を既定にしておく。
   */
  function t(key, fallback) {
    try {
      var s = chrome && chrome.i18n && chrome.i18n.getMessage ? chrome.i18n.getMessage(key) : '';
      return s || fallback;
    } catch (e) {
      return fallback;
    }
  }

  var ownButton = null;
  var ownWrapper = null;

  function buildButton() {
    var btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.title = t('shareButtonTooltip', "Send this page's link to X's composer");
    btn.setAttribute('aria-label', t('shareButtonAria', 'Share on X'));
    btn.innerHTML = X_ICON + '<span></span>';
    // 文字は textContent で入れる（言語ファイルの中身をHTMLとして解釈させない）
    btn.querySelector('span').textContent = t('shareButtonLabel', 'Share');
    btn.addEventListener('click', onClick);
    return btn;
  }

  function inject() {
    var container = findContainer();
    if (!container) return false;                      // 目印が無い＝何もしない

    try {
      var wrapper = document.getElementById(LI_ID);
      if (wrapper) {
        // 置き直すのは、自分が作った器のボタンだけ。
        if (wrapper === ownWrapper && wrapper.parentNode === container &&
            wrapper.children.length === 0 && !document.getElementById(BTN_ID)) {
          ownButton = buildButton();
          wrapper.appendChild(ownButton);
          matchSiblingHeight(container);
        }
        return true;
      }
      ensureStyle();
      /*
       * 器のタグはコンテナに合わせる。リポジトリ側は <ul> なので <li>、
       * Issue/PR側は <div> の flex 行なので <div>。<ul> 以外に <li> を置くのは
       * 不正なHTMLで、ブラウザによって扱いが変わりうるため合わせている。
       */
      var isList = container.tagName === 'UL' || container.tagName === 'OL';
      var li = document.createElement(isList ? 'li' : 'div');
      li.id = LI_ID;
      if (!isList) {
        // flex行の中で、隣のボタンと縦位置を揃える
        li.style.display = 'flex';
        li.style.alignItems = 'center';
      }
      ownButton = buildButton();
      li.appendChild(ownButton);
      matchSiblingLayout(li, container);
      container.prepend(li);                           // prepend＝ボタン群の左端
      ownWrapper = li;
      matchSiblingHeight(container);
      // 隣のボタンのレイアウトが遅れて確定する場合に備えて数回だけ測り直す
      [100, 500, 1500].forEach(function (delay) {
        setTimeout(function () {
          var c = findContainer();
          if (c && isMine(ownButton)) matchSiblingHeight(c);
        }, delay);
      });
      return true;
    } catch (e) {
      return false;                                    // 何があってもGitHubの画面は壊さない
    }
  }

  /*
   * GitHubはページ全体を読み込み直さずに画面を切り替える（Turbo）。
   * 実測ではボタンは遷移後も生き残ったが、リポジトリをまたぐ移動などで
   * 消える可能性は残るため、1秒ごとに存在を確認して必要なら入れ直す。
   * 処理は querySelector 2回ぶんなので負荷は無視できる。
   *
   * ただしChromeは非表示タブのタイマーを凍結する（実測: hidden状態では
   * 9秒間で発火0回、visible状態では9回）。裏に回っている間に消されると
   * 復帰が遅れるため、タブが表示に戻った時点でも即座に入れ直す。
   */
  function start() {
    inject();
    setInterval(inject, 1000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') inject();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
