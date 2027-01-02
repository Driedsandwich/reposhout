/*
 * 変異対照の「目印」の形。**ここ1か所だけ**に置く（第26回監査 R26-001）。
 *
 * ランナー（作る側）と検証器（読む側）が別々に形を持つと、片方を緩めても
 * もう片方が黙って通る。境界は1つにする。
 *
 *   GXS_MARK.<名前>            例: GXS_MARK.P18 / GXS_MARK.SHARED_04
 *
 * ⚠️ **長さの上限をここに書かない。**
 * 伏字が `[A-Za-z0-9_-]{24,}` を `<token>` へ潰すので、長い1語にすると
 * 証跡から目印が消えて外から再照合できなくなる（第26回に実測10件）。
 * だがそれは**形の問題ではなく、伏字を通しても残るかという性質**なので、
 * ランナー側で `maskSecrets(marker) === marker` を、検証器側で
 * 「証跡に残った本文に目印が在るか」を、**実際に測って**確かめる。
 * ここに 23 文字などと書くと、その実測の行は外しても落ちない飾りになる。
 *
 * ⚠️ 予約形にする理由: 第25回の目印は「対象ファイルの中で一意な部分文字列」
 * だったので、Node が自動で出す `Expected values to be strictly equal:` の
 * `xpected ` が目印として通った（P18／P19）。**一般的な文言を目印にできない**形にする。
 */
/*
 * 目印が、assertion に**明示したメッセージの先頭**にあるか（第29回監査 R29-002）。
 *
 * 第28回は、Node の自動の見出しを並べて外していた。並べ漏れた形（`ifError got unwanted exception: …`・
 * 検証関数が false を返したときの `Caught error:`）では、受けたエラーの文に出た目印を明示のメッセージと
 * 見なした。見出しの種類は Node の版でも変わるので、外す一覧ではなく**認める形を限る**:
 *   ・本文が目印で始まる
 *   ・`Missing expected exception（rejection）: ` か `Got unwanted exception（rejection）: ` の直後
 *     （Node が明示のメッセージの前に付ける。受けたエラーの文は `Actual message:` の側にしか出ない）
 * それ以外は、明示のメッセージかどうか確かめられないので認めない。先頭の引用符は TAP の値の囲み。
 */
const MESSAGE_LEAD = /^['"`]?(?:(?:Missing expected (?:exception|rejection)(?: \([^()\n]*\))?|Got unwanted (?:exception|rejection)): )?/;
export function markerLeadsMessage(body, marker) {
  const text = String(body || '');
  const rest = text.slice(MESSAGE_LEAD.exec(text)[0].length);
  return rest.startsWith(marker) && !/^[A-Z0-9_.]/.test(rest.slice(marker.length));
}

export const MARKER_PREFIX = 'GXS_MARK.';
export const MARKER_RE = /^GXS_MARK\.[A-Z0-9_]{2,}(?:\.[A-Z0-9_]+)*$/;
