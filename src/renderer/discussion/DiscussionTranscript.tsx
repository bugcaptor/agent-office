// src/renderer/discussion/DiscussionTranscript.tsx
//
// 토의 보기 창의 속기록 탭. 기록을 라운드별로 시간 순으로 보여 주고, 진행 중이면 새 발언이 아래에 붙는다
// (맨 아래를 보고 있을 때만 따라 내려간다). 긴 발언은 앞부분만 보이고 펼칠 수 있다. 종류·화자로 거르고,
// 내보내기는 필터와 상관없이 전체를 임시 HTML로 브라우저에 연다. 회의록 보드에서 들어오면 그 발언으로 스크롤한다.
// 발언마다 화자 얼굴을 앞에 두고, 발언에 적힌 작업 폴더 그림은 본문 아래 미리보기로 보이며 눌러 크게 본다.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import DOMPurify from "dompurify";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useTranslation } from "react-i18next";

import { HUMAN_PARTICIPANT_ID, type Discussion, type DiscussionImageRef, type DiscussionUtterance } from "@shared/types";
import { AgentFace } from "../workpanels/AgentFace";
import { isHumanParticipantId, memberLabel, useParticipantLabel } from "./participants";
import { tauriApi } from "../ipc/tauriApi";
import { renderMarkdown } from "../markdown/renderMarkdown";
import { useNow } from "../workpanels/AutoRunUsage";
import { useRoleStore } from "./roleStore";
import { humanTurnOf, participantsModeratorFirst } from "./discussionModel";
import { speakingSince } from "./officeStage";
import { appMediaUrl, isTauriRuntime, mediaKindOf, type ChatMediaKind } from "../chatView/chatViewModel";
import {
  TRANSCRIPT_GROUPS, clockTime, composeTranscriptMarkdown, isLongUtterance, openingProgress, speakerName, speakerRole,
  transcriptGroup, transcriptRows, type TranscriptGroup,
} from "./transcriptModel";

/** 맨 아래에서 이 거리(px) 안이면 새 발언을 따라 내려간다. */
const STICK_PX = 48;
const FOCUS_FLASH_MS = 2000;
/** 새 발언이 붙은 뒤 미디어 목록을 다시 묻기까지(앱이 토의 파일을 저장할 틈). */
const IMAGE_SCAN_DELAY_MS = 400;
/** 미디어 경로처럼 보이는 글이 하나도 없으면 묻지 않는다. */
const IMAGE_HINT = /\.(png|jpe?g|gif|webp|bmp|ico|avif|svg|mp4|m4v|webm|mov|ogv|mp3|wav|ogg|opus|m4a|aac|flac|pdf)\b/i;
/** 받은 그림(`data:` URL, 없으면 null). 키는 `토의:위치:순번`. */
const imageCache = new Map<string, string | null>();

interface ZoomImage { kind: ChatMediaKind; src: string; source: string; startTime?: number }

/** 발언 위치 → 그 발언에 적힌 그림. 이 머신 토의만 채워진다. */
function useTranscriptImages(d: Discussion): ReadonlyMap<number, DiscussionImageRef[]> {
  const [images, setImages] = useState<ReadonlyMap<number, DiscussionImageRef[]>>(() => new Map());
  const hinted = useMemo(() => d.transcript.some((u) => IMAGE_HINT.test(u.text)), [d.transcript]);
  useEffect(() => {
    if (!hinted) return;
    let live = true;
    const timer = window.setTimeout(() => {
      tauriApi.discussionImages(d.id).then(
        (list) => { if (live) setImages(new Map(list.map((x) => [x.index, x.images]))); },
        (error: unknown) => console.warn("discussion: transcript images failed", error),
      );
    }, IMAGE_SCAN_DELAY_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [d.id, d.transcript.length, hinted]);
  return hinted ? images : EMPTY_IMAGES;
}
const EMPTY_IMAGES: ReadonlyMap<number, DiscussionImageRef[]> = new Map();

/** 에이전트가 쓴 글 안의 링크는 웹뷰가 아니라 OS로 연다(http·https만). */
export function openMarkdownLink(e: MouseEvent<HTMLElement>): void {
  const anchor = (e.target as HTMLElement).closest("a");
  if (!anchor) return;
  e.preventDefault();
  const href = anchor.getAttribute("href") ?? "";
  if (/^https?:\/\//i.test(href)) void openUrl(href).catch((error: unknown) => console.warn("discussion: link open failed", error));
}

export function DiscussionTranscript({ discussion: d, focus }: { discussion: Discussion; focus?: number }) {
  const { t } = useTranslation("discussion");
  const label = useParticipantLabel();
  // 역할 이름이 바뀌면 다시 그린다.
  useRoleStore((s) => s.roles);
  const [groups, setGroups] = useState<ReadonlySet<TranscriptGroup>>(() => new Set(TRANSCRIPT_GROUPS));
  const [speaker, setSpeaker] = useState<string>();
  const [exportFailed, setExportFailed] = useState(false);
  const rows = useMemo(() => transcriptRows(d.transcript, { groups, speaker }), [d.transcript, groups, speaker]);
  const listRef = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  const [flash, setFlash] = useState<number | undefined>(focus);
  const images = useTranscriptImages(d);
  const [zoom, setZoom] = useState<ZoomImage>();

  // 처음: 가리킨 발언이 있으면 그리로, 아니면 맨 아래로.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const target = focus !== undefined ? list.querySelector<HTMLElement>(`[data-index="${focus}"]`) : null;
    if (target) {
      // 목록이 offsetParent다(position: relative).
      list.scrollTop = Math.max(0, target.offsetTop - 4);
      stick.current = false;
    } else list.scrollTop = list.scrollHeight;
  }, [focus]);
  useEffect(() => {
    if (flash === undefined) return;
    const timer = window.setTimeout(() => setFlash(undefined), FOCUS_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flash]);
  // 새 발언: 맨 아래를 보고 있었으면 따라 내려간다.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && stick.current) list.scrollTop = list.scrollHeight;
  }, [d.transcript.length, rows.length]);

  const toggleGroup = (g: TranscriptGroup) => setGroups((current) => {
    const next = new Set(current);
    if (next.has(g)) next.delete(g); else next.add(g);
    return next;
  });
  const exportAll = () => {
    setExportFailed(false);
    tauriApi.openDiscussionTranscript(d.id, composeTranscriptMarkdown(d)).catch((error: unknown) => {
      console.warn("discussion: transcript export failed", error);
      setExportFailed(true);
    });
  };
  const people = [...new Set([...participantsModeratorFirst(d).map((p) => p.agentId), ...(d.human ? [HUMAN_PARTICIPANT_ID] : [])])];

  return <section className="discussion-transcript" aria-label={t("transcript.tabTranscript")}>
    <div className="discussion-transcript-tools">
      <div className="discussion-transcript-chips" role="group" aria-label={t("transcript.kindFilter")}>
        {TRANSCRIPT_GROUPS.map((g) => <button key={g} type="button" className={`pixel-btn transcript-chip group-${g}`}
          aria-pressed={groups.has(g)} onClick={() => toggleGroup(g)}>{t(`transcript.group.${g}`)}</button>)}
      </div>
      <span className="work-dialog-spacer" />
      <button type="button" className="pixel-btn" title={t("transcript.exportHint")} disabled={!d.transcript.length} onClick={exportAll}>{t("transcript.export")}</button>
    </div>
    <div className="discussion-transcript-chips" role="group" aria-label={t("transcript.speakerFilter")}>
      <button type="button" className="pixel-btn transcript-chip" aria-pressed={speaker === undefined} onClick={() => setSpeaker(undefined)}>{t("transcript.speakerAll")}</button>
      {people.map((id) => <button key={id} type="button" className="pixel-btn transcript-chip" aria-pressed={speaker === id}
        onClick={() => setSpeaker(speaker === id ? undefined : id)}>{memberLabel(d, id, label)}</button>)}
    </div>
    {exportFailed && <p className="work-send-hint" role="alert">{t("transcript.exportError")}</p>}
    <ol className="discussion-transcript-list" ref={listRef} onScroll={(e) => {
      const el = e.currentTarget;
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
    }}>
      {rows.length === 0 && <li className="transcript-empty">{t(d.transcript.length ? "transcript.emptyFiltered" : "transcript.empty")}</li>}
      {rows.flatMap((row) => [
        ...(row.roundStart ? [<li key={`r${row.index}`} className="transcript-round" aria-hidden="true">{t("transcript.round", { round: row.utterance.round })}</li>] : []),
        <TranscriptEntry key={row.index} discussion={d} index={row.index} utterance={row.utterance} flash={flash === row.index}
          images={images.get(row.index)} onZoom={setZoom} />,
      ])}
      <TranscriptLive discussion={d} />
    </ol>
    {zoom && <TranscriptZoom image={zoom} onClose={() => setZoom(undefined)} />}
  </section>;
}

function TranscriptEntry({ discussion: d, index, utterance: u, flash, images, onZoom }: {
  discussion: Discussion; index: number; utterance: DiscussionUtterance; flash: boolean;
  images?: DiscussionImageRef[]; onZoom: (image: ZoomImage) => void;
}) {
  const { t } = useTranslation("discussion");
  const html = useMemo(() => withoutInlineImages(renderMarkdown(u.text)), [u.text]);
  const long = useMemo(() => isLongUtterance(u.text), [u.text]);
  const [open, setOpen] = useState(false);
  const moderator = !!u.agentId && u.agentId === d.moderatorAgentId;
  const role = moderator ? undefined : speakerRole(d, u.agentId);
  const group = transcriptGroup(u.kind);
  const className = `transcript-entry kind-${u.kind} group-${group}${moderator ? " by-moderator" : ""}${flash ? " focused" : ""}`;
  const time = <time dateTime={new Date(u.at).toISOString()}>{clockTime(u.at)}</time>;
  const body = <>
    {/* marked+DOMPurify로 거른 HTML만 넣는다. */}
    <div className={`transcript-entry-body md-editor-preview${long && !open ? " clamped" : ""}`} onClick={openMarkdownLink}
      dangerouslySetInnerHTML={{ __html: html }} />
    {long && <button type="button" className="transcript-more" aria-expanded={open} onClick={() => setOpen(!open)}>
      {t(open ? "transcript.less" : "transcript.more")}</button>}
    {images && images.length > 0 && <div className="transcript-images">
      {images.map((image) => <TranscriptImage key={image.n} discussionId={d.id} index={index} image={image} onZoom={onZoom} />)}
    </div>}
  </>;
  // 앱 알림은 얼굴 없이 가운데 한 줄로.
  if (group === "notice") return <li data-index={index} className={className}>
    <div className="transcript-notice-card"><span className="transcript-notice-mark" aria-hidden="true">ℹ</span>
      <div className="transcript-notice-text">{body}</div>{time}</div>
  </li>;
  return <li data-index={index} className={className}>
    <div className="transcript-avatar" aria-hidden="true">
      {u.agentId && !isHumanParticipantId(u.agentId)
        ? <AgentFace agentId={u.agentId} className="transcript-avatar-img" />
        : <span className="transcript-avatar-human">👤</span>}
    </div>
    <div className="transcript-bubble">
      <div className="transcript-entry-head">
        <strong className="transcript-speaker">{speakerName(u, d)}</strong>
        {moderator && <small className="discussion-moderator-badge">{t("detail.moderator")}</small>}
        {role && <small className="transcript-role">{role}</small>}
        <span className="transcript-kind">{t(`transcript.kind.${u.kind}`)}</span>
        <span className="work-dialog-spacer" />
        {time}
      </div>
      {body}
    </div>
  </li>;
}

/**
 * 본문 안 그림 표기는 대체 글로 바꾼다. 작업 폴더 상대 경로는 웹뷰에서 깨진 그림이 되고, 그림은 본문 아래 미리보기로 보인다.
 * 바꾼 뒤 다시 거른다.
 */
export function withoutInlineImages(html: string): string {
  if (!html.includes("<img")) return html;
  const box = document.createElement("div");
  box.innerHTML = html;
  for (const img of box.querySelectorAll("img")) {
    const alt = img.getAttribute("alt")?.trim();
    const mark = document.createElement("span");
    mark.className = "transcript-inline-image";
    mark.textContent = `🖼 ${alt || img.getAttribute("src") || ""}`.trim();
    img.replaceWith(mark);
  }
  return DOMPurify.sanitize(box.innerHTML);
}

/** 발언에 적힌 미디어 하나의 미리보기. 처음 보일 때 받아 두고 다시 쓴다. */
function TranscriptImage({ discussionId, index, image, onZoom }: {
  discussionId: string; index: number; image: DiscussionImageRef; onZoom: (image: ZoomImage) => void;
}) {
  const { t } = useTranslation("discussion");
  const kind = mediaKindOf(image.mediaType);
  const streamUrl = kind !== "image" && isTauriRuntime()
    ? appMediaUrl(`/discussion/${encodeURIComponent(discussionId)}/${index}/${image.n}`)
    : undefined;
  const key = `${discussionId}:${index}:${image.n}`;
  const [src, setSrc] = useState<string | null | undefined>(() => streamUrl ?? imageCache.get(key));
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (streamUrl) { setSrc(streamUrl); return; }
    if (imageCache.has(key)) { setSrc(imageCache.get(key)); return; }
    let live = true;
    tauriApi.discussionImage(discussionId, index, image.n).then(
      (url) => { if (kind === "image") imageCache.set(key, url); if (live) setSrc(url); },
      (error: unknown) => { console.warn("discussion: transcript image failed", error); if (live) setSrc(null); },
    );
    return () => { live = false; };
  }, [discussionId, index, image.n, key, kind, streamUrl]);
  const caption = <span className="transcript-image-source" title={image.source}>{image.source}</span>;
  if (src === null) return <figure className="transcript-image gone"><span>{t("transcript.imageGone")}</span>{caption}</figure>;
  if (src === undefined) return <figure className="transcript-image"><span className="transcript-image-loading" />{caption}</figure>;
  if (kind === "video") {
    return <figure className="transcript-image transcript-media">
      <video ref={videoRef} className="transcript-video" src={src} controls preload="metadata" playsInline onError={() => setSrc(null)} />
      <div className="transcript-media-row">
        {caption}
        <button type="button" className="pixel-btn transcript-media-btn" onClick={() => {
          const startTime = videoRef.current?.currentTime;
          videoRef.current?.pause();
          onZoom({ kind: "video", src, source: image.source, startTime });
        }}>{t("transcript.imageZoom", { source: image.source })}</button>
      </div>
    </figure>;
  }
  if (kind === "audio") {
    return <figure className="transcript-image transcript-media">
      <audio className="transcript-audio" src={src} controls preload="metadata" onError={() => setSrc(null)} />
      {caption}
    </figure>;
  }
  if (kind === "pdf") {
    return <figure className="transcript-image transcript-media">
      <button type="button" className="transcript-pdf-btn" aria-label={t("transcript.imageZoom", { source: image.source })}
        onClick={() => onZoom({ kind: "pdf", src, source: image.source })}>
        <span aria-hidden="true">📄</span>
        <span className="transcript-pdf-name">{image.source.split(/[\\/]/).pop() ?? image.source}</span>
      </button>
      {caption}
    </figure>;
  }
  return <figure className="transcript-image">
    <button type="button" className="transcript-image-open" aria-label={t("transcript.imageZoom", { source: image.source })}
      onClick={() => onZoom({ kind: "image", src, source: image.source })}><img src={src} alt="" /></button>
    {caption}
  </figure>;
}

/** 크게 보기. 누르거나 Esc로 닫는다(Esc가 토의 창까지 닫지 않게 여기서 멈춘다). */
function TranscriptZoom({ image, onClose }: { image: ZoomImage; onClose: () => void }) {
  const { t } = useTranslation("discussion");
  const ref = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const close = () => {
    videoRef.current?.pause();
    onClose();
  };
  return createPortal(<div ref={ref} className="transcript-zoom" role="dialog" aria-modal="true" aria-label={t("transcript.imageZoom", { source: image.source })}
    tabIndex={-1} onClick={close} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
    {image.kind === "video" ? (
      <video ref={videoRef} className="transcript-zoom-video" src={image.src} controls autoPlay playsInline
        onClick={(e) => e.stopPropagation()}
        onLoadedMetadata={(e) => { if (image.startTime && Number.isFinite(image.startTime)) e.currentTarget.currentTime = image.startTime; }} />
    ) : image.kind === "pdf" ? (
      <iframe className="transcript-zoom-pdf" src={image.src} title={image.source} onClick={(e) => e.stopPropagation()} />
    ) : (
      <img src={image.src} alt="" />
    )}
    <div className="transcript-zoom-source" onClick={(e) => e.stopPropagation()}>{image.source}</div>
  </div>, document.body);
}

/** 진행 중 표시: 비공개 첫 라운드의 제출 수와 말하는 중인 참가자. */
function TranscriptLive({ discussion: d }: { discussion: Discussion }) {
  const { t } = useTranslation("discussion");
  const label = useParticipantLabel();
  const now = useNow(30_000);
  const pending = openingProgress(d);
  const speaking = [...speakingSince(d)];
  const human = humanTurnOf(d) ? memberLabel(d, HUMAN_PARTICIPANT_ID, label) : undefined;
  if (!pending && !speaking.length && !human) return null;
  return <li className="transcript-live" role="status">
    {pending && <span>{t("transcript.openingPending", pending)}</span>}
    {human && <span className="transcript-live-human">{t("transcript.yourTurn", { name: human })}</span>}
    {speaking.map(([agentId, since]) => {
      const name = label(agentId);
      const minutes = Math.floor(Math.max(0, now - since) / 60_000);
      return <span key={agentId}>{minutes < 1 ? t("transcript.speaking", { name }) : t("transcript.speakingFor", { name, minutes })}</span>;
    })}
  </li>;
}
