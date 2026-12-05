// src/renderer/theme/themeLabel.ts
//
// 테마 라벨 번역. 테마 레지스트리(`themes.ts`)는 i18n을 부르지 않는다 — 오피스·타워 모듈이 테마를 쓰고, 웹 타워 번들이
// i18n 없이 같은 모듈을 묶는다.
import { t } from "@renderer/i18n";
import { THEMES, type ThemeId } from "./themes";

/** 픽커에 노출할 테마 라벨(호출 시점 번역 — 언어 변경을 따라간다).
 *  React 컴포넌트는 이걸 쓰지 말고 자기 `useTranslation`의 `t`로 번역해야
 *  언어가 바뀔 때 리렌더가 걸린다(`t(THEMES[id].labelKey)`). */
export function themeLabel(id: ThemeId): string {
  return t(THEMES[id].labelKey);
}
