// 작업 큐 트리거 목록(이 머신의 큐 루트 id → `QueueTriggerView`). 큐 상세·업무 카드 칩이 같이 본다.
// 백엔드가 실행·정의를 바꾸면 `queue-triggers-changed`를 보낸다. 큐 루트의 켜짐·담당·본문이 바뀌면(트리거 켜짐 지문이
// 깨질 수 있다) 렌더러 쪽 변경이라 이벤트가 없으므로, 업무 목록에서 큐 루트가 바뀔 때도 잠시 뒤 다시 받는다.
import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { Events } from "@shared/ipc";
import type { QueueTriggerView } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useWorkItemStore } from "./workItemStore";
import { queueAgentOf } from "./workQueue";

const ROOT_CHANGE_DELAY_MS = 800;

interface QueueTriggerStore {
  byRoot: Record<string, QueueTriggerView>;
  loaded: boolean;
  refresh(): Promise<void>;
  /** IPC 답으로 받은 하나를 바로 반영한다(다음 refresh 전에 화면이 따라오게). */
  put(view: QueueTriggerView): void;
  drop(root: string): void;
}

export const useQueueTriggerStore = create<QueueTriggerStore>((set) => ({
  byRoot: {},
  loaded: false,
  refresh: async () => {
    try {
      const list = await tauriApi.queueTriggersList();
      if (Array.isArray(list)) set({ byRoot: Object.fromEntries(list.map((v) => [v.root, v])), loaded: true });
    } catch {
      // 앱이 뜨는 중이거나 테스트 더블에 없다.
    }
  },
  put: (view) => set((s) => ({ byRoot: { ...s.byRoot, [view.root]: view } })),
  drop: (root) => set((s) => {
    const { [root]: _gone, ...rest } = s.byRoot;
    return { byRoot: rest };
  }),
}));

/** 큐 루트의 트리거 판단에 드는 것만 모은 서명(바뀌면 다시 받는다). */
function rootSignature(): string {
  return JSON.stringify(useWorkItemStore.getState().items
    .filter((i) => i.queue)
    .map((i) => [i.id, i.queue?.enabled, queueAgentOf(i), i.title, i.body, i.status]));
}

/** 부팅 배선(`bootstrap.ts`, 메인 창). */
export function installQueueTriggers(): () => void {
  let disposed = false;
  let unlisten: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => { if (!disposed) void useQueueTriggerStore.getState().refresh(); };
  void listen<string>(Events.queueTriggersChanged, refresh)
    .then((off) => { if (disposed) off(); else unlisten = off; })
    .catch(() => { /* 앱 밖 */ });
  let signature = rootSignature();
  const offItems = useWorkItemStore.subscribe(() => {
    const next = rootSignature();
    if (next === signature) return;
    signature = next;
    clearTimeout(timer);
    timer = setTimeout(refresh, ROOT_CHANGE_DELAY_MS);
  });
  refresh();
  return () => { disposed = true; clearTimeout(timer); offItems(); unlisten?.(); };
}
