// src/renderer/repoScripts/repoScriptsModel.ts
//
// 저장소 스크립트 창의 순수 계산: 실패 뒤 저장소 상태 이름표 풀기, 첫 오류에서 멈추는지(`set -e`) 보기.

/** `conflicts:3` → `{ key: "conflicts", n: 3 }`. 숫자가 없으면 `n`도 없다. */
export function repoStatePart(code: string): { key: string; n?: number } {
  const [key, n] = code.split(":");
  const num = n === undefined ? undefined : Number(n);
  return num === undefined || Number.isNaN(num) ? { key } : { key, n: num };
}

/**
 * 첫 오류에서 멈추지 않는 스크립트인지(켤 때 경고만 한다). POSIX `set -e`(`-eu`·`-euo pipefail` 포함)·
 * `set -o errexit`, PowerShell `$ErrorActionPreference = 'Stop'`이 있으면 멈추는 것으로 본다.
 * 한 줄짜리 명령은 실패가 곧 끝이라 경고하지 않는다.
 */
export function lacksErrexit(script: string): boolean {
  const lines = script.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (lines.length <= 1) return false;
  if (lines.some((l) => /^set\s+(-[a-zA-Z]*e[a-zA-Z]*\b|-o\s+errexit\b)/.test(l))) return false;
  if (lines.some((l) => /\$ErrorActionPreference\s*=\s*['"]Stop['"]/i.test(l))) return false;
  return true;
}
