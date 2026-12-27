// src/renderer/webdash/webDashStore.ts
//
// 웹 상태판의 앱 쪽 상태: 서버 상태(접속 수·주소)와 웹에서 들어온 명령 알림. 그리고 렌더러에만
// 있는 캐릭터 라벨(목표·작업 폴더·브랜치·지금 세션 모델과 사용량)을 서버가 떠 있는 동안 백엔드로 밀어 준다.
import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { Events } from "@shared/ipc";
import { OFFICE_AGENT_ID } from "@shared/types";
import type { WebDashActivity, WebDashLabel, WebDashStatus } from "@shared/types";
import { tauriApi } from "../ipc/tauriApi";
import { useAppStore } from "../store/appStore";
import { currentSessionTotals, formatSessionContext, formatSessionCost, formatSessionTokens, grossTokens } from "../usage/sessionCost";

interface WebDashNotice extends WebDashActivity {
  id: number;
  at: number;
}

interface WebDashState {
  status: WebDashStatus | null;
  notices: WebDashNotice[];
}

export const useWebDashStore = create<WebDashState>(() => ({ status: null, notices: [] }));

/** 알림이 화면에 머무는 시간. */
const NOTICE_MS = 5000;
const LABEL_DEBOUNCE_MS = 1000;
let noticeSeq = 0;

function pushWebDashNotice(activity: WebDashActivity, now = Date.now()): void {
  const notice = { ...activity, id: ++noticeSeq, at: now };
  useWebDashStore.setState((s) => ({ notices: [...s.notices, notice].slice(-3) }));
  setTimeout(() => {
    useWebDashStore.setState((s) => ({ notices: s.notices.filter((n) => n.id !== notice.id) }));
  }, NOTICE_MS);
}

export function setWebDashStatus(status: WebDashStatus): void {
  useWebDashStore.setState({ status });
}

/** 지금 세션의 마지막 모델과 사용량. 사용량을 숨겨도 관측된 모델은 보낸다. */
function webDashSessionLabel(agentId: string): Pick<WebDashLabel, "model" | "usage"> {
  const { appSettings, sessionUsage, sessionUsageSeed } = useAppStore.getState();
  const current = currentSessionTotals(sessionUsage, sessionUsageSeed, agentId);
  if (!current) return {};
  const { sessionId, totals } = current;
  const name = totals.model?.trim();
  const out: Pick<WebDashLabel, "model" | "usage"> = {};
  if (name && name !== "<synthetic>") out.model = { sessionId, name };
  if (appSettings.sessionCostEnabled && (totals.turns > 0 || grossTokens(totals) > 0 || totals.costUsd > 0)) {
    const context = formatSessionContext(totals.context);
    out.usage = { sessionId, tokens: formatSessionTokens(totals), cost: formatSessionCost(totals), turns: totals.turns, ...(context ? { context } : {}) };
  }
  return out;
}

/** 스토어의 작업 라벨 → 웹에 보일 라벨. 일반 에이전트는 세션 정보만 싣는다. */
function webDashLabels(): Record<string, WebDashLabel> {
  const { taskLabels, gitBranches, gitUpstreams, agents, sessions } = useAppStore.getState();
  const out: Record<string, WebDashLabel> = {};
  for (const agentId of Object.keys(agents)) {
    const label = taskLabels[agentId];
    // hook이 본 폴더, 없으면 지금 세션의 시작 폴더(캐릭터에는 작업 폴더가 없다).
    const live = sessions[agentId]?.status === "starting" || sessions[agentId]?.status === "running";
    const cwd = label?.cwd ?? (live ? sessions[agentId]?.cwd : undefined);
    const goal = label?.goal ?? label?.goalFallback;
    const branch = cwd ? gitBranches[cwd] : undefined;
    const upstream = branch && cwd ? gitUpstreams[cwd] : undefined;
    const session = webDashSessionLabel(agentId);
    if (!goal && !cwd && !session.usage && !session.model) continue;
    out[agentId] = {
      ...(goal ? { goal } : {}), ...(cwd ? { cwd } : {}), ...(branch ? { branch } : {}),
      ...(upstream ? { upstream } : {}), ...session,
    };
  }
  const office = webDashSessionLabel(OFFICE_AGENT_ID);
  if (office.usage || office.model) out[OFFICE_AGENT_ID] = office;
  return out;
}

export function installWebDash(): () => void {
  const offs: (() => void)[] = [];
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSent = "";

  const publish = () => {
    timer = undefined;
    if (!useWebDashStore.getState().status?.running) return;
    const labels = webDashLabels();
    const key = JSON.stringify(labels);
    if (key === lastSent) return;
    lastSent = key;
    void tauriApi.webDashPublishLabels(labels).catch((err: unknown) => console.warn("web dash: publish labels failed", err));
  };
  const schedule = () => {
    if (!timer) timer = setTimeout(publish, LABEL_DEBOUNCE_MS);
  };

  const track = (p: Promise<() => void>) => {
    void p.then((off) => (disposed ? off() : offs.push(off)));
  };
  track(listen<WebDashStatus>(Events.webDashStatus, (event) => {
    const wasRunning = useWebDashStore.getState().status?.running;
    setWebDashStatus(event.payload);
    // 서버가 새로 떴으면 라벨을 처음부터 다시 보낸다(백엔드는 빈 상태로 시작한다).
    if (event.payload.running && !wasRunning) lastSent = "";
    schedule();
  }));
  track(listen<WebDashActivity>(Events.webDashActivity, (event) => pushWebDashNotice(event.payload)));
  void tauriApi.webDashStatus().then((status) => {
    if (disposed) return;
    setWebDashStatus(status);
    schedule();
  }).catch(() => {});
  offs.push(useAppStore.subscribe((s, prev) => {
    if (
      s.taskLabels !== prev.taskLabels || s.gitBranches !== prev.gitBranches || s.gitUpstreams !== prev.gitUpstreams || s.agents !== prev.agents
      || s.sessionUsage !== prev.sessionUsage || s.sessionUsageSeed !== prev.sessionUsageSeed
      || s.appSettings.sessionCostEnabled !== prev.appSettings.sessionCostEnabled
    ) schedule();
  }));

  return () => {
    if (disposed) return;
    disposed = true;
    if (timer) clearTimeout(timer);
    for (const off of offs.splice(0)) off();
  };
}
