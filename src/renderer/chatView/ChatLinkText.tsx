// src/renderer/chatView/ChatLinkText.tsx
//
// 대화 보기 글 속 http(s) 주소를 링크로. 웹뷰가 페이지를 옮기지 않게 누르면 OS 기본 브라우저로 연다.
import { useMemo } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { splitLinks } from "./chatTags";

export function openExternalUrl(url: string): void {
  void openUrl(url).catch((err) => console.warn("chat view: link open failed", err));
}

export function ChatLinkText({ text }: { text: string }) {
  const pieces = useMemo(() => splitLinks(text), [text]);
  if (pieces.length === 1 && !pieces[0].url) return <>{text}</>;
  return (
    <>
      {pieces.map((piece, index) => piece.url
        ? (
          <a key={index} href={piece.url} onClick={(event) => { event.preventDefault(); openExternalUrl(piece.url!); }}>
            {piece.text}
          </a>
        )
        : piece.text)}
    </>
  );
}
