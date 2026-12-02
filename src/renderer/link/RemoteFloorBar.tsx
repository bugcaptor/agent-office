// src/renderer/link/RemoteFloorBar.tsx
//
// 오피스 위의 층 단추(이 머신 층들 · 붙은 머신들)와 다른 머신 층 캐릭터 hover 카드. 이 머신 층과 다른 머신 층은
// 캐릭터가 씬 하나에 다 들어가지 않을 때 1층·2층…으로 나뉜다(`localFloors.ts`). 이 머신 층이 하나뿐이고 붙은
// 머신도 없으면 아무것도 그리지 않는다.
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { findRemote, floorMachine, machineSummary, selectFloor, useRemoteFloors } from "./remoteFloors";
import { useLocalFloors } from "./localFloors";
import { localFloorKey, remoteFloorKey } from "../office/map/floorAssignment";
import { folderName } from "../workpanels/sessionRows";
import "./remoteFloors.css";

export function RemoteFloorBar() {
  const { t } = useTranslation("office");
  const office = useRemoteFloors((s) => s.office);
  const floor = useRemoteFloors((s) => s.floor);
  const localSummaries = useLocalFloors((s) => s.summaries);
  const remoteSplit = useLocalFloors((s) => s.remote);
  const split = localSummaries.length > 1;
  if (!office.machines.length && !split) return null;
  const current = floorMachine(office, floor);
  return (
    <div className="remote-floors">
      <div className="remote-floor-tabs pixel-panel" role="tablist" aria-label={t("floors.aria")}>
        {localSummaries.map(({ working, waiting }, i) => {
          const key = localFloorKey(i + 1);
          const label = !split ? t("floors.local") : i === 0 ? t("floors.localFirst") : t("floors.localFloor", { n: i + 1 });
          return (
            <FloorTab
              key={key ?? "local"}
              floorKey={key ?? "local"}
              selected={floor === key}
              online
              working={working}
              waiting={waiting}
              onClick={() => selectFloor(key)}
            >
              {label}
            </FloorTab>
          );
        })}
        {office.machines.flatMap((m) => {
          // 그 머신도 넘치면 "이름 1층 · 2층…"으로 나뉜다. 나누기 전(스냅숏을 막 받음)이면 머신 하나 = 층 하나.
          const summaries = remoteSplit[m.deviceId]?.summaries ?? [machineSummary(m)];
          const many = summaries.length > 1;
          return summaries.map(({ working, waiting }, i) => {
            const key = remoteFloorKey(m.deviceId, i + 1);
            return (
              <FloorTab
                key={key}
                floorKey={key}
                selected={key === floor}
                online={m.online}
                working={working}
                waiting={waiting}
                onClick={() => selectFloor(key)}
              >
                {i === 0 && <span className={`remote-floor-dot${m.online ? " on" : ""}`} aria-hidden="true" />}
                {i === 0 ? (many ? t("floors.machineFirst", { name: m.name }) : m.name) : t("floors.localFloor", { n: i + 1 })}
              </FloorTab>
            );
          });
        })}
      </div>
      {current && !current.online && <div className="remote-floor-note">{t("floors.offlineNote")}</div>}
      {current && current.online && !current.characters.length && <div className="remote-floor-note">{t("floors.empty")}</div>}
    </div>
  );
}

/**
 * 층 탭 하나: 이름과 작업·답 대기 수 배지. 보고 있지 않은 층에 답을 기다리는 캐릭터가 있으면 탭을 강조한다 —
 * 그 층 씬은 안 보이니 탭만 보고 사람이 가 볼 수 있게. 끊긴 머신은 수를 믿을 수 없어 배지·강조를 뺀다.
 */
function FloorTab(props: { floorKey: string; selected: boolean; online: boolean; working: number; waiting: number; onClick: () => void; children: ReactNode }) {
  const { t } = useTranslation("office");
  const { selected, online, working, waiting } = props;
  const alert = online && !selected && waiting > 0;
  const summary = t("floors.summary", { working, waiting });
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      data-floor={props.floorKey}
      className={`remote-floor-tab${selected ? " active" : ""}${online ? "" : " offline"}${alert ? " alert" : ""}`}
      title={!online ? t("floors.offline") : alert ? `${summary}\n${t("floors.waitingHere")}` : summary}
      onClick={props.onClick}
    >
      {props.children}
      {online && working > 0 && <span className="remote-floor-work">{t("floors.working", { count: working })}</span>}
      {online && waiting > 0 && <span className="remote-floor-wait">{t("floors.waiting", { count: waiting })}</span>}
    </button>
  );
}

/** 다른 층 캐릭터에 올린 포인터 옆의 이름·시작 폴더·상태. */
export function RemoteHoverCard() {
  const { t } = useTranslation("office");
  const hover = useRemoteFloors((s) => s.hover);
  const office = useRemoteFloors((s) => s.office);
  const found = hover && findRemote(office, hover.id);
  if (!hover || !found) return null;
  const { machine, character: c } = found;
  const state = !machine.online
    ? "offline"
    : c.needsHuman
      ? "waiting"
      : c.sessionState === "running" || c.sessionState === "starting"
        ? "working"
        : c.sessionState
          ? "idle"
          : "off";
  return (
    <div className="remote-hover-card pixel-panel" style={{ left: hover.x + 12, top: hover.y + 12 }}>
      <div className="remote-hover-name">{c.name}</div>
      {/* 층이 곧 머신이라 머신 이름 대신 그 캐릭터의 시작 폴더 말단 이름을 보인다. */}
      <div className="remote-hover-sub" title={c.cwd}>{[folderName(c.cwd), c.role].filter(Boolean).join(" · ")}</div>
      <div className={`remote-hover-state ${state}`}>{t(`floors.state.${state}`)}</div>
      <div className="remote-hover-hint">{t("floors.openChat")}</div>
    </div>
  );
}
