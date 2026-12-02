// src/renderer/update/__tests__/updateStore.test.ts
//
// 앱 업데이트 상태: 시작 시 확인은 설정·건너뛴 버전을 따르고 실패를 조용히 넘기며,
// 수동 확인은 팝업을 열고 건너뛴 버전도 보인다. 받기는 진행률을 싣고 결과를 상태로 남긴다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings, UpdateDownloadProgress, UpdateInfo } from "@shared/types";

const checkAppUpdate = vi.fn<() => Promise<UpdateInfo>>();
const downloadAppUpdate = vi.fn<(onProgress: (p: UpdateDownloadProgress) => void) => Promise<string>>();
const setAppSettings = vi.fn<(s: Partial<AppSettings>) => Promise<void>>(() => Promise.resolve());

vi.mock("../../ipc/tauriApi", () => ({
  tauriApi: {
    checkAppUpdate: () => checkAppUpdate(),
    downloadAppUpdate: (cb: (p: UpdateDownloadProgress) => void) => downloadAppUpdate(cb),
    setAppSettings: (s: Partial<AppSettings>) => setAppSettings(s),
  },
}));

import { useAppStore } from "../../store/appStore";
import { progressPercent, shouldNotifyOnStartup, useUpdateStore } from "../updateStore";

const initialApp = useAppStore.getState();
const initialUpdate = useUpdateStore.getState();

function info(over: Partial<UpdateInfo> = {}): UpdateInfo {
  return {
    current: "0.8.0",
    latest: "0.8.1",
    newer: true,
    notes: "- 새 기능",
    pageUrl: "https://github.com/bugcaptor/agent-office/releases/tag/v0.8.1",
    publishedAt: null,
    asset: { name: "agent-office_0.8.1_aarch64.dmg", size: 1024 },
    ...over,
  };
}

function settings(over: Partial<AppSettings>) {
  useAppStore.setState({ appSettings: { ...useAppStore.getState().appSettings, ...over } });
}

beforeEach(() => {
  useAppStore.setState(initialApp, true);
  useUpdateStore.setState(initialUpdate, true);
  checkAppUpdate.mockReset();
  downloadAppUpdate.mockReset();
  setAppSettings.mockClear();
});

describe("helpers", () => {
  it("startup notice skips the skipped version and non-newer releases", () => {
    expect(shouldNotifyOnStartup(info(), "")).toBe(true);
    expect(shouldNotifyOnStartup(info(), "0.8.1")).toBe(false);
    expect(shouldNotifyOnStartup(info({ newer: false }), "")).toBe(false);
  });

  it("progress percent is clamped and safe without a total", () => {
    expect(progressPercent(null)).toBe(0);
    expect(progressPercent({ received: 5, total: 0 })).toBe(0);
    expect(progressPercent({ received: 512, total: 1024 })).toBe(50);
    expect(progressPercent({ received: 2048, total: 1024 })).toBe(100);
  });
});

describe("checkOnStartup", () => {
  it("does nothing when the setting is off", async () => {
    settings({ updateCheckEnabled: false });
    await useUpdateStore.getState().checkOnStartup();
    expect(checkAppUpdate).not.toHaveBeenCalled();
  });

  it("shows the badge for a new version without opening the popup", async () => {
    checkAppUpdate.mockResolvedValue(info());
    await useUpdateStore.getState().checkOnStartup();
    expect(useUpdateStore.getState().badge).toBe(true);
    expect(useUpdateStore.getState().status).toBe("available");
    expect(useAppStore.getState().modal.kind).toBe("none");
  });

  it("stays quiet for a skipped version", async () => {
    settings({ skippedUpdateVersion: "0.8.1" });
    checkAppUpdate.mockResolvedValue(info());
    await useUpdateStore.getState().checkOnStartup();
    expect(useUpdateStore.getState().badge).toBe(false);
  });

  it("swallows a failed check", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    checkAppUpdate.mockRejectedValue(new Error("offline"));
    await useUpdateStore.getState().checkOnStartup();
    expect(useUpdateStore.getState().status).toBe("idle");
    expect(useAppStore.getState().modal.kind).toBe("none");
  });
});

describe("manual check and actions", () => {
  it("opens the popup and shows a skipped version again", async () => {
    settings({ skippedUpdateVersion: "0.8.1" });
    checkAppUpdate.mockResolvedValue(info());
    await useUpdateStore.getState().checkNow();
    expect(useAppStore.getState().modal.kind).toBe("update");
    expect(useUpdateStore.getState().status).toBe("available");
    expect(useUpdateStore.getState().badge).toBe(true);
  });

  it("reports latest and check errors", async () => {
    checkAppUpdate.mockResolvedValueOnce(info({ newer: false, latest: "0.8.0" }));
    await useUpdateStore.getState().checkNow();
    expect(useUpdateStore.getState().status).toBe("latest");
    checkAppUpdate.mockRejectedValueOnce(new Error("GitHub HTTP 403"));
    await useUpdateStore.getState().checkNow();
    expect(useUpdateStore.getState()).toMatchObject({ status: "error", errorKind: "check", error: "GitHub HTTP 403" });
  });

  it("later closes the popup but keeps the badge", async () => {
    checkAppUpdate.mockResolvedValue(info());
    await useUpdateStore.getState().checkNow();
    useUpdateStore.getState().later();
    expect(useAppStore.getState().modal.kind).toBe("none");
    expect(useUpdateStore.getState().badge).toBe(true);
  });

  it("skip saves the version and hides the badge", async () => {
    checkAppUpdate.mockResolvedValue(info());
    await useUpdateStore.getState().checkNow();
    useUpdateStore.getState().skip();
    expect(setAppSettings).toHaveBeenCalledWith({ skippedUpdateVersion: "0.8.1" });
    expect(useUpdateStore.getState().badge).toBe(false);
    expect(useAppStore.getState().modal.kind).toBe("none");
  });

  it("download tracks progress, then opened or a download error", async () => {
    downloadAppUpdate.mockImplementationOnce(async (cb) => {
      cb({ received: 512, total: 1024 });
      return "0.8.1";
    });
    await useUpdateStore.getState().download();
    expect(useUpdateStore.getState()).toMatchObject({ status: "opened", progress: { received: 512, total: 1024 } });

    downloadAppUpdate.mockRejectedValueOnce("checksum-mismatch");
    await useUpdateStore.getState().download();
    expect(useUpdateStore.getState()).toMatchObject({ status: "error", errorKind: "download", error: "checksum-mismatch" });
  });
});
