// src/shared/types/appUpdate.ts
//
// 앱 업데이트 확인 결과. Rust 미러: `src-tauri/src/app_update.rs` `UpdateInfo`·`DownloadProgress`.

/** 이 OS용 설치 파일(이름·크기만. 주소와 해시는 백엔드만 안다). */
export interface UpdateAsset {
  name: string;
  size: number;
}

export interface UpdateInfo {
  /** 이 앱 버전(`0.8.0`). */
  current: string;
  /** GitHub 최신 릴리즈 버전(`v` 없이). */
  latest: string;
  /** latest가 current보다 새로운지. */
  newer: boolean;
  /** 릴리즈 노트(Markdown). */
  notes: string;
  pageUrl: string;
  publishedAt: string | null;
  /** 없으면 이 OS용 파일이 없어 받기 대신 릴리즈 페이지를 연다. */
  asset: UpdateAsset | null;
}

export interface UpdateDownloadProgress {
  received: number;
  total: number;
}
