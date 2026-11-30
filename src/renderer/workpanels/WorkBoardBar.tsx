// 업무 패널 머리 줄: 보드 고르기(이 머신 / 연동 머신들, 머신 연동 호스트일 때만)와 묶기(담당자별 | 저장소별).
import { useTranslation } from "react-i18next";
import { useRemoteFloors } from "../link/remoteFloors";
import { selectBoard, useRemoteBoard } from "../link/remoteBoard";
import { useWorkGroupByStore } from "./panelLayoutStore";
import { useWorkItemStore } from "./workItemStore";

export function WorkBoardBar() {
  const { t } = useTranslation("workpanels");
  const machines = useRemoteFloors((s) => s.office.machines);
  const selected = useRemoteBoard((s) => s.selected);
  const groupBy = useWorkGroupByStore((s) => s.groupBy);
  const setGroupBy = useWorkGroupByStore((s) => s.setGroupBy);
  const current = selected && machines.some((m) => m.deviceId === selected) ? selected : "";
  return <div className="work-board-bar">
    {machines.length > 0 && <label className="work-board-pick" title={t("board.pickHint")}>
      <select value={current} aria-label={t("board.pick")} onChange={(e) => { useWorkItemStore.getState().select(null); selectBoard(e.target.value || null); }}>
        <option value="">{t("board.here")}</option>
        {machines.map((m) => <option key={m.deviceId} value={m.deviceId}>{m.online ? m.name : t("board.offlineOption", { machine: m.name })}</option>)}
      </select>
    </label>}
    <div className="work-group-seg" role="group" aria-label={t("group.hint")} title={t("group.hint")}>
      {(["assignee", "repo"] as const).map((key) => <button key={key} type="button" aria-pressed={groupBy === key} onClick={() => setGroupBy(key)}>{t(`group.${key}`)}</button>)}
    </div>
  </div>;
}
