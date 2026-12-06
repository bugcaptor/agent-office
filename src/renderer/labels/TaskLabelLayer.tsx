// src/renderer/labels/TaskLabelLayer.tsx
//
// 머리 위 작업 라벨 레이어. 캔버스 위 절대배치 DOM. 텍스트/표시
// 조건은 React(store 셀렉터)로, 위치는 bus의 per-frame 앵커 콜백에서
// style.transform 직접 갱신(리렌더 없음)으로 나눈다.
//
// 일하는 캐릭터(에이전트 CLI가 떠 있음, 셸 캐릭터는 세션이 돌 때)는 폴더·목표·지금 하는 일 두 줄을,
// 쉬는 캐릭터(로비)는 작업 폴더 이름만 보인다 — 로비에서도 어느 폴더 작업자인지 골라 갈 수 있게.
// 등록된 저장소 층 책상에서 일하는 캐릭터는 층 간판이 이미 저장소 이름이라 이름표에서 폴더 이름을 빼고 브랜치만 둔다.
// 나란한 책상의 이름표가 가로로 겹치면 `stackLabels`로 한 칸씩 올려 글씨가 섞이지 않게 한다.
import { useEffect, useRef } from "react";
import { useAppStore } from "../store/appStore";
import type { LabelAnchor, OfficeBus } from "../office/bus";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { useWorkItemStore } from "../workpanels/workItemStore";
import { deriveTaskLabelLines, effectiveCwd, projectCwd, projectLabel } from "./labelText";
import { worktreeTitleResolver } from "./worktreeTitle";
import { stackLabels, type LabelBox } from "./labelStack";
import "./labels.css";

const GOAL_FALLBACK_MAX = 24; // 원문 폴백 절단(1줄 목표 자리)
const CURRENT_FALLBACK_MAX = 30; // 원문 폴백 절단(2줄)

export function TaskLabelLayer({ bus }: { bus: OfficeBus }) {
  const agents = useAppStore((s) => s.agents);
  const sessions = useAppStore((s) => s.sessions);
  const agentClis = useAppStore((s) => s.agentClis);
  const taskLabels = useAppStore((s) => s.taskLabels);
  const timeTracking = useAppStore((s) => s.timeTracking);
  // cwd→브랜치(gitBranchWatcher가 30초마다 채운다). 키가 있을 때만 line1의
  // 프로젝트명 뒤에 "(브랜치)"가 붙는다 — 비저장소/detached는 키가 없다.
  const gitBranches = useAppStore((s) => s.gitBranches);
  // 타워에 층이 있는 저장소 key(그 층 책상에서 일하면 간판이 이름을 보여 준다).
  const floorKeys = useRepoRegistry((s) => s.repos).map((r) => r.key);
  // 워크트리 이름 → 업무 제목(이름표에 `저장소 ⎇ 업무 제목`).
  const worktreeTitle = worktreeTitleResolver(useWorkItemStore((s) => s.items));
  const elems = useRef(new Map<string, HTMLDivElement>());

  useEffect(
    () =>
      bus.onLabelAnchorsChanged((anchors: ReadonlyMap<string, LabelAnchor>) => {
        const boxes: LabelBox[] = [];
        for (const [id, el] of elems.current) {
          const a = anchors.get(id);
          if (!a) {
            el.style.visibility = "hidden";
            continue;
          }
          el.style.visibility = "visible";
          // 가운데·아래 맞춤을 픽셀 단위로 직접 계산한다: translate(-50%, -100%)는 홀수 폭에서 반픽셀에 놓여 글씨가 흐려진다.
          const w = el.offsetWidth;
          const h = el.offsetHeight;
          boxes.push({ id, x: Math.round(a.x - w / 2), y: Math.round(a.y - h), w, h });
        }
        const ys = stackLabels(boxes);
        for (const b of boxes) {
          const el = elems.current.get(b.id);
          if (el) el.style.transform = `translate(${b.x}px, ${ys.get(b.id) ?? b.y}px)`;
        }
      }),
    [bus]
  );

  const rows = Object.values(agents).flatMap((agent) => {
    const status = sessions[agent.id]?.status;
    const live = status === "starting" || status === "running";
    const label = taskLabels[agent.id];
    // 세션 시작 폴더 기준(캐릭터에는 작업 폴더가 없다). 세션이 없으면 폴더도 없다.
    const dir = live ? sessions[agent.id] : undefined;
    const cwd = effectiveCwd(label, dir?.cwd);
    const branch = cwd && !dir?.home ? gitBranches[cwd] : undefined;
    const working = live && (agent.shellAssist ? true : !!agentClis[agent.id]);
    if (!working) {
      // 쉬는 캐릭터: 세션 폴더 이름(저장소면 브랜치까지)만. 홈·세션 없음이면 없다.
      const project = projectLabel(projectCwd(label, dir), { branch, worktreeTitle });
      if (!project) return [];
      return [{ id: agent.id, line1: project, line2: undefined, phase: "resting" }];
    }
    // 두 줄 파생 규칙은 labelText.deriveTaskLabelLines로 일원화(이슈 #44 T1).
    // 표시 결과는 종전과 동일하되 터미널 요약 표시와 규칙을 공유한다.
    const onFloor = !!dir && !dir.home && !!dir.repoKey && floorKeys.includes(dir.repoKey);
    const { line1, line2 } = deriveTaskLabelLines(label, dir, {
      goalMax: GOAL_FALLBACK_MAX,
      currentMax: CURRENT_FALLBACK_MAX,
      branch,
      hideProject: onFloor,
      worktreeTitle,
    });
    if (!line1 && !line2) return [];
    const phase: string = timeTracking[agent.id]?.phase ?? "idle";
    return [{ id: agent.id, line1, line2, phase }];
  });

  return (
    <div className="task-label-layer">
      {rows.map((r) => (
        <div
          key={r.id}
          className={`task-label phase-${r.phase}`}
          ref={(el) => {
            if (el) elems.current.set(r.id, el);
            else elems.current.delete(r.id);
          }}
        >
          {r.line1 && <div className="task-label-line1">{r.line1}</div>}
          {r.line2 && <div className="task-label-line2">{r.line2}</div>}
        </div>
      ))}
    </div>
  );
}
