// src/renderer/link/RemoteFloorBar.tsx
//
// 타워 위의 건물 고르기(이 머신 건물 · 붙은 머신 건물)와 다른 머신 캐릭터 hover 카드. 탭을 누르면 타워 카메라가 그 건물로
// 옮겨 간다(타워 옆 건물을 눌러도 같다). 붙은 머신이 없으면 아무것도 그리지 않는다.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { findRemote, floorMachine, machineSummary, selectFloor, useRemoteFloors } from "./remoteFloors";
import { useAppStore } from "../store/appStore";
import { pendingAgentIds } from "../store/selectors";
import { folderName } from "../workpanels/sessionRows";
import { CARD_OFFSET, placeCardPosition } from "../portrait/hoverCardPosition";
import "./remoteFloors.css";

export function RemoteFloorBar() {
  const { t } = useTranslation("office");
  const office = useRemoteFloors((s) => s.office);
  const floor = useRemoteFloors((s) => s.floor);
  // 이 머신 건물: 일하는 수·답 대기 수.
  const working = useAppStore((s) => s.agentOrder.filter((id) => s.agentClis[id] && !s.agents[id]?.shellAssist && !s.notifications.some((n) => n.agentId === id)).length);
  const waiting = useAppStore((s) => pendingAgentIds(s.notifications).size);
  if (!office.machines.length) return null;
  const current = floorMachine(office, floor);
  return (
    <div className="remote-floors">
      <div className="remote-floor-tabs pixel-panel" role="tablist" aria-label={t("floors.aria")}>
        <FloorTab floorKey="local" selected={!current} online working={working} waiting={waiting} onClick={() => selectFloor(null)}>
          {t("floors.local")}
        </FloorTab>
        {office.machines.map((m) => {
          const { working, waiting } = machineSummary(m);
          return (
            <FloorTab key={m.deviceId} floorKey={m.deviceId} selected={current?.deviceId === m.deviceId} online={m.online} working={working} waiting={waiting} onClick={() => selectFloor(m.deviceId)}>
              <span className={`remote-floor-dot${m.online ? " on" : ""}`} aria-hidden="true" />
              {m.name}
            </FloorTab>
          );
        })}
      </div>
      {current && !current.online && <div className="remote-floor-note">{t("floors.offlineNote")}</div>}
      {current && current.online && !current.characters.length && <div className="remote-floor-note">{t("floors.empty")}</div>}
    </div>
  );
}

/**
 * 건물 탭 하나: 이름과 작업·답 대기 수 배지. 보고 있지 않은 건물에 답을 기다리는 캐릭터가 있으면 탭을 강조한다 —
 * 그 건물은 작게만 보이니 탭만 보고 사람이 가 볼 수 있게. 끊긴 머신은 수를 믿을 수 없어 배지·강조를 뺀다.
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

/** 다른 머신 캐릭터에 올린 포인터 옆의 이름·시작 폴더·상태. */
export function RemoteHoverCard() {
  const { t } = useTranslation("office");
  const hover = useRemoteFloors((s) => s.hover);
  const office = useRemoteFloors((s) => s.office);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const found = hover && findRemote(office, hover.id);
  const foundId = found?.character.id ?? null;

  useLayoutEffect(() => {
    if (!hover || !foundId) {
      setPos(null);
      return;
    }
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos(
      placeCardPosition(
        hover.x,
        hover.y,
        rect.width,
        rect.height,
        window.innerWidth,
        window.innerHeight,
        hover.side ?? "right"
      )
    );
  }, [hover, foundId]);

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
  const left = pos ? pos.x : hover.x + CARD_OFFSET;
  const top = pos ? pos.y : hover.y + CARD_OFFSET;
  return (
    <div
      ref={cardRef}
      className="remote-hover-card pixel-panel"
      style={{ left, top, visibility: pos ? "visible" : "hidden" }}
    >
      <div className="remote-hover-name">{c.name}</div>
      {/* 건물이 곧 머신이라 머신 이름 대신 그 캐릭터의 세션 저장소(없으면 시작 폴더 말단 이름)를 보인다. */}
      <div className="remote-hover-sub" title={c.cwd}>{[c.repo?.name ?? folderName(c.cwd), c.role].filter(Boolean).join(" · ")}</div>
      <div className={`remote-hover-state ${state}`}>{t(`floors.state.${state}`)}</div>
      <div className="remote-hover-hint">{t("floors.openChat")}</div>
    </div>
  );
}
