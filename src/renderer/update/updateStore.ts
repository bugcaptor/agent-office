// src/renderer/update/updateStore.ts
//
// 앱 업데이트 상태. 시작할 때 한 번 GitHub 최신 릴리즈를 확인해(설정 `updateCheckEnabled`)
// 새 버전이면 하단 배지를 띄운다. 사람이 누를 때만 받고(`downloadAppUpdate`), 받은 설치
// 파일을 OS가 연 뒤에는 종료할지 묻는다. 설치는 사람이 마친다.
//
// 다시 기회: "나중에"는 팝업만 닫고 배지는 남는다. 설정·정보 창의 "업데이트 확인"은
// 건너뛴 버전도 다시 보여 준다. 범위 결정은 docs/guide.md "앱 업데이트" 절.
import { create } from "zustand";
import type { UpdateDownloadProgress, UpdateInfo } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";

export type UpdateStatus = "idle" | "checking" | "available" | "latest" | "downloading" | "opened" | "error";

interface UpdateState {
  status: UpdateStatus;
  info: UpdateInfo | null;
  /** 오류가 확인 중에 났는지 받는 중에 났는지(팝업 버튼이 다르다). */
  errorKind: "check" | "download" | null;
  error: string | null;
  progress: UpdateDownloadProgress | null;
  /** 하단 배지를 보일지. 새 버전을 찾으면 켜지고 "이 버전 건너뛰기"로만 꺼진다. */
  badge: boolean;
  checkOnStartup(): Promise<void>;
  /** 사람이 누른 확인. 팝업을 열고 결과를 보인다(건너뛴 버전도). */
  checkNow(): Promise<void>;
  /** 받기 → SHA-256 대조 → OS에 열기. */
  download(): Promise<void>;
  skip(): void;
  /** 팝업을 닫고 배지는 남긴다. */
  later(): void;
}

/** 시작 시 확인이 사람에게 알릴 새 버전인지. 건너뛴 버전은 알리지 않는다. */
export function shouldNotifyOnStartup(info: UpdateInfo, skippedVersion: string): boolean {
  return info.newer && info.latest !== skippedVersion;
}

/** 받기 진행률(0~100). 전체 크기를 모르면 0. */
export function progressPercent(progress: UpdateDownloadProgress | null): number {
  if (!progress || progress.total <= 0) return 0;
  return Math.min(100, Math.floor((progress.received / progress.total) * 100));
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  status: "idle",
  info: null,
  errorKind: null,
  error: null,
  progress: null,
  badge: false,

  async checkOnStartup() {
    if (!useAppStore.getState().appSettings.updateCheckEnabled) return;
    if (get().status !== "idle") return;
    set({ status: "checking" });
    try {
      const info = await tauriApi.checkAppUpdate();
      const notify = shouldNotifyOnStartup(info, useAppStore.getState().appSettings.skippedUpdateVersion);
      set({ info, status: info.newer ? "available" : "latest", badge: notify, errorKind: null, error: null });
    } catch (error) {
      // 시작 시 확인 실패는 조용히 넘긴다(오프라인 등). 수동 확인에서 보인다.
      console.warn("[update] startup check failed:", message(error));
      set({ status: "idle" });
    }
  },

  async checkNow() {
    const { status } = get();
    useAppStore.getState().openModal({ kind: "update" });
    if (status === "checking" || status === "downloading") return;
    set({ status: "checking", errorKind: null, error: null });
    try {
      const info = await tauriApi.checkAppUpdate();
      set({ info, status: info.newer ? "available" : "latest", badge: info.newer || get().badge });
    } catch (error) {
      set({ status: "error", errorKind: "check", error: message(error) });
    }
  },

  async download() {
    if (get().status === "downloading") return;
    set({ status: "downloading", progress: null, errorKind: null, error: null });
    try {
      await tauriApi.downloadAppUpdate((progress) => set({ progress }));
      set({ status: "opened" });
    } catch (error) {
      set({ status: "error", errorKind: "download", error: message(error) });
    }
  },

  skip() {
    const latest = get().info?.latest;
    if (latest) useAppStore.getState().updateAppSettings({ skippedUpdateVersion: latest });
    set({ badge: false });
    useAppStore.getState().closeModal();
  },

  later() {
    useAppStore.getState().closeModal();
  },
}));
