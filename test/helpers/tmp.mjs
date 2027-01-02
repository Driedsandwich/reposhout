/*
 * 試験が使う一時フォルダ。**作ったプロセスが終わる時に自分で消す**。
 *
 * 変異対照は試験を何百回も起動するので、残すと1回で数千個・数 GB になった（2027-01-02 に実測）。
 * 消せない物（Windows で使用中など）があっても、試験の合否は変えない。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made = [];
process.on('exit', () => {
  for (const d of made) {
    try { rmSync(d, { recursive: true, force: true, maxRetries: 2 }); } catch (e) { /* 合否は変えない */ }
  }
});

export function makeTmpDir(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  made.push(d);
  return d;
}
