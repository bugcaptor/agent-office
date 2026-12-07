// src/renderer/workpanels/WorkingStrip.tsx
//
// 업무 패널 맨 위 ‘지금 일하는 중’ 띠: 지금 CLI를 돌리거나 답을 기다리거나, 일을 마치고 아직 확인하지 않은(완료 알림)
// 이 머신 캐릭터마다 얼굴·이름·맡은 업무·저장소를 한 줄로 보인다. 누르면 그 캐릭터 터미널을 연다(사무실도 그 층으로 —
// 알림도 지워져 완료 줄은 빠진다). 보일 캐릭터가 없으면 띠를 그리지 않는다.
import { useTranslation } from "react-i18next";
import type { WorkItem } from "@shared/types";
import { useAppStore } from "../store/appStore";
import { agentNotice } from "../store/selectors";
import { officeBus } from "../ipc/sessionBridge";
import { showAgentFloor } from "../link/localFloors";
import { useRepoRegistry } from "../repoRegistry/repoRegistryStore";
import { checkoutForSession, repoOptionLabel } from "../repoRegistry/workPlace";
import { projectNameFromCwd } from "../labels/labelText";
import { AgentFace } from "./AgentFace";
import { useWorkItemStore } from "./workItemStore";
import { workItemTitle } from "./workItemDraft";
import { workingRows } from "./workingRows";

export function WorkingStrip() {
  const { t } = useTranslation("workpanels");
  const agents = useAppStore((s) => s.agents);
  const agentOrder = useAppStore((s) => s.agentOrder);
  const sessions = useAppStore((s) => s.sessions);
  const timeTracking = useAppStore((s) => s.timeTracking);
  const notifications = useAppStore((s) => s.notifications);
  const items = useWorkItemStore((s) => s.items);
  const registry = useRepoRegistry((s) => s.repos);
  const rows = workingRows({
    agents: agentOrder.filter((id) => agents[id]).map((id) => {
      const session = sessions[id];
      const phase = timeTracking[id]?.phase;
      return { id, status: session?.status, phase, notice: agentNotice(id, notifications, phase), repoKey: session?.repoKey, home: session?.home, cwd: session?.cwd };
    }),
    items,
  });
  if (!rows.length) return null;
  const placeOf = (row: (typeof rows)[number]) => {
    if (row.home) return t("group.noRepo");
    const entry = checkoutForSession(registry, row);
    const path = row.cwd ?? row.repoKey;
    return entry ? repoOptionLabel(registry, entry) : path ? projectNameFromCwd(path) : undefined;
  };
  return <section className="work-working-strip" aria-label={t("working.title")}>
    <h3>{t("working.title")}</h3>
    <ul>{rows.map((row) => {
      const name = agents[row.id]?.name ?? row.id;
      const place = placeOf(row);
      const task: WorkItem | undefined = row.task;
      return <li key={row.id}><button type="button" className={`work-working-row ${row.phase}`} title={t("openTerminalOf", { name })}
        onClick={() => { showAgentFloor(row.id); officeBus.emitAgentClicked(row.id); }}>
        <span className="work-group-face"><AgentFace agentId={row.id} /></span>
        <span className="work-working-text"><strong>{name}</strong>
          <small>{t(`working.phase.${row.phase}`)}{place ? ` · ${place}` : ""}</small>
          {task && <small className="work-working-task">{workItemTitle(task)}</small>}</span>
      </button></li>;
    })}</ul>
  </section>;
}
