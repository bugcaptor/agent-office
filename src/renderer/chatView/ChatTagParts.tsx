// src/renderer/chatView/ChatTagParts.tsx
//
// 사람 쪽 말에 섞인 CLI 감싸기 태그(`<pasted_content>`·`<task-notification>`·슬래시 명령 …)를 카드로 그린다.
// 조각은 백엔드 `webdash::wrapped`가 나눠 온다. 하네스 알림뿐인 메시지는 `ChatView`가 말풍선 대신 알림 줄로 감싼다.
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import type { ChatPart } from "@shared/types";
import { ChatMarkdown, ChatPlainText, CopyButton, type ShowNotice } from "./ChatLogActions";
import { ChatLinkText } from "./ChatLinkText";
import {
  commandLine,
  firstLine,
  isCommandTag,
  MARKDOWN_TAGS,
  TAG_ICONS,
  tagBodyFields,
  tagField,
  tagHint,
  tagLines,
  tagOpenByDefault,
  taskStatusTone,
  type ChatTagPart,
} from "./chatTags";

export function ChatTagParts({ parts, onNotice }: { parts: ChatPart[]; onNotice: ShowNotice }) {
  return (
    <>
      {parts.map((part, index) => part.type === "text"
        ? <ChatPlainText key={index} text={part.text} onNotice={onNotice} />
        : <TagCard key={index} part={part} onNotice={onNotice} />)}
    </>
  );
}

function TagCard({ part, onNotice }: { part: ChatTagPart; onNotice: ShowNotice }) {
  const { t } = useTranslation("terminal");
  if (isCommandTag(part)) return <div className="chat-tag-cmd"><code>{commandLine(part)}</code></div>;
  const body = part.body ?? "";
  const lines = tagLines(part);
  const status = tagField(part, "status");
  const hint = part.tag === "pasted_content" ? `${t("chatView.lines", { count: lines })} · ${firstLine(body, 80)}` : tagHint(part);
  const fields = tagBodyFields(part);
  return (
    <details className="chat-tag" data-tag={part.tag} open={tagOpenByDefault(part)}>
      <summary>
        <span className="chat-tag-name">{TAG_ICONS[part.tag] ?? "🏷"} {t(`chatView.tag.${part.tag}`, { defaultValue: part.tag })}</span>
        {hint && <span className="chat-tag-hint">{hint}</span>}
        {status && (
          <span className={`chat-tag-status ${taskStatusTone(status)}`}>
            {t(`chatView.taskStatus.${status}`, { defaultValue: status })}
          </span>
        )}
      </summary>
      {fields.length > 0 && (
        <div className="chat-tag-fields">
          {fields.map(([key, value], index) => (
            <Fragment key={index}>
              <span className="k">{key}</span>
              <span className="v"><ChatLinkText text={value} /></span>
            </Fragment>
          ))}
        </div>
      )}
      {body && (MARKDOWN_TAGS.has(part.tag)
        ? <ChatMarkdown text={body} onNotice={onNotice} />
        : <div className="chat-tag-body"><ChatLinkText text={body} /></div>)}
      {(lines > 1 || body.length > 80) && <div className="chat-actions"><CopyButton text={body} onNotice={onNotice} /></div>}
    </details>
  );
}
