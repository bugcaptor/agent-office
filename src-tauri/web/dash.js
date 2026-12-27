"use strict";
(() => {
const L = (navigator.language || "ko").toLowerCase().startsWith("ko") ? "ko" : "en";
const S = {
  ko: {
    tabs: { chars: "캐릭터", tasks: "업무", repos: "저장소", files: "파일", talks: "토의", shell: "셸", usage: "사용량" },
    theme: { auto: "◐ 자동", light: "☀ 밝게", dark: "☾ 어둡게", hint: (now) => `화면 테마: ${now} · 눌러서 바꾸기(자동은 기기 설정을 따름)` },
    notify: { on: "🔔 알림", off: "🔕 알림", hintOn: "데스크톱 알림 켜짐 · 답을 기다리거나 턴이 끝나면 알림(이 화면을 보고 있을 땐 안 보냄) · 눌러서 끄기", hintOff: "데스크톱 알림 꺼짐 · 눌러서 켜기", hintNo: "이 브라우저에서는 알림을 쓸 수 없습니다(HTTPS 주소로 열어야 함)", turnedOn: "데스크톱 알림을 켰습니다", turnedOff: "데스크톱 알림을 껐습니다", denied: "브라우저가 알림을 막았습니다 · 사이트 설정에서 허용하세요", unsupported: "이 브라우저에서는 알림을 쓸 수 없습니다(HTTPS 주소로 열어야 함)", human: (name) => `${name} · 답을 기다림`, done: (name) => `${name} · 턴 끝남` },
    attn: { label: "답·입력을 기다리는 에이전트", human: "답을 기다림", idle: "입력 대기", fresh: "안 본 사이 끝남" },
    phase: { working: "작업 중", "needs-human": "답을 기다림", idle: "입력 대기", ended: "종료됨", starting: "시작 중", off: "꺼짐", running: "켜짐" },
    back: "← 목록", log: "대화 로그", noLog: "이 터미널에는 읽을 대화 로그가 없습니다(Claude·Codex·Antigravity 전사가 없는 세션).", noItems: "아직 대화가 없습니다.",
    restart: "터미널 재시작", resume: "이어하기", terminate: "종료", interrupt: "작업 중단(Esc)", ctrlc: "Ctrl-C", launch: "CLI 실행", launchCli: "띄울 CLI", headOpen: "제어 펼치기", headClose: "제어 접기", toTop: "눌러서 맨 위로", miniCost: (cost, turns) => `${cost} · ${turns}턴`, paneCost: (cost, turns) => `추정 사용량 ${cost} · ${turns}턴`,
    again: "한 번 더 눌러 확인", done: "보냈습니다", saved: "저장했습니다", deleted: "삭제했습니다", result: "결과", lines: "줄",
    tag: { pasted_content: "붙여 넣은 글", command: "명령", "bash-input": "셸 명령", "bash-stdout": "셸 출력", "bash-stderr": "셸 오류 출력",
      "local-command-stdout": "명령 출력", "local-command-stderr": "명령 오류 출력", "task-notification": "백그라운드 작업 알림",
      "agent-message": "다른 세션의 메시지", "system-reminder": "시스템 알림", "compact-summary": "이전 대화 요약" },
    taskStatus: { completed: "완료", failed: "실패", stopped: "멈춤", killed: "중단됨", running: "실행 중" },
    sentTasks: "보낸 업무", taskState: { in_progress: "진행 중", review: "끝남 · 확인 대기" }, markDone: "완료", markedDone: "완료로 옮겼습니다",
    workNow: "업무 진행 중", workStep: (n, total) => `단계 ${n}/${total}`, workDone: (d, total) => `${d}/${total} 완료`, workAuto: { running: "자동 진행", paused: "자동 진행 멈춤" }, workOpen: "눌러서 업무 탭에서 이 업무 보기",
    sendTask: "업무 보내기", titlePh: "할 일(제목)", bodyPh: "자세한 내용(선택)", cli: "CLI", send: "보내기", restartSend: "재시작하고 보내기",
    taskRepo: "저장소", taskRepoNone: "저장소 없음", taskRepoLoading: "저장소 목록을 불러오는 중…", taskWt: "시작 방식", taskWtFollow: (m) => `기본값 따름 (${m})`, taskWtOn: "업무용 워크트리 만들기", taskWtOff: "저장소에서 바로",
    taskWtHint: "기본값은 저장소 설정(앱 설정 → 저장소 목록), 없으면 앱 옵션을 따릅니다.",
    office: "일반 에이전트", officeSub: "캐릭터 없음", officeHelp: "캐릭터 없이 Agent Office 안내가 다 들어간 에이전트입니다. 업무·토의를 만들거나 앱을 다루는 일을 맡길 수 있습니다.",
    instruct: "지시하기", instructPh: "에이전트에게 시킬 일", folder: "작업 폴더", home: "홈",
    followUp: "이어서 보내기", newSession: "새 세션으로 보내기", newWarn: "새 세션으로 보내면 지금 세션은 끊기고 고른 작업 폴더에서 새로 엽니다.",
    officeWorking: "작업 중입니다. 지금 쓰면 대기열에 쌓았다가 턴이 끝나면 이어서 보냅니다.", officeWorkingSteer: "작업 중입니다. 지금 쓰면 CLI에 바로 넣어 다음 도구 호출 뒤에 반영됩니다.", officeHuman: "답을 기다립니다. 위 카드나 앱에서 답하세요. 지금 쓰면 대기열에 쌓습니다.", officeShellBusy: "터미널에서 다른 명령이 실행 중입니다.",
    opening: "여는 중…", openFailed: "지난 열기 실패",
    message: "직접 입력", messageHelp: "업무 보드에 남기지 않고 지금 세션의 CLI에 바로 넣습니다. Claude·Codex·Pi·Antigravity가 작업 중이면 바로 넣어 CLI가 다음 도구 호출 뒤에 반영하고, 답을 기다리거나 작업 중 입력을 받지 않는 CLI면 대기열에 쌓았다가 턴이 끝날 때마다 하나씩 보냅니다. 작업 중일 때 ‘중단하고 바로 보내기’를 누르면 대기열을 건너뛰고 진행 중인 턴을 끊은 뒤 바로 넣습니다(권한 요청·질문이 떠 있으면 먼저 답하세요). 터미널이 셸 프롬프트에 있으면 업무 보내기처럼 위에서 고른 CLI를 띄워 첫 프롬프트로 넣습니다.", messagePh: "에이전트에게 보낼 말",
    pasteHint: "그림을 붙여 넣으면 그 캐릭터에게 파일로 보내고 받은 곳의 경로를 글에 넣습니다.", pastePending: (n) => `[그림 보내는 중 #${n}]`, pasteDone: "그림 경로를 넣었습니다", pasteWait: "붙여 넣은 그림을 보내는 중입니다. 끝난 뒤에 보내세요", pasteFailed: (m) => `그림을 보내지 못했습니다: ${m}`,
    launchSend: (cli) => `${cli} 띄워 보내기`, launchedSend: "CLI를 띄워 보냈습니다", launchSending: "CLI를 띄우는 중…",
    sendNow: "중단하고 바로 보내기", sentNow: "진행을 끊고 바로 보냈습니다",
    queueBtn: "대기열에 넣기", queued: "대기열에 넣었습니다. 턴이 끝나면 보냅니다.", queueTitle: (n) => `보낼 대기열 ${n}건 · 턴이 끝날 때마다 하나씩 보냅니다`, queueCancel: "빼기", queueRemoved: "대기열에서 뺐습니다",
    taskHelp: "업무 보드에 남김",
    split: "스플릿뷰", splitHint: "진행 중인 캐릭터들의 대화 로그를 한 화면에 나란히 봅니다",
    fold: "▾ 접기", foldHint: "미리보기를 접습니다(세션이 바뀌면 다시 펼침)", pvNoLog: "읽을 대화 로그가 없습니다", pvImage: "🖼 이미지",
    paneDone: "완료", paneDoneHint: "이 칸을 스플릿뷰에서 내립니다. 다시 작업을 시작하면 돌아옵니다.",
    noActive: "진행 중인 캐릭터가 없습니다. 작업을 시작하거나 답을 기다리는 캐릭터가 여기 칸으로 나옵니다.",
    others: (n) => `다른 캐릭터 ${n}`, close: "닫기", sideHide: "◀ 접기",
    sessionModel: (name) => `모델 · ${name}`, sessionModelHint: "이 세션의 사용량에서 마지막으로 확인한 모델입니다.",
    contextUsage: (value) => `컨텍스트 ${value}`,
    cost: (tokens, cost, turns) => `이 세션 추정 사용량 · 토큰 ${tokens} · ${cost} · ${turns}턴`, costHint: "공개 API 요율로 환산한 추정치입니다. 구독제 실제 청구액과 다릅니다. CH(…)는 캐시 포함 전체 토큰.",
    live: { thinking: (t) => `생각 중… ${t}`, tool: (tool, t) => `${tool} 실행 중… ${t}`, stalled: (t) => `작업 중이지만 ${t}째 화면 출력이 없습니다 — 멈췄을 수 있습니다`, human: "답을 기다리는 중 — 멈춘 게 아닙니다", idle: "턴이 끝났습니다 · 입력을 기다림", off: "CLI가 돌고 있지 않습니다", sec: (s) => `${s}초`, minSec: (m, s) => `${m}분 ${s}초` },
    lastIo: (at, ago) => `마지막 입출력 · ${at} · ${ago}`, lastIoHint: "대화 전사 파일이 마지막으로 쓰인 시각입니다.",
    ago: { now: "방금", min: (n) => `${n}분 전`, hour: (n) => `${n}시간 전`, day: (n) => `${n}일 전` },
    stalled: "응답 없음", scriptFailed: "스크립트 실패", proposalChip: (n) => (n > 1 ? `제안 ${n}` : "설정 제안"),
    sync: (up, a, b) => `${up} 대비 ${[a && `${a}커밋 앞섬`, b && `${b}커밋 뒤처짐`].filter(Boolean).join(", ") || "같음"} · 마지막 fetch 기준`,
    load: { label: "머신별 CPU·메모리", cpu: "CPU", mem: "메모리", none: "값 없음", noneHint: "아직 재는 중이거나, 그 머신의 앱이 이 기능이 없는 옛 버전입니다" },
    machineOff: "끊김", machineCount: (n) => `캐릭터 ${n}`, machineFold: "눌러서 캐릭터를 접거나 펼칩니다", machineWaiting: (n) => `답 기다림 ${n}`,
    groupMachine: "머신별", groupRepo: "저장소별", groupHint: "캐릭터를 머신별로 묶거나 같은 저장소끼리 묶어 봅니다", repoNone: "저장소 없음", repoMachines: (n) => `머신 ${n}`, repoFold: "눌러서 이 저장소 캐릭터를 접거나 펼칩니다",
    remoteNote: (m) => `${m}의 캐릭터입니다. 메시지·권한 응답·세션 조작·업무 보내기는 그 머신에 넘깁니다(보낸 업무는 그 머신 보드에 들어갑니다).`,
    remoteOffNote: (m) => `${m}이(가) 끊겼습니다. 마지막으로 본 명단만 보이고, 다시 붙을 때까지 조작할 수 없습니다.`,
    askPermission: (tool) => `권한 요청 · ${tool}`, askQuestion: "질문에 답해 주세요", askPlan: "계획 승인 요청",
    askNote: "터미널에도 같은 대화상자가 떠 있습니다. 먼저 답한 쪽이 반영되고, 터미널에서 답하면 이 카드는 잠시 뒤 사라집니다.",
    allow: "허용", allowAlways: "허용하고 다시 묻지 않기", deny: "거부", dismiss: "웹에서 닫기", denyPh: "거부 사유(선택, 에이전트에게 전함)",
    askOther: "직접 입력", askSend: "답 보내기", askPick: "모든 질문에 답을 고르거나 입력하세요", askContent: "내용 보기",
    askGone: "이미 답했거나 사라진 요청입니다", askCount: (n) => `답을 기다리는 요청 ${n}건`, imageGone: "🖼 이미지를 더 볼 수 없습니다(오래되어 비웠음)", mediaGone: "📎 미디어를 더 볼 수 없습니다",
    copyMessage: "메시지 복사", copyText: "텍스트 복사", copyImage: "이미지 복사", copied: "클립보드에 복사했습니다",
    copyFailed: "복사하지 못했습니다. 텍스트를 선택해 복사해 주세요.",
    imageCopyHelp: "이미지를 길게 누르거나 마우스 오른쪽 버튼을 눌러 복사해 주세요.",
    viewImage: "이미지 확대", viewMedia: "크게 보기", previewMedia: "미리보기", openNewTab: "새 탭에서 열기", download: "다운로드", downloadImage: "이미지 다운로드", downloadMedia: "미디어 다운로드", downloadFailed: "파일을 다운로드할 수 없습니다",
    cliRunning: (n) => `${n} 실행 중`, cliBusy: "터미널에서 명령이 실행 중입니다", restartNeeded: "이 터미널은 재시작해야 업무를 보낼 수 있습니다",
    restartWarn: (what) => `${what}. 보내면 터미널을 재시작하므로 지금 세션은 끊깁니다.`,
    cancel: "취소",
    termPreview: "현재 터미널 화면", termEmpty: "(터미널 화면이 비어 있습니다)", termLoading: "터미널 화면을 불러오는 중…", termRefresh: "새로고침",
    restartConfirmTitle: "터미널 재시작", restartConfirmBody: (name) => `${name}의 터미널을 재시작할까요?`,
    restartConfirmWarn: "실행 중인 세션이 종료되고 스크롤백이 지워집니다.",
    resumeConfirmTitle: "이전 세션 이어하기", resumeConfirmBody: (name) => `${name}의 현재 세션을 종료하고 이전 Claude 세션을 이어할까요?`,
    officeRestartTitle: "새 세션으로 보내기",
    talkState: { pending: "준비 중", ready: "준비됨", running: "진행 중", waiting_user: "답을 기다림", wrapping_up: "정리 중", review: "검토", finished: "끝남", paused: "멈춤", "waiting-usage": "사용량 대기" },
    start: "시작", answer: "답하기", answerPh: "사회자에게 보낼 답", noTalks: "토의가 없습니다.", question: "사회자 질문",
    talkRound: (n) => `${n}라운드`, talkModerator: "사회자", talkHuman: "사람", talkApp: "앱", talkSpeaking: "말하는 중", talkEmpty: "아직 발언이 없습니다.",
    talkKind: { opening: "첫 라운드", statement: "발언", moderator: "사회", question: "사람에게 질문", answer: "사람의 답", notice: "알림" },
    talkClipped: "긴 발언이라 앞부분만 보입니다. 전문은 앱 속기록에서 볼 수 있습니다.",
    talkHumanBadge: "사람", talkYourTurn: "내 차례", talkTurnTitle: (n) => `${n} 차례`, talkTurnQuestion: "사회자의 질문",
    talkTurnOpening: "첫 라운드입니다. 다른 토론자의 의견을 보지 않고 의견을 내세요. 모두 낸 뒤 함께 공개됩니다.",
    talkSpeak: "발언하기", talkPass: "넘기기", talkSpeakPh: "다른 참가자에게 전할 의견",
    talkAttn: { "human-turn": "토의 · 내 차례", question: "토의 · 사회자 질문" },
    talkNotify: (topic) => `토의 · ${topic}`,
    win: { session: "5시간", weekly: "주간", session_model: "5시간", weekly_model: "주간", monthly: "월간", unknown: "기타" },
    winShort: { session: "5h", weekly: "주", monthly: "월" },
    usageNone: "사용량 정보가 없습니다.", resets: "초기화", resetPending: "초기화 대기 중", resetLeft: (d, h, m) => `${d ? `${d}일 ${h}시간` : h ? `${h}시간 ${m}분` : `${m}분`} 남음`, login: "등록되지 않은 기기입니다", loginHelp: "앱 설정 › 제어 › 웹 상태판에서 접속 주소를 복사해 이 기기에서 열면 등록을 요청합니다. 앱에서 허용하면 들어올 수 있습니다.",
    unauthorized: "이 기기는 다시 등록해야 합니다", offline: "앱에 연결할 수 없습니다",
    auth: {
      pairing: "앱에서 이 기기를 허용해 주세요", pairingHelp: "앱 화면에 뜬 등록 요청의 확인 코드가 아래와 같은지 보고 등급을 골라 허용하세요. 5분 안에 허용하지 않으면 요청이 사라집니다.", code: "확인 코드",
      "device-expired": "30일 동안 쓰지 않아 이 기기 등록이 만료되었습니다", "device-unknown": "이 기기의 등록이 해제되었습니다",
      denied: "앱에서 이 기기의 등록을 거절했습니다", "pair-expired": "등록 요청 시간이 지났습니다", retry: "다시 요청하기",
      "invite-invalid": "초대 주소가 바뀌었습니다. 앱에서 접속 주소를 다시 받아 오세요.", "pair-busy": "기다리는 등록 요청이 너무 많습니다. 앱에서 정리한 뒤 다시 요청하세요.",
      "tailnet-forbidden": "이 Tailscale 계정의 기기는 들어올 수 없습니다", "tailnet-forbiddenHelp": "앱을 돌리는 Tailscale 사용자의 기기만 들어옵니다. 앱 설정의 ‘tailnet은 내 Tailscale 계정의 기기만 받기’를 끄면 허용됩니다.",
      "tailnet-identity-unknown": "Tailscale로 이 기기를 확인하지 못했습니다", "tailnet-identity-unknownHelp": "앱이 있는 컴퓨터에서 Tailscale이 켜져 있는지 확인하세요.",
      "too-many-failures": "잘못된 시도가 많아 이 주소를 15분 동안 막았습니다", "bad-host": "이 주소로는 열 수 없습니다. 앱에서 받은 주소로 여세요.",
      level: { view: "보기 전용", control: "조작", full: "전체" }, levelHint: "이 기기 등급 · 앱 설정 › 제어 › 웹 상태판에서 바꿉니다",
    },
    err: { "discussion-not-your-turn": "지금은 내 차례가 아닙니다", "discussion-not-waiting": "답을 기다리는 질문이 없습니다", "repo-not-found": "등록부에 없는 저장소입니다(앱 설정 → 저장소)", "work-repo-missing": "이 머신 등록부에 없는 저장소입니다", "work-repo-folder-missing": "등록한 저장소 폴더가 이 머신에 없습니다. 폴더를 되돌리거나(외장 디스크면 연결) 설정 → 저장소에서 빼고 다시 추가하세요.", "repo-start-remote": "저장소로 시작은 이 머신 캐릭터만 할 수 있습니다", "repo-machine-unsupported": "다른 머신 저장소는 아직 볼 수 없습니다", "work-send-startup-command": "시작 명령 캐릭터에게는 맡길 수 없습니다",
      "office-agent-busy": "일반 에이전트를 여는 중입니다", "office-agent-running": "일반 에이전트가 이미 돌고 있습니다", "office-agent-working": "작업 중이라 지금은 이어 보낼 수 없습니다", "office-agent-needs-human": "답을 기다리는 중입니다(앱·CLI 리모트에서 답하세요)", "office-agent-shell-busy": "터미널에서 다른 명령이 실행 중입니다", "office-agent-invalid-cwd": "고를 수 없는 작업 폴더입니다", "too-large": "글이 너무 깁니다", "control-char": "보낼 수 없는 문자가 있습니다", "work-send-human-input": "앱 터미널에 쓰다 만 입력이 있습니다", "work-send-cli-returned": "CLI가 끝났습니다", "work-send-launch-timeout": "CLI가 제때 뜨지 않았습니다", "work-send-shell-unsupported": "지원하지 않는 셸입니다",
      "ask-gone": "이미 답했거나 사라진 요청입니다", "ask-terminal-touched": "질문이 뜬 뒤 터미널을 이미 조작해 여기서는 답할 수 없습니다. 터미널에서 답하세요", "ask-unanswered": "모든 질문에 답하세요", "ask-invalid": "답을 보낼 수 없는 질문입니다", "ask-no-rule": "다시 묻지 않기를 고를 수 없는 요청입니다", "bad-request": "잘못된 요청입니다", "web-dash-level": "이 기기 등급으로는 할 수 없습니다. 앱 설정에서 등급을 올리세요", "web-dash-feature-off": "앱 설정에서 웹 사용을 꺼 둔 기능입니다", "bad-origin": "요청이 거절되었습니다. 페이지를 새로 고치세요",
      "not-running": "터미널이 꺼져 있습니다", "not-at-shell-prompt": "셸 프롬프트가 아닙니다(CLI가 이미 실행 중이거나 입력 중)", "human-input-pending": "앱에 쓰다 만 입력이 있습니다", "renderer-unavailable": "앱 화면이 응답하지 않습니다", "busy": "다른 입력이 진행 중입니다", "shell-unsupported": "지원하지 않는 셸입니다", "empty": "내용이 비었습니다",
      "queue-full": "대기열이 가득 찼습니다(최대 20건)", "queue-gone": "이미 보냈거나 사라진 메시지입니다", "queue-dropped-session": "세션이 바뀌어 대기열을 비웠습니다", "queue-returned-to-input": "터미널에서 ↑·Esc로 Claude가 대기 메시지를 입력창으로 되돌렸습니다. 터미널에서 Enter로 보내세요", "send-now-ask-pending": "권한 요청·질문에 먼저 답하세요", "chat-view-no-cli": "이 터미널에서 Claude·Codex가 입력을 기다리는지 알 수 없습니다", "work-send-session-changed": "세션이 바뀌었습니다",
      "restart-required": "터미널에서 CLI가 실행 중입니다. 재시작 경고를 확인하고 다시 보내세요", "work-send-busy": "이 캐릭터에 보내는 중인 업무가 있습니다", "work-send-clocked-out": "퇴근한 캐릭터입니다", "work-send-auto-run": "자동 진행 중인 캐릭터입니다", "work-send-profile-unsupported": "시작 명령이 있는 캐릭터에는 보낼 수 없습니다", "work-send-agent-missing": "담당 캐릭터를 먼저 고르세요", "work-send-blocked": "선행 작업이 모두 완료된 뒤에 보낼 수 있습니다", "work-send-plan-root": "플랜 루트는 메모 전용입니다. 아래 자동 진행으로 실행하세요", "work-send-schedule-template": "반복 예약 템플릿은 회차마다 복사해 실행합니다", "work-send-queue-root": "작업 큐 루트는 직접 보내지 않습니다. 앱에서 큐를 켜면 요청을 차례로 처리합니다", "work-send-queue-request": "작업 큐 요청은 큐가 순서대로 보냅니다", "work-not-loaded": "앱이 아직 업무를 불러오지 않았습니다", "task-not-found": "업무를 찾을 수 없습니다", "unknown-agent": "알 수 없는 캐릭터입니다", "unknown-cli": "지원하지 않는 CLI입니다",
      "auto-run-root-done": "완료된 업무는 자동 진행할 수 없습니다", "auto-run-no-assignee": "루트 업무의 담당 캐릭터를 먼저 지정하세요", "auto-run-no-plan": "진행할 남은 태스크가 없습니다", "auto-run-root-busy": "루트만 남았습니다. 다시 진행하려면 상태를 할 일로 바꾸세요", "auto-run-schedule-template": "반복 예약 템플릿은 직접 자동 진행할 수 없습니다", "auto-run-runner-busy": "담당 캐릭터가 다른 자동 진행을 실행 중입니다", "auto-run-observer-off": "설정에서 에이전트 관찰을 켜야 자동 진행할 수 있습니다", "auto-run-already-running": "이미 자동 진행 중입니다", "auto-run-no-run": "진행 중인 자동 실행 기록이 없습니다", "auto-run-not-paused": "일시정지 상태가 아닙니다", "auto-run-judge-output": "판단자 응답을 읽지 못했습니다", "schedule-invalid": "예약 규칙이 올바르지 않습니다",
      "link-not-remote": "다른 머신의 캐릭터가 아닙니다", "no-resume-session": "이어할 세션이 없습니다", "link-device-offline": "그 머신이 끊겼습니다", "link-request-timeout": "그 머신이 제때 답하지 않았습니다",
      "link-board-offline": "그 머신이 끊겨 보드를 읽기만 할 수 있습니다", "link-board-unsupported": "그 머신의 Agent Office가 옛 버전입니다. 업데이트하세요", "link-unknown-device": "연동된 머신이 아닙니다" },
  },
  en: {
    tabs: { chars: "Characters", tasks: "Tasks", repos: "Repositories", files: "Files", talks: "Discussions", shell: "Shell", usage: "Usage" },
    theme: { auto: "◐ Auto", light: "☀ Light", dark: "☾ Dark", hint: (now) => `Theme: ${now} · tap to change (Auto follows the device)` },
    notify: { on: "🔔 Alerts", off: "🔕 Alerts", hintOn: "Desktop alerts on · when an agent waits for an answer or finishes a turn (not while you are looking at this page) · tap to turn off", hintOff: "Desktop alerts off · tap to turn on", hintNo: "Alerts aren't available in this browser (open the HTTPS address)", turnedOn: "Desktop alerts on", turnedOff: "Desktop alerts off", denied: "The browser blocked alerts · allow them in site settings", unsupported: "Alerts aren't available in this browser (open the HTTPS address)", human: (name) => `${name} · waiting for an answer`, done: (name) => `${name} · turn finished` },
    attn: { label: "Agents waiting for you", human: "waiting for an answer", idle: "waiting for input", fresh: "finished while you were away" },
    phase: { working: "Working", "needs-human": "Waiting for answer", idle: "Waiting for input", ended: "Ended", starting: "Starting", off: "Off", running: "On" },
    back: "← List", log: "Conversation", noLog: "No conversation log for this terminal (no Claude/Codex/Antigravity transcript).", noItems: "No messages yet.",
    restart: "Restart terminal", resume: "Resume", terminate: "Terminate", interrupt: "Interrupt (Esc)", ctrlc: "Ctrl-C", launch: "Run CLI", launchCli: "CLI to run", headOpen: "Show controls", headClose: "Hide controls", toTop: "Tap to go to the top", miniCost: (cost, turns) => `${cost} · ${turns} ${turns === 1 ? "turn" : "turns"}`, paneCost: (cost, turns) => `Est. usage ${cost} · ${turns} ${turns === 1 ? "turn" : "turns"}`,
    again: "Tap again to confirm", done: "Sent", saved: "Saved", deleted: "Deleted", result: "Result", lines: "lines",
    tag: { pasted_content: "Pasted text", command: "Command", "bash-input": "Shell command", "bash-stdout": "Shell output", "bash-stderr": "Shell error output",
      "local-command-stdout": "Command output", "local-command-stderr": "Command error output", "task-notification": "Background task",
      "agent-message": "Message from another session", "system-reminder": "System note", "compact-summary": "Earlier conversation summary" },
    taskStatus: { completed: "done", failed: "failed", stopped: "stopped", killed: "killed", running: "running" },
    sentTasks: "Sent tasks", taskState: { in_progress: "In progress", review: "Finished · to review" }, markDone: "Done", markedDone: "Marked done",
    workNow: "Working on task", workStep: (n, total) => `Step ${n}/${total}`, workDone: (d, total) => `${d}/${total} done`, workAuto: { running: "Auto-run", paused: "Auto-run paused" }, workOpen: "Click to open this task in the Tasks tab",
    sendTask: "Send a task", titlePh: "Task (title)", bodyPh: "Details (optional)", cli: "CLI", send: "Send", restartSend: "Restart and send",
    taskRepo: "Repository", taskRepoNone: "No repository", taskRepoLoading: "Loading repositories…", taskWt: "Start in", taskWtFollow: (m) => `Default (${m})`, taskWtOn: "A task worktree", taskWtOff: "The repository directly",
    taskWtHint: "The default comes from the repository's setting (app Settings → repository list), or else the app option.",
    office: "General agent", officeSub: "No character", officeHelp: "An agent without a character that still gets all Agent Office instructions. Ask it to create tasks or discussions, or to operate the app.",
    instruct: "Instruct", instructPh: "What should the agent do?", folder: "Folder", home: "Home",
    followUp: "Send follow-up", newSession: "Send in a new session", newWarn: "Sending in a new session ends the current one and opens a new one in the chosen folder.",
    officeWorking: "Working. What you send now is queued and follows once the turn ends.", officeWorkingSteer: "Working. What you send now goes straight to the CLI and is picked up after the next tool call.", officeHuman: "Waiting for an answer. Reply above or in the app; what you send now is queued.", officeShellBusy: "Another command is running in the terminal.",
    opening: "Opening…", openFailed: "Last open failed",
    message: "Message", messageHelp: "Goes straight to the CLI in the current session, without a task on the board. While Claude, Codex, Pi or Antigravity works it goes in right away so the CLI picks it up after the next tool call; while waiting for an answer, or with other CLIs, messages are queued and sent one per finished turn. While it works, ‘Interrupt & send now’ skips the queue, stops the running turn and sends this right away (answer any permission request or question first). At a shell prompt it starts the CLI picked above and sends this as the first prompt, like sending a task.", messagePh: "Message to the agent",
    pasteHint: "Paste an image to send it to the character as a file; its saved path goes into the text.", pastePending: (n) => `[sending image #${n}]`, pasteDone: "Image path inserted", pasteWait: "A pasted image is still being sent. Send after it finishes", pasteFailed: (m) => `Couldn't send the image: ${m}`,
    launchSend: (cli) => `Start ${cli} and send`, launchedSend: "Started the CLI and sent it", launchSending: "Starting the CLI…",
    sendNow: "Interrupt & send now", sentNow: "Interrupted the turn and sent it",
    queueBtn: "Queue", queued: "Queued. It will be sent when the turn ends.", queueTitle: (n) => `${n} queued · one is sent each time a turn ends`, queueCancel: "Remove", queueRemoved: "Removed from the queue",
    taskHelp: "kept on the task board",
    split: "Split view", splitHint: "Watch the conversation logs of all active characters side by side",
    fold: "▾ Collapse", foldHint: "Collapse the preview (it opens again when the session changes)", pvNoLog: "No conversation log", pvImage: "🖼 Image",
    paneDone: "Done", paneDoneHint: "Take this pane off the split view. It comes back when the character starts working again.",
    noActive: "No character is active. Characters that start working or wait for an answer show up here.",
    others: (n) => `Other characters ${n}`, close: "Close", sideHide: "◀ Hide",
    sessionModel: (name) => `Model · ${name}`, sessionModelHint: "The last model reported in this session's usage data.",
    contextUsage: (value) => `Context ${value}`,
    cost: (tokens, cost, turns) => `Estimated session usage · ${tokens} tokens · ${cost} · ${turns} ${turns === 1 ? "turn" : "turns"}`, costHint: "Estimated at public API rates; not your subscription bill. CH(…) is the total including cache.",
    live: { thinking: (t) => `Thinking… ${t}`, tool: (tool, t) => `Running ${tool}… ${t}`, stalled: (t) => `Working, but no terminal output for ${t} — it may be stuck`, human: "Waiting for an answer — not stuck", idle: "Turn finished · waiting for input", off: "No CLI is running", sec: (s) => `${s}s`, minSec: (m, s) => `${m}m ${s}s` },
    lastIo: (at, ago) => `Last I/O · ${at} · ${ago}`, lastIoHint: "When the conversation transcript was last written.",
    ago: { now: "just now", min: (n) => `${n}m ago`, hour: (n) => `${n}h ago`, day: (n) => `${n}d ago` },
    stalled: "No response", scriptFailed: "Script failed", proposalChip: (n) => (n > 1 ? `${n} proposals` : "Proposal"),
    sync: (up, a, b) => `vs ${up}: ${[a && `${a} ${a === 1 ? "commit" : "commits"} ahead`, b && `${b} ${b === 1 ? "commit" : "commits"} behind`].filter(Boolean).join(", ") || "up to date"} · as of last fetch`,
    load: { label: "CPU and memory by machine", cpu: "CPU", mem: "Memory", none: "No data", noneHint: "Still measuring, or the app on that machine is an older version without this feature" },
    machineOff: "Offline", machineCount: (n) => `${n} ${n === 1 ? "character" : "characters"}`, machineFold: "Click to collapse or expand these characters", machineWaiting: (n) => `${n} waiting`,
    groupMachine: "By machine", groupRepo: "By repository", groupHint: "Group characters by machine, or by the repository they work in", repoNone: "No repository", repoMachines: (n) => `${n} ${n === 1 ? "machine" : "machines"}`, repoFold: "Click to collapse or expand this repository's characters",
    remoteNote: (m) => `A character on ${m}. Messages, permission answers, session controls and tasks go to that machine (tasks you send land on that machine's board).`,
    remoteOffNote: (m) => `${m} is offline. Showing the last roster seen; controls come back when it reconnects.`,
    askPermission: (tool) => `Permission request · ${tool}`, askQuestion: "Please answer", askPlan: "Plan approval",
    askNote: "The same dialog is open in the terminal. Whichever answers first wins; if you answer in the terminal, this card goes away shortly.",
    allow: "Allow", allowAlways: "Allow and don't ask again", deny: "Deny", dismiss: "Close here", denyPh: "Reason (optional, sent to the agent)",
    askOther: "Type an answer", askSend: "Send answer", askPick: "Pick or type an answer for every question", askContent: "Show content",
    askGone: "Already answered or gone", askCount: (n) => `${n} request(s) waiting`, imageGone: "🖼 Image no longer available (cleared)", mediaGone: "📎 Media no longer available",
    copyMessage: "Copy message", copyText: "Copy text", copyImage: "Copy image", copied: "Copied to clipboard",
    copyFailed: "Could not copy. Select the text and copy it manually.",
    imageCopyHelp: "Touch and hold the image or right-click it to copy.",
    viewImage: "Enlarge image", viewMedia: "View larger", previewMedia: "Preview", openNewTab: "Open in new tab", download: "Download", downloadImage: "Download image", downloadMedia: "Download media", downloadFailed: "Could not download this file",
    cliRunning: (n) => `${n} running`, cliBusy: "A command is running in the terminal", restartNeeded: "This terminal must restart to receive the task",
    restartWarn: (what) => `${what}. Sending restarts the terminal, so the current session ends.`,
    cancel: "Cancel",
    termPreview: "Current terminal screen", termEmpty: "(Terminal screen is empty)", termLoading: "Loading terminal screen…", termRefresh: "Refresh",
    restartConfirmTitle: "Restart terminal", restartConfirmBody: (name) => `Restart ${name}'s terminal?`,
    restartConfirmWarn: "The running session will end and its scrollback will be cleared.",
    resumeConfirmTitle: "Resume previous session", resumeConfirmBody: (name) => `End ${name}'s current session and resume the previous Claude session?`,
    officeRestartTitle: "Send in a new session",
    talkState: { pending: "Pending", ready: "Ready", running: "Running", waiting_user: "Waiting for you", wrapping_up: "Wrapping up", review: "Review", finished: "Finished", paused: "Paused", "waiting-usage": "Waiting for usage" },
    start: "Start", answer: "Answer", answerPh: "Your answer to the moderator", noTalks: "No discussions.", question: "Moderator question",
    talkRound: (n) => `Round ${n}`, talkModerator: "Moderator", talkHuman: "You", talkApp: "App", talkSpeaking: "Speaking", talkEmpty: "No statements yet.",
    talkKind: { opening: "First round", statement: "Statement", moderator: "Moderator", question: "Question to you", answer: "Your answer", notice: "Notice" },
    talkClipped: "Long statement: only the beginning is shown. The full text is in the app's transcript.",
    talkHumanBadge: "Person", talkYourTurn: "Your turn", talkTurnTitle: (n) => `${n}'s turn`, talkTurnQuestion: "Moderator's question",
    talkTurnOpening: "First round: give your opinion without seeing the others. All opinions are revealed together once everyone has spoken.",
    talkSpeak: "Speak", talkPass: "Pass", talkSpeakPh: "Your opinion for the others",
    talkAttn: { "human-turn": "Discussion · your turn", question: "Discussion · moderator question" },
    talkNotify: (topic) => `Discussion · ${topic}`,
    win: { session: "5 hours", weekly: "Weekly", session_model: "5 hours", weekly_model: "Weekly", monthly: "Monthly", unknown: "Other" },
    winShort: { session: "5h", weekly: "wk", monthly: "mo" },
    usageNone: "No usage data.", resets: "resets", resetPending: "awaiting reset", resetLeft: (d, h, m) => `${d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`} left`, login: "This device is not registered", loginHelp: "Copy the address from the app (Settings › Control › Web dashboard) and open it on this device to request registration. Once you allow it in the app, you're in.",
    unauthorized: "This device must be registered again", offline: "Cannot reach the app",
    auth: {
      pairing: "Allow this device in the app", pairingHelp: "Check that the code on the registration request in the app matches the one below, pick a level and allow it. The request disappears after 5 minutes.", code: "Confirmation code",
      "device-expired": "This device's registration expired after 30 days without use", "device-unknown": "This device's registration was revoked",
      denied: "The app denied this device", "pair-expired": "The registration request timed out", retry: "Request again",
      "invite-invalid": "The invite address changed. Copy a fresh address from the app.", "pair-busy": "Too many registration requests are waiting. Clear them in the app and try again.",
      "tailnet-forbidden": "Devices of this Tailscale account can't connect", "tailnet-forbiddenHelp": "Only devices of the Tailscale user running the app are allowed. Turn off the tailnet account restriction in the app settings to allow others.",
      "tailnet-identity-unknown": "Couldn't verify this device with Tailscale", "tailnet-identity-unknownHelp": "Check that Tailscale is running on the computer with the app.",
      "too-many-failures": "Too many failed attempts; this address is blocked for 15 minutes", "bad-host": "This address can't be used. Open the address from the app.",
      level: { view: "View only", control: "Control", full: "Full" }, levelHint: "This device's level · change it in Settings › Control › Web dashboard",
    },
    err: { "discussion-not-your-turn": "It isn't your turn now", "discussion-not-waiting": "No question is waiting for an answer", "repo-not-found": "Not in the repository registry (app Settings → Repositories)", "work-repo-missing": "That repository isn't registered on this machine", "work-repo-folder-missing": "This repository’s folder is not on this machine. Restore it (or reconnect its drive), or remove the repository in Settings → Repositories and add it again.", "repo-start-remote": "Only this machine's characters can start in a repository", "repo-machine-unsupported": "Other machines' repositories can't be shown yet", "work-send-startup-command": "Characters with a startup command can't take work",
      "office-agent-busy": "The general agent is opening", "office-agent-running": "The general agent is already running", "office-agent-working": "It is working; follow up after the turn ends", "office-agent-needs-human": "Waiting for an answer (reply in the app or CLI remote)", "office-agent-shell-busy": "Another command is running in the terminal", "office-agent-invalid-cwd": "That folder can't be chosen", "too-large": "Text too long", "control-char": "Text contains characters that can't be sent", "work-send-human-input": "Unsent input is pending in the app terminal", "work-send-cli-returned": "The CLI exited", "work-send-launch-timeout": "The CLI didn't start in time", "work-send-shell-unsupported": "Unsupported shell",
      "ask-gone": "Already answered or gone", "ask-terminal-touched": "The terminal was used after this question appeared, so it can't be answered here. Answer it in the terminal", "ask-unanswered": "Answer every question", "ask-invalid": "This question can't take that answer", "ask-no-rule": "This request has no 'don't ask again' rule", "bad-request": "Bad request", "web-dash-level": "This device's level doesn't allow that. Raise it in the app settings", "web-dash-feature-off": "This feature is turned off for the web in the app settings", "bad-origin": "Request refused. Reload the page",
      "not-running": "Terminal is not running", "not-at-shell-prompt": "Not at a shell prompt (CLI running or input pending)", "human-input-pending": "Unsent input is pending in the app", "renderer-unavailable": "App window is not responding", "busy": "Another input is in progress", "shell-unsupported": "Unsupported shell", "empty": "Empty",
      "queue-full": "The queue is full (20 max)", "queue-gone": "Already sent or gone", "queue-dropped-session": "The session changed, so the queue was cleared", "queue-returned-to-input": "↑ or Esc in the terminal put the queued message back into Claude's input. Press Enter there to send it", "send-now-ask-pending": "Answer the permission request or question first", "chat-view-no-cli": "Can't tell whether Claude/Codex is waiting for input in this terminal", "work-send-session-changed": "The session changed",
      "restart-required": "A CLI is running in the terminal. Confirm the restart warning and send again", "work-send-busy": "A task is already being sent to this character", "work-send-clocked-out": "This character has clocked out", "work-send-auto-run": "This character is running an auto-run", "work-send-profile-unsupported": "Characters with a startup command can't receive tasks", "work-send-agent-missing": "Assign a character first", "work-send-blocked": "Complete prerequisites before sending", "work-send-plan-root": "Plan roots are notes only. Use Auto-run below", "work-send-schedule-template": "Recurring templates clone a new card on each run", "work-send-queue-root": "A work queue root is not sent directly. Turn the queue on in the app to handle its requests", "work-send-queue-request": "Work queue requests are sent by the queue in order", "work-not-loaded": "The app hasn't loaded tasks yet", "task-not-found": "Task not found", "unknown-agent": "Unknown character", "unknown-cli": "Unsupported CLI",
      "auto-run-root-done": "Completed tasks can't start auto-run", "auto-run-no-assignee": "Assign a character to the root task first", "auto-run-no-plan": "No remaining tasks to run", "auto-run-root-busy": "Only the root remains. Move it back to To do to run again", "auto-run-schedule-template": "Recurring templates can't be auto-run directly", "auto-run-runner-busy": "This character is already running another plan", "auto-run-observer-off": "Enable agent observer in settings to use auto-run", "auto-run-already-running": "Auto-run is already active", "auto-run-no-run": "No auto-run record found", "auto-run-not-paused": "Auto-run is not paused", "auto-run-judge-output": "Couldn't read judge output", "schedule-invalid": "Invalid schedule rule",
      "link-not-remote": "Not a character on another machine", "no-resume-session": "No session to resume", "link-device-offline": "That machine is offline", "link-request-timeout": "That machine did not answer in time",
      "link-board-offline": "That machine is offline, so its board is read-only", "link-board-unsupported": "That machine runs an older Agent Office. Update it", "link-unknown-device": "Not a linked machine" },
  },
}[L];
document.documentElement.lang = L;

// ── 저장 ──
function store(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (_) {} }
function load(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
/** 이 탭 동안만 남는 값(새로고침해도 유지, 탭을 닫으면 사라짐). JSON으로 넣고 뺀다. */
function sstore(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }
function sload(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch (_) { return null; } }

// ── 화면 테마 ──
const THEME_KEY = "agent-office-web-dash-theme";
const THEMES = ["auto", "light", "dark"];
function themeOf() { const t = document.documentElement.dataset.theme; return t === "light" || t === "dark" ? t : "auto"; }
function paintThemeButton() {
  const b = document.getElementById("theme");
  const now = themeOf();
  b.textContent = S.theme[now];
  b.title = S.theme.hint(S.theme[now].replace(/^\S+\s/, ""));
  b.setAttribute("aria-label", b.title);
}
document.getElementById("theme").onclick = () => {
  const next = THEMES[(THEMES.indexOf(themeOf()) + 1) % THEMES.length];
  if (next === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  store(THEME_KEY, next === "auto" ? null : next);
  paintThemeButton();
};
paintThemeButton();
// ── 기기 등록 ──
// 접속 주소의 `#t=`는 등록 **초대**다. 초대를 든 브라우저가 등록을 요청하면 앱에 확인 코드와 함께 뜨고,
// 앱에서 허용하면 서버가 HttpOnly 기기 쿠키를 심는다(이 스크립트는 기기 토큰을 보지도 들지도 않는다).
// 초대는 등록이 끝날 때까지만 이 탭에 둔다. 예전 판이 localStorage에 둔 토큰은 초대로 한 번 쓰고 지운다.
const INVITE_KEY = "agent-office-web-dash-invite";
const LEGACY_TOKEN_KEY = "agent-office-web-dash-token";
let invite = null;
{
  const m = location.hash.match(/(?:^#|&)t=([0-9a-f]+)/);
  if (m) { invite = m[1]; history.replaceState(null, "", location.pathname); }
  else invite = load(LEGACY_TOKEN_KEY) || sload(INVITE_KEY);
  store(LEGACY_TOKEN_KEY, null);
  sstore(INVITE_KEY, invite);
}
/** 로그인 화면이 보일 까닭(`unpaired`·`pairing`·`denied`… 서버 오류 코드)과 확인 코드. */
let authState = null;
let pairing = false;
/** 이 기기가 할 수 있는 것(`/api/state`의 `access`): 등급·기능. 실제 거절은 서버가 한다. */
let access = null;
const AUTH_STOP = new Set(["unpaired", "device-unknown", "device-expired", "tailnet-forbidden", "tailnet-identity-unknown", "too-many-failures", "bad-host"]);
function deviceName() {
  const ua = navigator.userAgent || "";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Macintosh|Mac OS X/.test(ua) ? (navigator.maxTouchPoints > 1 ? "iPad" : "Mac") : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const br = /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /Firefox\/|FxiOS/.test(ua) ? "Firefox"
    : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return [os, br].filter(Boolean).join(" · ");
}
function dropInvite() { invite = null; sstore(INVITE_KEY, null); }
/** 인증이 막혀 로그인 화면으로 간다. 초대가 있으면 바로 등록을 요청한다. */
function authStopped(code) {
  unauthorized = true;
  setDot("off");
  if ((code === "unpaired" || code === "device-expired" || code === "device-unknown") && invite) { startPairing(); return; }
  authState = { reason: code };
  render();
}
async function startPairing() {
  if (pairing || !invite) return;
  pairing = true;
  authState = { reason: "pairing", code: "" };
  render();
  let j = null;
  try {
    const res = await fetch("/auth/pair", {
      method: "POST", cache: "no-store",
      headers: { "X-Agent-Office": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ invite, name: deviceName() }),
    });
    j = await res.json().catch(() => null);
  } catch (_) {}
  if (!j || !j.ok) {
    pairing = false;
    const code = (j && j.error) || "offline";
    if (code === "invite-invalid") dropInvite();
    authState = { reason: code };
    render();
    return;
  }
  authState = { reason: "pairing", code: j.data.code };
  render();
  pollPairing();
}
async function pollPairing() {
  let j = null;
  try { j = await (await fetch("/auth/pair", { cache: "no-store" })).json(); } catch (_) {}
  const state = j && j.ok ? j.data.state : null;
  if (state === "waiting" || !state) {
    if (state && j.data.code && authState && authState.code !== j.data.code) { authState.code = j.data.code; render(); }
    setTimeout(pollPairing, 2000);
    return;
  }
  pairing = false;
  if (state === "approved") {
    dropInvite();
    unauthorized = false; authState = null;
    render(); refreshNow();
    return;
  }
  if (state === "denied") dropInvite();
  authState = { reason: state === "denied" ? "denied" : "pair-expired" };
  render();
}

// ── 도우미 ──
function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "text") n.textContent = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return n;
}
function errText(e) { return S.err[e] || e; }
let toastTimer;
function toast(text) {
  const t = document.getElementById("toast");
  t.textContent = text; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return toast(S.copied);
    }
  } catch (_) { /* HTTP 또는 권한 제한에서는 선택 영역을 복사한다. */ }
  const focused = document.activeElement;
  const field = el("textarea", { readonly: true, style: "position:fixed;top:0;left:0;opacity:0;pointer-events:none" });
  field.value = text;
  document.body.append(field);
  let copied = false;
  try {
    field.focus();
    field.select();
    copied = document.execCommand("copy");
  } catch (_) {
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
  }
  toast(copied ? S.copied : S.copyFailed);
}
function copyButton(text, label = S.copyText) {
  return el("button", { class: "b", type: "button", text: label, onclick: () => copyText(text) });
}
function textBlock(text) {
  return el("div", { class: "text-block" }, el("pre", null, linkify(text)),
    text && el("div", { class: "content-actions" }, copyButton(text)));
}
// 글 속 http(s) 주소를 새 탭으로 여는 링크로. 끝에 붙은 문장부호와 짝 없는 닫는 괄호는 주소에서 뺀다
// (주소 문자는 ASCII만 — "https://x.com에서"의 조사가 붙지 않게).
const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/g;
function trimUrl(url) {
  for (;;) {
    const c = url.slice(-1);
    const pair = { ")": "(", "]": "[" }[c];
    if (".,;:!?*_~".includes(c) || (pair && url.split(pair).length < url.split(c).length)) url = url.slice(0, -1);
    else return url;
  }
}
function linkify(text) {
  text = text || "";
  const out = [];
  let at = 0;
  for (const m of text.matchAll(URL_RE)) {
    if (m.index < at) continue;
    const url = trimUrl(m[0]);
    if (!/^https?:\/\/[^/?#]/.test(url)) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(el("a", { href: url, target: "_blank", rel: "noopener noreferrer", text: url }));
    at = m.index + url.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
// 이미 그려진 HTML 안의 글자 마디에서 주소를 링크로(링크 안은 건드리지 않음).
function linkifyTree(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (/https?:\/\//.test(n.data) && !n.parentElement.closest("a")) hits.push(n);
  for (const n of hits) n.replaceWith(...linkify(n.data));
}
function downloadButton(label, url, name, failed = S.downloadFailed) {
  return el("button", { class: "b", type: "button", text: label, onclick: async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.status === 401) { toast(S.unauthorized); return; }
      if (res.status === 403) { const j = await res.json().catch(() => ({})); toast(errText(j.error || "bad-request")); return; }
      if (!res.ok) { toast(res.status === 404 ? failed : S.downloadFailed); return; }
      const blobUrl = URL.createObjectURL(await res.blob());
      const link = el("a", { href: blobUrl, download: name, hidden: true });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
    } catch (_) {
      toast(S.downloadFailed);
    } finally {
      button.disabled = false;
    }
  } });
}
function setDot(cls) { document.getElementById("dot").className = "dot " + cls; }
async function api(path, opts = {}) {
  const res = await fetch("/api" + path, {
    method: opts.method || "GET",
    headers: { "X-Agent-Office": "1", ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
  }).catch(() => null);
  if (!res) { setDot("off"); throw new Error(S.offline); }
  const j = await res.json().catch(() => null);
  const code = j && !j.ok ? j.error : null;
  if (res.status === 401 || (code && AUTH_STOP.has(code))) { authStopped(code || "unpaired"); throw new Error(S.unauthorized); }
  if (!j) throw new Error(S.offline);
  setDot("on");
  if (!j.ok) { const err = new Error(errText(j.error)); err.code = j.error; throw err; }
  return j.data;
}
async function act(path, body, okMsg) {
  try { await api(path, { method: "POST", body: body || {} }); toast(okMsg || S.done); setTimeout(refreshNow, 400); return true; }
  catch (e) { toast(e.message); return false; }
}
/** 위험한 버튼: 처음 누르면 확인 상태가 되고 3초 안에 다시 눌러야 실행한다. */
function confirmBtn(label, run, cls = "b danger") {
  const b = el("button", { class: cls, type: "button", text: label });
  let armed = null;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (armed) { clearTimeout(armed); armed = null; b.className = cls; b.textContent = label; run(); return; }
    b.className = "b confirm"; b.textContent = S.again;
    armed = setTimeout(() => { armed = null; b.className = cls; b.textContent = label; }, 3000);
  });
  return b;
}
/** 재시작 경고에서 보여 주는 현재 터미널 화면의 작은 미리보기. */
function termPreview(agentId, opts = {}) {
  if (!agentId || (access && access.level === "view")) return null;
  const meta = el("span", { class: "term-prev-meta" });
  const body = el("div", { class: "term-prev-slot" }, el("div", { class: "term-prev-status", text: S.termLoading }));
  let seq = 0;
  let loaded = false;
  const load = async () => {
    loaded = true;
    const my = ++seq;
    meta.textContent = "";
    const path = agentId === OFFICE ? "/office-agent/screen" : `/agents/${encodeURIComponent(agentId)}/screen`;
    try {
      const snap = await api(path);
      if (my !== seq) return;
      if (!snap || !Array.isArray(snap.lines)) { box.hidden = true; return; }
      box.hidden = false;
      meta.textContent = `${snap.cols}×${snap.totalRows}`;
      const pre = el("pre", { class: "term-prev-body" });
      if (snap.bg) pre.style.backgroundColor = snap.bg;
      if (snap.fg) pre.style.color = snap.fg;
      if (snap.empty) {
        pre.append(el("span", { class: "term-prev-empty", text: S.termEmpty }));
      } else {
        snap.lines.forEach((line, rowIdx) => {
          const row = el("span", { class: "term-prev-line" });
          for (const sp of line) {
            if (!sp.fg && !sp.bg && !sp.b && !sp.d && !sp.i && !sp.u) {
              row.append(document.createTextNode(sp.t));
            } else {
              const node = document.createElement("span");
              node.textContent = sp.t;
              if (sp.fg) node.style.color = sp.fg;
              if (sp.bg) node.style.backgroundColor = sp.bg;
              if (sp.b) node.style.fontWeight = "700";
              if (sp.d) node.style.opacity = "0.65";
              if (sp.i) node.style.fontStyle = "italic";
              if (sp.u) node.style.textDecoration = "underline";
              row.append(node);
            }
          }
          if (rowIdx < snap.lines.length - 1) row.append(document.createTextNode("\n"));
          pre.append(row);
        });
      }
      body.replaceChildren(pre);
      requestAnimationFrame(() => { pre.scrollTop = pre.scrollHeight; });
    } catch (_) {
      if (my === seq) box.hidden = true;
    }
  };
  const refresh = el("button", { class: "term-prev-refresh", type: "button", text: "↻", title: S.termRefresh, "aria-label": S.termRefresh, onclick: (e) => { e.stopPropagation(); void load(); } });
  const box = el("div", { class: "term-prev", role: "region", "aria-label": S.termPreview },
    el("div", { class: "term-prev-head" }, el("span", { class: "term-prev-title", text: S.termPreview }), el("span", { class: "term-prev-right" }, meta, refresh)),
    body);
  box._load = () => { if (!loaded) void load(); };
  box._refresh = () => { void load(); };
  if (!opts.lazy) void load();
  return box;
}
/** 터미널 재시작·이어하기·새 세션 확인 모달(현재 터미널 화면 미리보기 포함). */
function confirmRestart({ agentId, title, body, warning, confirmLabel, onConfirm }) {
  document.getElementById("rc-layer")?.remove();
  const opener = document.activeElement;
  let busy = false;
  const close = () => {
    document.getElementById("rc-layer")?.remove();
    document.removeEventListener("keydown", onKey);
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  };
  const onKey = (e) => { if (e.key === "Escape" && !busy) close(); };
  const preview = agentId ? termPreview(agentId) : null;
  const goBtn = el("button", { class: "b danger", type: "button", text: confirmLabel, onclick: async () => {
    if (busy) return;
    busy = true;
    goBtn.disabled = true;
    try { await onConfirm(); } finally { close(); }
  } });
  const cancelBtn = el("button", { class: "b", type: "button", text: S.cancel, onclick: () => { if (!busy) close(); } });
  const layer = el("div", { class: "st-layer", id: "rc-layer", onclick: (e) => { if (e.target === e.currentTarget && !busy) close(); } },
    el("section", { class: "st-dialog rc-dialog", role: "alertdialog", "aria-modal": "true", "aria-label": title },
      el("div", { class: "st-top" },
        el("div", { class: "grow" }, el("h2", { text: title })),
        el("button", { class: "b", type: "button", text: "✕", "aria-label": S.close, onclick: () => { if (!busy) close(); } })),
      el("div", { class: "st-body" },
        body && el("div", { class: "rc-body", text: body }),
        warning && el("div", { class: "warn", text: "⚠ " + warning }),
        preview),
      el("div", { class: "st-foot" }, el("div", { class: "btns" }, goBtn, cancelBtn))));
  document.body.append(layer);
  document.addEventListener("keydown", onKey);
  cancelBtn.focus({ preventScroll: true });
}
function fmtTime(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return d.toLocaleString(L === "ko" ? "ko-KR" : undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function setHeaderVar() {
  const hdr = document.querySelector("header");
  if (hdr) document.documentElement.style.setProperty("--hdr", hdr.offsetHeight + "px");
}

// ── 상태 ──
const view = { tab: S.tabs[load("agent-office-web-dash-tab")] ? load("agent-office-web-dash-tab") : "chars", agent: null, task: null, talk: null, repo: null };
let unauthorized = false;
let chars = null, charsRev = null;
let talksData = null, talkDetail = null, usageData = null;
// 업무 보드 사본: 보드("" = 이 머신, 아니면 머신 연동 호스트에 붙은 머신의 기기 id) → { data, rev }.
// 업무 탭은 고른 보드(`taskBoard`, 브라우저에 남김)를, 캐릭터 화면은 그 캐릭터 머신의 보드를 본다.
const boards = new Map();
const BOARD_KEY = "agent-office-web-dash-task-board";
let taskBoard = load(BOARD_KEY) || "";
let officeData = null, folders = [], homeDir = "";
// 머신 연동 호스트: 붙은 머신들(`[{id, name, online, count}]`)과 이 머신 이름.
let machines = [], hostName = "", hostScene = "";
// 머신별 CPU·메모리(`{기기 id: {cpu, memUsed, memTotal}}`, 이 머신은 빈 키). 몇 초마다 바뀌어 `rev`와 따로 받는다.
let loads = {};
// 접어 둔 머신 구역(이 머신은 "local", 다른 머신은 기기 id). 목록·곁 목록이 함께 쓰고 이 브라우저에 남긴다.
const MACHINE_FOLD_KEY = "agent-office-web-dash-folded-machines";
// 접힌 구역: 머신 id(`local`·기기 id)와 저장소 구역(`repo:<key>`, 저장소 없음은 `repo:`)을 함께 둔다.
const foldedGroups = new Set((() => { try { return JSON.parse(load(MACHINE_FOLD_KEY) || "[]"); } catch (_) { return []; } })());
function toggleGroupFold(id) {
  foldedGroups.has(id) ? foldedGroups.delete(id) : foldedGroups.add(id);
  store(MACHINE_FOLD_KEY, foldedGroups.size ? JSON.stringify([...foldedGroups]) : null);
  render();
}
// 묶기: 머신별(기본) | 저장소별. 목록·곁 목록·스플릿 칸 순서에 함께 쓴다.
const GROUP_KEY = "agent-office-web-dash-group";
let groupBy = load(GROUP_KEY) === "repo" ? "repo" : "machine";
/** 업무 탭이 보는 보드. 고른 머신이 연동 명단에 없으면(해제·이 머신이 호스트가 아님) 이 머신. */
function boardOf() { return taskBoard && machines.some((m) => m.id === taskBoard) ? taskBoard : ""; }
function setTaskBoard(id) {
  taskBoard = id || "";
  store(BOARD_KEY, taskBoard || null);
}
/** 캐릭터가 속한 보드(다른 머신 캐릭터면 그 머신). */
function boardOfChar(c) { return c && c.remote && c.machine ? c.machine.id : ""; }
function boardData(board) { const b = boards.get(board); return b ? b.data : null; }
/** 보드 경로 뒤 `?machine=`(이 머신이면 없음). */
function boardQs(board, extra) {
  const q = new URLSearchParams(extra || {});
  if (board) q.set("machine", board);
  const qs = q.toString();
  return qs ? "?" + qs : "";
}
function setGroupBy(g) {
  if (g === groupBy) return;
  groupBy = g;
  store(GROUP_KEY, g === "repo" ? "repo" : null);
  render(); refreshNow();
}
const OFFICE = "office-agent";
const logs = new Map();
let outputAt = {}, serverNow = 0, serverNowAt = 0, stalledKey = "";
const STALL_MS = 20000;
function nowMs() { return serverNow ? serverNow + (Date.now() - serverNowAt) : Date.now(); }

function phaseOf(c) {
  if (!c) return ["off", S.phase.off];
  if (!c.session) return ["off", S.phase.off];
  if (c.session.state === "starting") return ["idle", S.phase.starting];
  if (c.session.state !== "running") return ["off", S.phase.ended];
  // 답을 기다리는지는 지금 걸린 권한 요청과 턴 상태로만 본다. 앱 알림 목록은 '안 읽음'이라
  // 터미널을 열기 전까지 남아, 그걸 보면 작업이 재개된 뒤에도 답을 기다리는 것으로 보인다.
  if (c.asks && c.asks.length) return ["human", S.phase["needs-human"]];
  const p = c.turn && c.turn.phase;
  if (p === "working") return ["working", S.phase.working];
  if (p === "needs-human") return ["human", S.phase["needs-human"]];
  if (p === "idle") return ["idle", S.phase.idle];
  return ["idle", S.phase.running];
}
function askTitle(a) {
  if (a.toolName === "AskUserQuestion") { const q = a.toolInput && a.toolInput.questions && a.toolInput.questions[0]; return q && q.question ? "❓ " + q.question : S.askQuestion; }
  if (a.toolName === "ExitPlanMode") return S.askPlan;
  return S.askPermission(a.toolName);
}
function waitingMessage(c) {
  if (!c) return null;
  const asks = c.asks || [];
  if (asks.length) return asks.length > 1 ? `${askTitle(asks[0])} · ${S.askCount(asks.length)}` : askTitle(asks[0]);
  if (c.turn && c.turn.phase === "needs-human" && c.turn.message) return c.turn.message;
  return null;
}
function avatar(c) {
  if (c.office) return el("div", { class: "avatar office" }, "🤖");
  const box = el("div", { class: "avatar" }, (c.name || "?").slice(0, 1));
  if (c.portrait) {
    const img = el("img", { alt: "", src: `/api/portrait/${encodeURIComponent(c.agentId)}?v=${c.portrait}` });
    img.onerror = () => img.remove();
    img.onload = () => { box.textContent = ""; box.append(img); };
  }
  return box;
}
function goalOf(c) { const l = c.label || {}; return l.goal || null; }
function cwdOf(c) { return (c.label && c.label.cwd) || c.cwd || ""; }
function leaf(path) {
  const parts = (path || "").split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : path || "";
}
// 머신은 따로 모아 보인다(목록·곁 목록의 머신 구역, 분할 칸 머리의 머신 표). 이 줄은 폴더 말단 이름·브랜치만.
function placeOf(c) {
  const branch = c.label && c.label.branch;
  return withRepoNote(c, [leaf(cwdOf(c)), branch && "⎇ " + branch].filter(Boolean).join(" "));
}
/** 그 저장소 폴더에 적은 짧은 메모(등록부 note)가 있으면 위치 글자 뒤에 붙인다. */
function withRepoNote(c, place) {
  const note = (repoOf(c) || {}).note;
  return note ? [place, note].filter(Boolean).join(" — ") : place;
}
/** 추적 브랜치(origin) 대비 앞섬 `↑N`·뒤처짐 `↓N`(같으면 `=`). 추적 브랜치가 없으면 null. 상세 머리·분할 칸 머리에만. */
function syncTag(c) {
  const u = c.label && c.label.upstream;
  if (!u || !u.name) return null;
  const a = u.ahead | 0, b = u.behind | 0;
  const text = [a && "↑" + a, b && "↓" + b].filter(Boolean).join(" ") || "=";
  return el("span", { class: "sync-tag" + (b ? " behind" : a ? " ahead" : ""), title: S.sync(u.name, a, b), text });
}
/** 머리 카드의 위치 줄: 위치 글자만 말줄임하고 앞섬·뒤처짐 표는 늘 보인다. */
function placeLine(c, text, withSync) {
  const tag = withSync ? syncTag(c) : null;
  if (!tag) return el("div", { class: "sub", title: cwdOf(c), text });
  return el("div", { class: "sub place", title: cwdOf(c) }, el("span", { class: "place-text", text }), tag);
}
// 머신 표기: 연동 호스트 🏠, 클라이언트 💻. "이 머신"이라 쓰지 않는다 — 상태판을 다른 머신 브라우저에서 볼 수도 있다.
const HOST_MARK = "🏠", CLIENT_MARK = "💻";
function hostLabel(name) { return name ? `${HOST_MARK} ${name}` : HOST_MARK; }
function clientLabel(name) { return name ? `${CLIENT_MARK} ${name}` : CLIENT_MARK; }
/** 다른 머신 캐릭터의 머신 표(구역 밖에서 보일 때 — 분할 칸 머리). */
function machineTag(c) {
  return c.remote && c.machine ? el("span", { class: "machine-tag" + (c.machine.online ? "" : " off"), text: clientLabel(c.machine.name) }) : null;
}
/** 연동 중일 때 캐릭터가 어느 머신인지(클라이언트 캐릭터면 그 머신, 호스트 캐릭터면 호스트 이름). 연동 안 했으면 null. */
function anyMachineTag(c) {
  if (c.office) return null;
  if (c.remote) return machineTag(c);
  return machines.length ? el("span", { class: "machine-tag", text: hostLabel(hostName) }) : null;
}
/** 저장소별 구역 안 카드의 머신 표. 구역에 여러 머신이 섞이니 연동 중이면 이 머신 캐릭터에도 단다. */
function cardMachineTag(c) { return groupBy === "repo" ? anyMachineTag(c) : null; }
/** 캐릭터의 저장소(`repo`: `{key, name, kind}`). git 저장소가 아니거나 모르면 null. */
function repoOf(c) { const r = c && c.repo; return r && r.key && (r.kind === "remote" || r.kind === "local") ? r : null; }
const REPO_RANK = { remote: 0, local: 1, none: 2 };
/** 저장소 구역들: 원격 저장소(이름순) → 원격 없는 로컬 저장소 → 저장소 없음. 구역 안은 받은 순서 그대로. */
function repoGroups(list) {
  const map = new Map();
  for (const c of list) {
    const r = repoOf(c);
    const key = r ? r.key : "";
    if (!map.has(key)) map.set(key, { key, name: r ? r.name : S.repoNone, kind: r ? r.kind : "none", list: [] });
    map.get(key).list.push(c);
  }
  return [...map.values()].sort((a, b) => REPO_RANK[a.kind] - REPO_RANK[b.kind] || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}
const USAGE_KEYS = ["claude", "codex", "antigravity", "opencode"];
const USAGE_NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "Opencode" };
const CLI_NAMES = { claude: "Claude", codex: "Codex", pi: "Pi", kilo: "Kilo", opencode: "OpenCode", agy: "Antigravity" };
const LAUNCH_CLIS = ["claude", "codex", "pi", "kilo", "opencode", "agy"];
const launchPick = new Map();
function busyShell(c) { return !!(c && c.session && c.session.state === "running" && (c.cli || c.atPrompt === false)); }
function chips(c) {
  const [cls, label] = phaseOf(c);
  const live = liveOf(c);
  return el("div", { class: "chips" },
    c.remote && c.machine && !c.machine.online ? el("span", { class: "chip off", text: S.machineOff }) : el("span", { class: "chip " + cls, text: label }),
    live && live.kind === "stalled" && el("span", { class: "chip stalled", text: S.stalled }),
    c.cli && c.session && c.session.state === "running" && el("span", { class: "chip cli working", text: S.cliRunning(CLI_NAMES[c.cli] || c.cli) }),
    c.proposals > 0 && el("span", { class: "chip proposal", text: S.proposalChip(c.proposals) }),
    c.scriptAlert && el("span", { class: "chip bad", title: c.scriptAlert.label, text: S.scriptFailed }));
}

// 지금 진행 중인 Agent Office 업무와 플랜 진행도(서버 `work`). 누르면 업무 탭의 그 업무로 간다.
const WORK_SEGMENTS = 12;
function workMeter(p) {
  const cur = Math.min(p.done, p.total - 1);
  if (p.total > WORK_SEGMENTS) {
    return el("div", { class: "work-m bar", "aria-hidden": "true" }, el("i", { style: `width:${Math.round((p.done / p.total) * 100)}%` }));
  }
  return el("div", { class: "work-m", "aria-hidden": "true" },
    ...Array.from({ length: p.total }, (_, i) => el("i", { class: i < p.done ? "on" : i === cur ? "cur" : "" })));
}
function workBox(c, compact) {
  const w = c && !c.office && c.work;
  if (!w) return null;
  const p = w.plan && w.plan.total > 0 ? w.plan : null;
  const auto = p && p.autoRun && S.workAuto[p.autoRun];
  // 다른 머신 캐릭터의 업무는 대개 그 머신 보드에 있다. 호스트가 맡긴 업무(그 머신 보드 사본에서 빠진다)면 이 머신 보드에서 찾는다.
  const open = { title: S.workOpen, role: "link", onclick: (e) => { e.stopPropagation(); openTask(w.id, boardOfChar(c), c.remote ? "" : null); } };
  return el("div", { class: "work" + (compact ? " compact" : ""), ...open },
    el("div", { class: "work-h" },
      el("span", { class: "work-tag", text: "📋 " + S.workNow }),
      el("span", { class: "work-t", title: w.title, text: w.title }),
      auto && el("span", { class: "work-auto " + p.autoRun, text: auto })),
    p && el("div", { class: "work-p" },
      !compact && el("span", { class: "work-pt", title: p.title, text: `${p.title} · ${S.workStep(p.step || p.done + 1, p.total)}` }),
      workMeter(p),
      el("b", { text: S.workDone(p.done, p.total) })));
}

// ── 화면 ──
function renderNav() {
  const nav = document.getElementById("nav");
  // 파일·셸 탭은 이 기기에서 그 기능을 쓸 수 있을 때만.
  const tabs = Object.entries(S.tabs).filter(([k]) => (k !== "files" && k !== "shell") || !access || access.features[k]);
  if (!tabs.some(([k]) => k === view.tab)) view.tab = "chars";
  nav.replaceChildren(...tabs.map(([k, label]) =>
    el("button", { class: view.tab === k ? "active" : "", text: label, onclick: () => {
      view.tab = k; view.agent = null; view.talk = null;
      if (k !== "tasks") view.task = null;
      store("agent-office-web-dash-tab", k);
      syncHash();
      render(); refreshNow();
    } })));
}
function render() {
  const main = document.getElementById("main");
  if (unauthorized) {
    document.getElementById("nav").replaceChildren();
    main.classList.remove("wide", "tasks-wide");
    main.replaceChildren(renderLogin());
    paintAttn();
    renderUsageBar();
    return;
  }
  renderNav();
  paintAttn();
  setHeaderVar();
  main.classList.toggle("wide", view.tab === "chars" && !view.agent && splitOn);
  main.classList.toggle("tasks-wide", view.tab === "tasks" || view.tab === "repos");
  if (view.tab === "chars") {
    main.replaceChildren(...(view.agent ? renderAgent() : splitOn ? renderSplit() : renderChars()));
    fitPanes();
  }
  else if (view.tab === "tasks" && window.Dash && window.Dash.tasks) window.Dash.tasks.render(main);
  else if (view.tab === "repos" && window.Dash && window.Dash.repos) window.Dash.repos.render(main);
  else if (view.tab === "files" && window.Dash && window.Dash.files) window.Dash.files.render(main);
  else if (view.tab === "talks") main.replaceChildren(...renderTalks());
  else if (view.tab === "shell" && window.Dash && window.Dash.shell) window.Dash.shell.render(main);
  else main.replaceChildren(...renderUsage());
  updateUp();
}
function renderLogin() {
  const st = authState || { reason: "unpaired" };
  const A = S.auth;
  if (st.reason === "pairing") {
    return el("div", { class: "login" }, el("h2", { text: A.pairing }), el("p", { text: A.pairingHelp }),
      el("div", { class: "pair-code", "aria-label": A.code, text: st.code || "····" }),
      el("p", { class: "pair-name", text: deviceName() }));
  }
  const title = A[st.reason] || (st.reason === "unpaired" ? S.login : S.err[st.reason] || S.unauthorized);
  const help = A[st.reason + "Help"] || (["tailnet-forbidden", "tailnet-identity-unknown", "too-many-failures", "bad-host", "invite-invalid", "pair-busy"].includes(st.reason) ? "" : S.loginHelp);
  const retry = invite && ["pair-expired", "pair-busy", "offline", "device-unknown", "device-expired", "unpaired"].includes(st.reason)
    && el("button", { class: "b", type: "button", text: A.retry, onclick: () => startPairing() });
  return el("div", { class: "login" }, el("h2", { text: title }), help && el("p", { text: help }), retry);
}
function officeChar() {
  const o = officeData || {};
  return { agentId: OFFICE, office: true, name: S.office, role: S.officeSub, session: o.session, turn: o.turn, asks: o.asks || [], queue: o.queue, cli: o.cli, atPrompt: o.atPrompt, cwd: o.cwd, opening: o.opening, error: o.error, label: o.label };
}
function charOf(agentId) {
  if (agentId === OFFICE) return officeData ? officeChar() : null;
  return (chars || []).find((x) => x.agentId === agentId);
}
function currentChar() { return charOf(view.agent); }
function allChars() { return [...(officeData ? [officeChar()] : []), ...(chars || [])]; }
function openAgent(agentId) {
  drawerOpen = false;
  view.tab = "chars";
  view.agent = agentId;
  view.talk = null;
  seenAgent(agentId);
  store("agent-office-web-dash-tab", "chars");
  syncHash();
  render(); refreshNow(); window.scrollTo(0, 0);
}
/** 저장소 탭의 그 저장소로(`#repo-<id>`). id가 없으면 목록만. */
function openRepo(repoId) {
  drawerOpen = false;
  view.tab = "repos";
  view.agent = null;
  view.talk = null;
  view.repo = repoId || null;
  store("agent-office-web-dash-tab", "repos");
  syncHash();
  render(); refreshNow(); window.scrollTo(0, 0);
}
/** 주소의 `#repo-<id>`를 지금 화면에 맞춘다(초대 토큰 `#t=`는 건드리지 않는다). */
function syncHash() {
  if (/(?:^#|&)t=/.test(location.hash)) return;
  const want = view.tab === "repos" && view.repo ? "#repo-" + view.repo : "";
  if (location.hash === want || (!want && !location.hash.startsWith("#repo-"))) return;
  history.replaceState(null, "", location.pathname + location.search + want);
}
function readHash() {
  const m = location.hash.match(/^#repo-([A-Za-z0-9_-]+)$/);
  if (!m) return false;
  view.tab = "repos"; view.agent = null; view.talk = null; view.repo = m[1];
  return true;
}
window.addEventListener("hashchange", () => { if (readHash()) { render(); refreshNow(); } });
/** 업무 탭의 그 업무로. `board`를 주면 그 보드를 고르고, 거기 없으면 `fallback` 보드에서 찾는다. */
function openTask(taskId, board, fallback) {
  drawerOpen = false;
  view.tab = "tasks";
  view.agent = null;
  view.talk = null;
  view.task = taskId || null;
  if (board != null) setTaskBoard(board);
  if (window.Dash && window.Dash.tasks) window.Dash.tasks.onSelect(taskId || null, fallback != null && fallback !== (board || "") ? fallback : null);
  store("agent-office-web-dash-tab", "tasks");
  syncHash();
  render(); refreshNow(); window.scrollTo(0, 0);
}
function waitText(c) {
  if (!c.office || (c.asks && c.asks.length)) return waitingMessage(c);
  return c.turn && c.turn.phase === "needs-human" ? (c.turn.message || S.officeHuman) : null;
}
function renderOfficeCard() {
  const c = officeChar();
  const [cls] = phaseOf(c);
  const wait = cls === "human" ? waitText(c) : null;
  return el("div", { class: "card clickable office", onclick: () => openAgent(OFFICE) },
    el("div", { class: "row" }, avatar(c),
      el("div", { class: "grow" }, el("div", { class: "name", text: c.name }), el("div", { class: "sub", title: c.cwd || "", text: [S.officeSub, c.session && c.cwd && leaf(c.cwd)].filter(Boolean).join(" · ") })),
      chips(c)),
    wait && el("div", { class: "wait", text: wait }),
    previewSlot(c));
}
const SORT_RANK = { human: 0, working: 1 };
function sortedChars() {
  const rank = (c) => SORT_RANK[phaseOf(c)[0]] ?? 2;
  const at = (c) => (c.turn && c.turn.at) || 0;
  return [...chars].sort((a, b) => rank(a) - rank(b) || at(b) - at(a));
}
function charCard(c) {
  const [cls] = phaseOf(c);
  const wait = cls === "human" ? waitingMessage(c) : null;
  const goal = goalOf(c);
  return el("div", { class: "card clickable" + (c.remote && c.machine && !c.machine.online ? " offline" : ""), onclick: () => openAgent(c.agentId) },
    el("div", { class: "row" }, avatar(c),
      el("div", { class: "grow" }, el("div", { class: "name" }, c.name, cardMachineTag(c)), el("div", { class: "sub", title: cwdOf(c), text: placeOf(c) })),
      chips(c)),
    goal && el("div", { class: "goal", text: goal }),
    workBox(c),
    wait && el("div", { class: "wait", text: wait }),
    previewSlot(c));
}
/** 구역 머리 모양: 머신 하나. */
function machineGroup(id, name, online, list) {
  return { fold: id, name, online, kind: "machine", title: S.machineFold, sub: online ? S.machineCount(list.length) : S.machineOff };
}
/** 구역 머리 모양: 저장소 하나(`repoGroups`의 항목). 머신 수·캐릭터 수를 보이고 답 대기 수는 펼쳐 있어도 보인다. */
function repoGroup(g, { showMemo = false } = {}) {
  const ms = new Set(g.list.map((c) => (c.remote && c.machine ? c.machine.id : "local")));
  return { fold: "repo:" + g.key, name: g.name, online: true, kind: "repo " + g.kind, title: S.repoFold, waitAlways: true,
    sub: [S.repoMachines(ms.size), S.machineCount(g.list.length)].join(" · "), memo: showMemo && g.kind !== "none" ? { key: g.key, name: g.name, kind: g.kind } : null };
}
/** 구역 머리(머신·저장소 공용) — 눌러서 접고 편다. 접혀 있으면(저장소는 늘) 답을 기다리는 캐릭터 수를 보인다.
 *  일반 목록의 저장소 구역에만 저장소 메모 단추(`📝 메모 n`, memo.js `groupButton`)를 둔다. */
function groupHead(g, list) {
  const folded = foldedGroups.has(g.fold);
  const waiting = folded || g.waitAlways ? list.filter((c) => phaseOf(c)[0] === "human").length : 0;
  return el("div", { class: "group-h " + g.kind },
    el("button", { type: "button", class: "machine-h" + (g.online ? "" : " off") + (folded ? " folded" : ""), title: g.title,
      "aria-expanded": folded ? "false" : "true", onclick: () => toggleGroupFold(g.fold) },
      el("span", { class: "machine-caret", text: folded ? "▸" : "▾" }),
      g.kind === "machine" && el("span", { class: "machine-dot" + (g.online ? " on" : "") }), el("b", { text: g.name, title: g.name }),
      waiting > 0 && el("span", { class: "chip human", text: S.machineWaiting(waiting) }),
      el("span", { class: "sub", text: g.sub })),
    g.memo && memoGroupButton(g.memo));
}
/** 저장소 메모 단추·칩(memo.js). 메모 화면이 없으면(옛 캐시) 그리지 않는다. */
function memoGroupButton(repo) { return window.Dash.memo ? window.Dash.memo.groupButton(repo) : null; }
function memoChip(c) {
  if (!c || c.office || !window.Dash.memo) return null;
  return window.Dash.memo.chip(repoOf(c));
}
/** 구역 하나: 머리와(펼쳐 있으면) 카드들. */
function groupSection(g, list, card, lead) {
  return [groupHead(g, list), ...(foldedGroups.has(g.fold) ? [] : [...(lead || []), ...list.map(card)])];
}
function renderChars() {
  if (!chars) return [el("div", { class: "empty", text: "…" })];
  const loose = window.Dash.proposals ? window.Dash.proposals.renderLoose() : null;
  // 저장소별: 일반 에이전트를 맨 위에 두고 저장소 구역들(`repoGroups`).
  if (groupBy === "repo") {
    const out = [renderLoads(), renderListBar(), loose, renderOfficeCard()];
    for (const g of repoGroups(sortedChars())) out.push(...groupSection(repoGroup(g, { showMemo: true }), g.list, charCard));
    return out.filter(Boolean);
  }
  // 머신 연동 호스트: 이 머신 캐릭터 뒤에 붙은 머신마다 구역을 둔다(`machines`, 이름 순).
  if (machines.length) {
    const mine = sortedChars().filter((c) => !c.remote);
    const out = [renderLoads(), renderListBar(), loose, ...groupSection(machineGroup("local", hostLabel(hostName), true, mine), mine, charCard, [renderOfficeCard()])];
    for (const m of machines) {
      const list = sortedChars().filter((c) => c.remote && c.machine && c.machine.id === m.id);
      out.push(...groupSection(machineGroup(m.id, clientLabel(m.name), m.online, list), list, charCard));
    }
    return out.filter(Boolean);
  }
  return [renderLoads(), renderListBar(), loose, renderOfficeCard(), ...sortedChars().map(charCard)].filter(Boolean);
}
// ── 머신별 CPU·메모리 띠(캐릭터 탭 맨 위) ──
const LOAD_HOT = 80, LOAD_FULL = 90;
const toGB = (bytes) => bytes / 1024 ** 3;
function loadMeter(label, percent, text) {
  const pct = Math.max(0, Math.min(100, Math.round(percent)));
  return el("span", { class: "ml-v" + (pct >= LOAD_FULL ? " full" : pct >= LOAD_HOT ? " hot" : ""), title: `${label} ${pct}%` },
    el("span", { class: "ml-k", text: label }), el("span", { class: "ml-m" }, el("i", { style: `width:${pct}%` })), el("span", { class: "ml-n", text: text || pct + "%" }));
}
function loadRow(id, name, online) {
  const v = online ? loads[id] : null;
  return el("div", { class: "ml-row" + (online ? "" : " off") },
    el("span", { class: "machine-dot" + (online ? " on" : "") }), el("b", { text: name, title: name }),
    ...(v ? [loadMeter(S.load.cpu, v.cpu), loadMeter(S.load.mem, (v.memUsed / v.memTotal) * 100, `${toGB(v.memUsed).toFixed(1)}/${Math.round(toGB(v.memTotal))}GB`)]
      : [el("span", { class: "ml-none", title: online ? S.load.noneHint : null, text: online ? S.load.none : S.machineOff })]));
}
function renderLoads() {
  return el("div", { class: "mload", id: "mload", role: "group", "aria-label": S.load.label },
    loadRow("", hostLabel(hostName), true), ...machines.map((m) => loadRow(m.id, clientLabel(m.name), m.online)));
}
/** 값만 바뀐 때 띠만 다시 그린다(목록·칸은 그대로). */
function paintLoads() { document.getElementById("mload")?.replaceWith(renderLoads()); }
function renderListBar(extra) {
  const seg = (g, label) => el("button", { type: "button", "aria-pressed": String(groupBy === g), onclick: () => setGroupBy(g) }, label);
  return el("div", { class: "listbar", id: "listbar" }, extra,
    el("div", { class: "seg", role: "group", title: S.groupHint, "aria-label": S.groupHint }, seg("machine", S.groupMachine), seg("repo", S.groupRepo)),
    el("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(splitOn), title: S.splitHint, onclick: () => setSplit(!splitOn) }, el("i"), S.split));
}

// ── 목록 미리보기 ──
const PV_LINES = 5;
const PV_TAIL = 30;
const FOLD_KEY = "agent-office-web-dash-folded";
const folds = sload(FOLD_KEY) || {};
function sessionKey(c) { return c && c.session ? String(c.session.sessionId || "-") : null; }
function isActive(c) { const p = phaseOf(c)[0]; return p === "working" || p === "human"; }
function isFolded(c) { return folds[c.agentId] != null && folds[c.agentId] === sessionKey(c); }
function setFolded(c, on) {
  if (on) folds[c.agentId] = sessionKey(c); else delete folds[c.agentId];
  sstore(FOLD_KEY, folds);
}
function previewItems(agentId) {
  const log = logs.get(agentId);
  const blocks = [];
  for (const it of log.items.slice(-PV_TAIL)) {
    if ((it.kind === "tool_result" || it.kind === "image") && blocks.length) blocks[blocks.length - 1].push(it);
    else blocks.push([it]);
  }
  const out = [];
  for (let i = blocks.length - 1; i >= 0 && out.length < PV_LINES; i--) for (const it of blocks[i]) if (out.length < PV_LINES) out.push(it);
  return out;
}
function pvLine(it) {
  const side = it.sidechain ? " side" : "";
  if (it.kind === "tool_use") return el("div", { class: "pv-l tool" + side }, el("b", { text: "🔧 " + (it.toolName || "⤷") }), " " + firstLine(it.text, 160));
  if (it.kind === "tool_result") return el("div", { class: "pv-l res" + (it.isError ? " err" : "") + side, text: "↳ " + firstLine(it.text, 160) });
  if (it.kind === "image") return el("div", { class: "pv-l res" + side, text: S.pvImage });
  if (it.parts) return el("div", { class: "pv-l " + (it.notice ? "res" : it.role) + side, text: partsBrief(it) });
  return el("div", { class: "pv-l " + it.role + side, text: (it.role === "user" ? "👤 " : "💬 ") + firstLine(it.text, 200) });
}
function previewKey(c) {
  if (!isActive(c)) return "";
  if (isFolded(c)) return "f|" + phaseOf(c)[1];
  const log = logs.get(c.agentId);
  if (!log) return "…";
  return [log.epoch, log.attached, log.items.length && previewItems(c.agentId).map((it) => it.seq).join(",")].join("|");
}
function renderPreview(c) {
  if (!isActive(c)) return null;
  const toggle = (e) => { e.stopPropagation(); setFolded(c, !isFolded(c)); refreshPreviews(); refreshNow(); };
  if (isFolded(c)) return el("button", { class: "pv folded", type: "button", "aria-expanded": "false", onclick: toggle }, "▸ " + phaseOf(c)[1]);
  const log = logs.get(c.agentId);
  const lines = !log ? [el("div", { class: "pv-empty", text: "…" })]
    : !log.attached ? [el("div", { class: "pv-empty", text: S.pvNoLog })]
    : !log.items.length ? [el("div", { class: "pv-empty", text: S.noItems })]
    : previewItems(c.agentId).map(pvLine);
  return el("div", { class: "pv" }, el("div", { class: "pv-lines" }, ...lines),
    el("button", { class: "pv-fold", type: "button", "aria-expanded": "true", title: S.foldHint, text: S.fold, onclick: toggle }));
}
function previewSlot(c) {
  const slot = el("div", { class: "pv-slot", "data-agent": c.agentId });
  slot.dataset.key = previewKey(c);
  const pv = renderPreview(c);
  if (pv) slot.append(pv);
  return slot;
}
// 업무 탭: 진행 중 업무의 담당 캐릭터가 작업 중·답 대기면 같은 미리보기를 카드에 붙인다
function taskPreviewIds() {
  const ids = new Set();
  for (const it of (boardData(boardOf()) || {}).open || []) {
    const c = it.status === "in_progress" && it.assigneeAgentId && charOf(it.assigneeAgentId);
    if (c && isActive(c) && !isFolded(c)) ids.add(c.agentId);
  }
  return [...ids];
}
function refreshPreviews() {
  for (const slot of document.querySelectorAll("#main .pv-slot")) {
    const c = charOf(slot.dataset.agent);
    if (!c) continue;
    const key = previewKey(c);
    if (slot.dataset.key === key) continue;
    slot.dataset.key = key;
    const pv = renderPreview(c);
    slot.replaceChildren(...(pv ? [pv] : []));
  }
}

// ── 스플릿뷰 ──
const SPLIT_KEY = "agent-office-web-dash-split", SIDE_KEY = "agent-office-web-dash-side";
const PANES_KEY = "agent-office-web-dash-panes", SUPPRESS_KEY = "agent-office-web-dash-pane-off";
let splitOn = load(SPLIT_KEY) === "1";
const panes = new Map(Object.entries(sload(PANES_KEY) || {}));
const suppressed = new Set(sload(SUPPRESS_KEY) || []);
let drawerOpen = false;
const WIDE = window.matchMedia("(min-width: 900px)");
function savePanes() { sstore(PANES_KEY, Object.fromEntries(panes)); sstore(SUPPRESS_KEY, [...suppressed]); }
function syncPanes() {
  if (!chars) return false;
  let changed = false;
  const all = allChars();
  const byId = new Map(all.map((c) => [c.agentId, c]));
  for (const [id, sid] of panes) {
    if (sessionKey(byId.get(id)) !== sid) { panes.delete(id); changed = true; }
  }
  for (const c of all) {
    if (!isActive(c)) { if (suppressed.delete(c.agentId)) changed = true; continue; }
    if (!suppressed.has(c.agentId) && !panes.has(c.agentId) && sessionKey(c)) { panes.set(c.agentId, sessionKey(c)); changed = true; }
  }
  if (changed) savePanes();
  return changed;
}
function dismissPane(agentId) {
  panes.delete(agentId);
  const c = charOf(agentId);
  if (c && isActive(c)) suppressed.add(agentId);
  savePanes();
  updateSplit(true, new Map());
}
function setSplit(on) {
  splitOn = on; drawerOpen = false;
  store(SPLIT_KEY, on ? "1" : null);
  render(); refreshNow(); window.scrollTo(0, 0);
}
function sideOpen() { return WIDE.matches ? load(SIDE_KEY) !== "0" : drawerOpen; }
function toggleSide() {
  if (WIDE.matches) store(SIDE_KEY, sideOpen() ? "0" : null); else drawerOpen = !drawerOpen;
  const split = document.getElementById("split");
  if (split) split.classList.toggle("side-open", sideOpen());
}
function otherChars() { return allChars().filter((c) => !panes.has(c.agentId)); }
function renderSplitBar() {
  return renderListBar(el("button", { class: "b", type: "button", text: "☰ " + S.others(otherChars().length), onclick: toggleSide }));
}
function renderSide() {
  const others = otherChars();
  return el("aside", { class: "side", id: "side" },
    el("div", { class: "side-h" }, el("span", { text: S.others(others.length) }),
      el("button", { type: "button", text: WIDE.matches ? S.sideHide : S.close, onclick: toggleSide })),
    ...sideCards(others));
}
function sideCard(c) {
  return el("div", { class: "card clickable" + (c.remote && c.machine && !c.machine.online ? " offline" : ""), onclick: () => openAgent(c.agentId) },
    el("div", { class: "row" }, avatar(c),
      el("div", { class: "grow" }, el("div", { class: "name" }, c.name, cardMachineTag(c)), el("div", { class: "sub", title: cwdOf(c), text: c.office ? S.officeSub : placeOf(c) })),
      chips(c)), workBox(c, true));
}
// 머신 연동 호스트: 곁 목록도 이 머신 캐릭터 뒤에 머신마다 구역을 둔다(목록과 같은 순서).
// 저장소별이면 일반 에이전트를 맨 위에 두고 저장소 구역들.
function sideCards(others) {
  if (groupBy === "repo") {
    const out = others.filter((c) => c.office).map(sideCard);
    for (const g of repoGroups(others.filter((c) => !c.office))) out.push(...groupSection(repoGroup(g), g.list, sideCard));
    return out;
  }
  if (!machines.length) return others.map(sideCard);
  const out = [];
  const mine = others.filter((c) => !c.remote);
  if (mine.length) out.push(...groupSection(machineGroup("local", hostLabel(hostName), true, mine), mine, sideCard));
  for (const m of machines) {
    const list = others.filter((c) => c.remote && c.machine && c.machine.id === m.id);
    if (list.length) out.push(...groupSection(machineGroup(m.id, clientLabel(m.name), m.online, list), list, sideCard));
  }
  return out;
}
/** 스플릿 칸 순서: 머신별은 칸이 생긴 순서, 저장소별은 일반 에이전트 → 저장소 구역 순서(구역 안은 생긴 순서). */
function paneChars() {
  const list = [...panes.keys()].map(charOf).filter(Boolean);
  if (groupBy !== "repo") return list;
  const order = new Map(repoGroups(chars || []).map((g, i) => [g.key, i]));
  const rank = (c) => (c.office ? -1 : order.get(repoOf(c) ? repoOf(c).key : "") ?? order.size);
  return list.sort((a, b) => rank(a) - rank(b));
}
/** 스플릿 칸 머리의 저장소 이름 칩(저장소별일 때). */
function repoChip(c) {
  if (groupBy !== "repo" || c.office) return null;
  const r = repoOf(c);
  return el("span", { class: "repo-chip" + (r ? "" : " none"), title: r ? r.key : "", text: r ? r.name : S.repoNone });
}
/** 스플릿 칸 머리의 이 세션 추정 사용량(USD·턴). 자세한 토큰 수와 안내는 풍선 도움말로. */
function paneCost(c) {
  const full = costText(c);
  if (!full) return null;
  const u = c.label.usage;
  const context = u.context && S.contextUsage(u.context);
  return el("div", { class: "pane-cost", title: [full, context, S.costHint].filter(Boolean).join("\n") },
    S.paneCost(u.cost, u.turns), context && el("div", { text: context }));
}
function renderPaneHead(c) {
  const [cls] = phaseOf(c);
  const wait = cls === "human" ? waitText(c) : null;
  const sub = c.office ? [S.officeSub, c.cwd && leaf(c.cwd)] : [placeOf(c)];
  return el("div", { class: "pane-head" },
    el("div", { class: "row" },
      el("div", { class: "row grow clickable", onclick: () => openAgent(c.agentId) }, avatar(c),
        el("div", { class: "grow" }, el("div", { class: "name" }, c.name, machineTag(c), repoChip(c)), placeLine(c, sub.filter(Boolean).join(" · "), !c.office), paneCost(c))),
      chips(c),
      el("button", { class: "b", type: "button", title: S.paneDoneHint, text: S.paneDone, onclick: () => dismissPane(c.agentId) })),
    !c.office && goalOf(c) && el("div", { class: "goal", title: goalOf(c), text: goalOf(c) }),
    workBox(c, true),
    wait && el("div", { class: "wait", text: wait }));
}
function renderPane(c) {
  const live = el("div", { class: "live", role: "status", "data-agent": c.agentId });
  fillLive(live, c);
  return el("section", { class: "pane " + phaseOf(c)[0], "data-agent": c.agentId },
    renderPaneHead(c), live, renderLastIo(c, true), el("div", { class: "pane-body" }, renderLog(c.agentId, null)));
}
function renderSplit() {
  if (!chars) return [el("div", { class: "empty", text: "…" })];
  const list = paneChars();
  return [renderLoads(), renderSplitBar(),
    el("div", { class: "split" + (sideOpen() ? " side-open" : ""), id: "split" },
      el("div", { class: "backdrop", onclick: toggleSide }), renderSide(),
      el("div", { class: "panes", id: "panes" }, ...(list.length ? list.map(renderPane) : [el("div", { class: "empty", text: S.noActive })])))];
}
function updateSplit(changed, modes) {
  const grid = document.getElementById("panes");
  if (!grid) { render(); return; }
  if (changed) {
    const want = paneChars();
    const have = new Map([...grid.querySelectorAll(":scope > .pane")].map((p) => [p.dataset.agent, p]));
    for (const [id, p] of have) if (!panes.has(id) || !charOf(id)) { p.remove(); have.delete(id); }
    grid.querySelector(":scope > .empty")?.remove();
    let prev = null;
    for (const c of want) {
      let p = have.get(c.agentId);
      if (p) {
        p.className = "pane " + phaseOf(c)[0];
        p.querySelector(".pane-head").replaceWith(renderPaneHead(c));
      } else p = renderPane(c);
      const at = prev ? prev.nextElementSibling : grid.firstElementChild;
      if (at !== p) grid.insertBefore(p, at);
      prev = p;
    }
    if (!want.length) grid.append(el("div", { class: "empty", text: S.noActive }));
    document.getElementById("side")?.replaceWith(renderSide());
    document.getElementById("listbar")?.replaceWith(renderSplitBar());
  }
  for (const p of grid.querySelectorAll(":scope > .pane")) {
    const box = p.querySelector(".pane-body > .log");
    const mode = modes.get(p.dataset.agent);
    if (mode === "reset") box.replaceWith(renderLog(p.dataset.agent, null));
    else if (mode === "append") appendLog(box);
  }
  fitPanes();
}
function fitPanes() {
  setHeaderVar();
  const grid = document.getElementById("panes");
  if (!grid) return;
  const n = grid.querySelectorAll(":scope > .pane").length;
  if (!n) return;
  const cols = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(" ").length);
  const rows = Math.ceil(n / cols);
  const top = grid.getBoundingClientRect().top + window.scrollY;
  const free = window.innerHeight - Math.min(top, document.querySelector("header").offsetHeight + 60) - 56;
  const h = cols === 1 ? free * 0.8 : (free - 12 * (rows - 1)) / rows;
  grid.style.setProperty("--pane-h", Math.round(Math.max(300, h)) + "px");
}
window.addEventListener("resize", () => { setHeaderVar(); if (document.getElementById("panes")) fitPanes(); });
WIDE.addEventListener("change", () => { drawerOpen = false; if (document.getElementById("split") || view.tab === "tasks") render(); });
// 화면 골격(어떤 칸이 있는지). 바뀌면 칸을 갈아 끼우지 않고 화면을 통째로 다시 그린다.
let agentShape = null;
function shapeOf(c) {
  return JSON.stringify([c.agentId, !!c.office, !!c.remote, !!(c.machine && c.machine.online), !!c.remote && c.scripts > 0]);
}
function renderAgent() {
  const back = el("button", { class: "back", text: S.back, onclick: () => { view.agent = null; render(); refreshNow(); } });
  const c = currentChar();
  agentShape = c ? shapeOf(c) : null;
  if (!c) return [back];
  return agentParts(c, back).filter(Boolean);
}
// 직접 입력·업무 보내기는 머리 카드와 함께 접힌다(펼쳤을 때만 그린다).
function agentParts(c, back) {
  const msg = () => headOpen && renderMsgForm(c);
  // 저장소 스크립트 칸(앱에서 켜 둔 것이 있을 때만). 메시지 입력과 함께 머리 카드에 묶여 접힌다.
  // 이 머신 캐릭터의 스크립트는 저장소 탭으로 옮겼다(그 저장소 상세 → 스크립트). 다른 머신 캐릭터는 머신 연동 단계까지 여기 둔다.
  const scAll = window.Dash.scripts && c.remote ? window.Dash.scripts.render(c) : null;
  const sc = headOpen ? scAll : null;
  const prop = window.Dash.proposals ? window.Dash.proposals.render(c) : null;
  if (c.office) return [back, renderHead(c), renderAsks(c), prop, renderOfficeForm(c), renderSessionMeta(c), renderLive(c), renderLastIo(c), renderLog(c.agentId)];
  // 다른 머신 캐릭터: 메시지·대기열·권한 응답·세션 조작·업무 보내기(그 머신 보드)를 그 머신에 넘긴다. 끊긴 머신이면 보기만.
  if (c.remote) {
    const online = !!(c.machine && c.machine.online);
    if (!online) return [back, renderHead(c), renderSessionMeta(c), renderLastIo(c), renderLog(c.agentId)];
    return [back, renderHead(c), renderAsks(c), renderSent(c), msg(), headOpen && renderTaskForm(c), sc, renderSessionMeta(c), renderLive(c), renderLastIo(c), renderLog(c.agentId)];
  }
  return [back, renderHead(c), renderAsks(c), prop, renderSent(c), msg(), headOpen && renderTaskForm(c), sc, renderSessionMeta(c), renderLive(c), renderLastIo(c), renderLog(c.agentId)];
}

// ── 권한 요청·선택지 ──
const askDrafts = new Map();
function askDraft(id) {
  let d = askDrafts.get(id);
  if (!d) { d = { picks: {}, other: {}, reason: "", busy: false }; askDrafts.set(id, d); }
  return d;
}
function renderAsks(c) {
  const asks = c.asks || [];
  for (const id of [...askDrafts.keys()]) if (!asks.some((a) => a.id === id)) askDrafts.delete(id);
  const box = el("div", { id: "asks", "data-key": JSON.stringify(asks.map((a) => [a.id, !!(askDrafts.get(a.id) || {}).busy])) });
  for (const a of asks) box.append(renderAsk(a));
  return box;
}
function refreshAsks() {
  const c = currentChar();
  const box = document.getElementById("asks");
  if (!c || !box) return;
  const next = renderAsks(c);
  if (next.dataset.key !== box.dataset.key) box.replaceWith(next);
}
function renderAsk(a) {
  const d = askDraft(a.id);
  const question = a.toolName === "AskUserQuestion";
  const title = question ? S.askQuestion : a.toolName === "ExitPlanMode" ? S.askPlan : S.askPermission(a.toolName);
  return el("div", { class: "card ask" },
    el("div", { class: "row" }, el("div", { class: "grow name", text: (a.sidechain ? "⤷ " : "") + title }), el("span", { class: "sub", text: fmtTime(a.at) })),
    question ? renderQuestions(a, d) : renderPermission(a, d),
    el("div", { class: "note", text: S.askNote }));
}
function renderQuestions(a, d) {
  const qs = (a.toolInput && a.toolInput.questions) || [];
  const wrap = el("div");
  for (const q of qs) {
    const key = q.question;
    const multi = !!q.multiSelect;
    const picks = d.picks[key] || (d.picks[key] = []);
    const opts = el("div", { class: "opts" });
    const other = el("input", { value: d.other[key] || "", placeholder: S.askOther, oninput: (e) => {
      d.other[key] = e.target.value;
      if (!multi && e.target.value.trim() && picks.length) { picks.length = 0; draw(); }
    } });
    const draw = () => opts.replaceChildren(...(q.options || []).map((o) => el("button", {
      class: "b opt" + (picks.includes(o.label) ? " on" : ""),
      onclick: () => {
        const i = picks.indexOf(o.label);
        if (multi) { if (i >= 0) picks.splice(i, 1); else picks.push(o.label); }
        else { picks.length = 0; if (i < 0) picks.push(o.label); d.other[key] = ""; other.value = ""; }
        draw();
      },
    }, el("div", { text: o.label }), o.description && el("div", { class: "opt-d", text: o.description }))));
    draw();
    wrap.append(el("div", { class: "q" }, q.header && el("span", { class: "tag", text: q.header }), el("div", { class: "qt", text: q.question }), opts, other));
  }
  const answers = () => {
    const out = {};
    for (const q of qs) {
      const parts = [...(d.picks[q.question] || [])];
      const typed = (d.other[q.question] || "").trim();
      if (typed) parts.push(typed);
      out[q.question] = parts.join(", ");
    }
    return out;
  };
  wrap.append(el("div", { class: "btns" },
    el("button", { class: "b primary", disabled: d.busy, text: S.askSend, onclick: () => {
      const ans = answers();
      if (!qs.length || Object.values(ans).some((v) => !v)) { toast(S.askPick); return; }
      sendAsk(a.id, { action: "allow", answers: ans });
    } }),
    el("button", { class: "b", disabled: d.busy, text: S.dismiss, onclick: () => sendAsk(a.id, { action: "dismiss" }) })));
  return wrap;
}
function permDetail(a) {
  const i = a.toolInput || {};
  const file = i.file_path || i.notebook_path || i.path;
  const fold = (label, text) => el("details", { class: "tool" }, el("summary", { text: label }), textBlock(text));
  const diff = (o, n) => [...String(o || "").split("\n").map((l) => "- " + l), ...String(n || "").split("\n").map((l) => "+ " + l)].join("\n");
  switch (a.toolName) {
    case "Bash": return [textBlock(i.command || ""), i.description && el("div", { class: "sub", style: "white-space:normal", text: i.description })];
    case "Write": return [el("div", { class: "sub", text: file }), fold(S.askContent, i.content || "")];
    case "Edit": return [el("div", { class: "sub", text: file }), textBlock(diff(i.old_string, i.new_string))];
    case "MultiEdit": return [el("div", { class: "sub", text: file }), textBlock((i.edits || []).map((e) => diff(e.old_string, e.new_string)).join("\n⋯\n"))];
    case "WebFetch": return [textBlock(i.url || ""), i.prompt && el("div", { class: "sub", style: "white-space:normal", text: i.prompt })];
    case "ExitPlanMode": return [textBlock(i.plan || "")];
    default: return [file && el("div", { class: "sub", text: file }), textBlock(JSON.stringify(i, null, 2))];
  }
}
function renderPermission(a, d) {
  const reason = el("input", { value: d.reason, placeholder: S.denyPh, style: "margin-top:8px", oninput: (e) => { d.reason = e.target.value; } });
  return el("div", null, ...permDetail(a), reason,
    el("div", { class: "btns" },
      el("button", { class: "b primary", disabled: d.busy, text: S.allow, onclick: () => sendAsk(a.id, { action: "allow" }) }),
      a.canAlways && confirmBtn(S.allowAlways, () => sendAsk(a.id, { action: "always" }), "b"),
      el("button", { class: "b danger", disabled: d.busy, text: S.deny, onclick: () => sendAsk(a.id, { action: "deny", message: d.reason || null }) }),
      el("button", { class: "b", disabled: d.busy, text: S.dismiss, onclick: () => sendAsk(a.id, { action: "dismiss" }) })));
}
function dropAsk(id) {
  askDrafts.delete(id);
  if (view.agent === OFFICE && officeData && officeData.asks) officeData.asks = officeData.asks.filter((x) => x.id !== id);
  for (const c of chars || []) if (c.asks) c.asks = c.asks.filter((x) => x.id !== id);
  charsRev = null;
}
async function sendAsk(id, body) {
  const d = askDraft(id);
  if (d.busy) return;
  d.busy = true; refreshAsks();
  try {
    // 다른 머신 캐릭터의 요청이면 누구의 것인지 실어 호스트가 그 머신에 넘기게 한다.
    const owner = (chars || []).find((c) => c.remote && (c.asks || []).some((x) => x.id === id));
    await api(`/asks/${encodeURIComponent(id)}`, { method: "POST", body: owner ? { ...body, agentId: owner.agentId } : body });
    toast(S.done);
    dropAsk(id);
  } catch (e) {
    toast(e.message);
    if (e.code === "ask-gone") dropAsk(id);
  } finally {
    const left = askDrafts.get(id);
    if (left) left.busy = false;
    refreshAsks(); setTimeout(refreshNow, 400);
  }
}
// 캐릭터 머리 카드: 평소엔 프로필·이름·위치·상태만 보이고, 목표·업무·제어 단추와
// 그 아래 직접 입력·업무 보내기·저장소 스크립트 칸은 접어 둔다(펼치면 그 칸만 사용량 줄 위에 끼운다 — 로그는 그대로).
// 펼침 여부는 이 브라우저에 저장해 캐릭터를 옮겨 다녀도 같게 둔다. `keep`은 접혀도 보이는 경고.
const HEAD_OPEN_KEY = "agent-office-web-dash-head-open";
let headOpen = load(HEAD_OPEN_KEY) === "1";
function toggleHead() {
  headOpen = !headOpen;
  store(HEAD_OPEN_KEY, headOpen ? "1" : null);
  const c = currentChar();
  const head = document.getElementById("head");
  if (!c || !head) return;
  head.replaceWith(renderHead(c));
  if (c.office) return;
  const FOLD = ["msgform", "taskform", "scripts"];
  for (const id of FOLD) { const old = document.getElementById(id); if (old) old.remove(); }
  const meta = document.getElementById("session-meta");
  if (headOpen && meta) for (const part of agentParts(c, null)) if (part && FOLD.includes(part.id)) meta.before(part);
}
function headCard(c, cls, who, keep, forms, ...rest) {
  const more = forms || rest.some(Boolean);
  return el("div", { class: cls + (headOpen ? " open" : ""), id: "head" },
    el("div", { class: "row" + (more ? " head-row" : ""), onclick: more ? toggleHead : null }, avatar(c), who, chips(c),
      more && el("button", { class: "head-fold", type: "button", "aria-expanded": headOpen ? "true" : "false",
        "aria-label": headOpen ? S.headClose : S.headOpen, title: headOpen ? S.headClose : S.headOpen,
        onclick: (e) => { e.stopPropagation(); toggleHead(); } })),
    ...keep,
    ...(headOpen ? rest : []));
}
function renderOfficeHead(c) {
  const [cls] = phaseOf(c);
  const running = c.session && c.session.state === "running";
  const wait = cls === "human" ? waitText(c) : null;
  return headCard(c, "card office",
    el("div", { class: "grow" }, el("div", { class: "name", text: c.name }), el("div", { class: "sub", title: c.cwd || "", text: running && c.cwd ? leaf(c.cwd) : S.officeSub })),
    [c.error && el("div", { class: "warn", text: `${S.openFailed}: ${errText(c.error)}` })], false,
    !c.session && el("div", { class: "note", text: S.officeHelp }),
    wait && el("div", { class: "wait", text: wait }),
    running && el("div", { class: "btns" },
      el("button", { class: "b", text: S.interrupt, onclick: () => act(`/office-agent/interrupt`) }),
      el("button", { class: "b", text: S.ctrlc, onclick: () => act(`/office-agent/ctrl-c`) }),
      confirmBtn(S.terminate, () => act(`/office-agent/terminate`))));
}
function renderLaunch(c, running) {
  const id = encodeURIComponent(c.agentId);
  const def = LAUNCH_CLIS.includes(c.defaultCli) ? c.defaultCli : "claude";
  const pick = launchPick.get(c.agentId) || def;
  const off = !running || busyShell(c);
  const sel = el("select", { class: "launch-cli", "aria-label": S.launchCli, disabled: off, onchange: (e) => { launchPick.set(c.agentId, e.target.value); refreshMsg(); } },
    ...LAUNCH_CLIS.map((v) => el("option", { value: v, text: CLI_NAMES[v], selected: pick === v })));
  return el("span", { class: "launch" }, sel,
    el("button", { class: "b", disabled: off, text: S.launch, onclick: () => act(`/agents/${id}/launch`, { cli: launchPick.get(c.agentId) || def }) }));
}
function renderHead(c) {
  if (c.office) return renderOfficeHead(c);
  const [cls] = phaseOf(c);
  const running = c.session && c.session.state === "running";
  const id = encodeURIComponent(c.agentId);
  const wait = cls === "human" ? waitingMessage(c) : null;
  // 끊긴 머신의 캐릭터는 조작 단추를 감춘다(눌러도 그 머신에 닿지 않는다).
  const online = !c.remote || !!(c.machine && c.machine.online);
  return headCard(c, "card",
    el("div", { class: "grow" }, el("div", { class: "name" }, c.name, anyMachineTag(c), memoChip(c)), placeLine(c, placeOf(c), true)),
    [], online,
    goalOf(c) && el("div", { class: "goal", text: goalOf(c) }),
    workBox(c),
    wait && el("div", { class: "wait", text: wait }),
    c.remote && el("div", { class: "note", text: !online ? S.remoteOffNote(c.machine ? c.machine.name : "") : S.remoteNote(c.machine ? c.machine.name : "") }),
    online && el("div", { class: "btns" },
      el("button", { class: "b", disabled: !running, text: S.interrupt, onclick: () => act(`/agents/${id}/interrupt`) }),
      el("button", { class: "b", disabled: !running, text: S.ctrlc, onclick: () => act(`/agents/${id}/ctrl-c`) }),
      renderLaunch(c, running)),
    online && el("div", { class: "btns" },
      el("button", { class: "b", type: "button", text: S.restart, onclick: () => confirmRestart({
        agentId: running ? c.agentId : null,
        title: S.restartConfirmTitle,
        body: S.restartConfirmBody(c.name),
        warning: running ? S.restartConfirmWarn : null,
        confirmLabel: S.restart,
        onConfirm: () => act(`/agents/${id}/restart`),
      }) }),
      el("button", { class: "b", type: "button", text: S.resume, onclick: () => confirmRestart({
        agentId: running ? c.agentId : null,
        title: S.resumeConfirmTitle,
        body: S.resumeConfirmBody(c.name),
        warning: running ? S.restartConfirmWarn : null,
        confirmLabel: S.resume,
        onConfirm: () => act(`/agents/${id}/resume`),
      }) }),
      running && confirmBtn(S.terminate, () => act(`/agents/${id}/terminate`))));
}

// ── 지금 상태(생각 중·멈춤) ──
function runningTool(agentId) {
  const log = logs.get(agentId);
  if (!log || !log.items) return null;
  for (let i = log.items.length - 1; i >= 0; i--) {
    const it = log.items[i];
    if (it.sidechain || it.kind === "image") continue;
    return it.kind === "tool_use" && it.toolName ? it.toolName : null;
  }
  return null;
}
function liveOf(c) {
  if (!c.session || c.session.state !== "running") return { kind: "off" };
  if (phaseOf(c)[0] === "human") return { kind: "human" };
  const p = c.turn && c.turn.phase;
  if (p === "idle") return { kind: "idle" };
  if (p === "ended") return { kind: "off" };
  if (p !== "working") return null;
  const now = nowMs();
  const elapsed = Math.max(0, now - (c.turn.since || c.turn.at || now));
  const out = outputAt[c.agentId];
  const silent = out ? Math.max(0, now - out) : elapsed;
  if (silent >= STALL_MS) return { kind: "stalled", elapsed, silent };
  return { kind: "thinking", elapsed };
}
function fmtDur(ms) {
  const s = Math.floor(ms / 1000);
  return s >= 60 ? S.live.minSec(Math.floor(s / 60), s % 60) : S.live.sec(s);
}
function renderLive(c) {
  const box = el("div", { id: "live", class: "live", role: "status" });
  fillLive(box, c);
  return box;
}
function fillLive(box, c) {
  const live = c && liveOf(c);
  const log = c && logs.get(c.agentId);
  if (!live || !log || !log.attached) { box.className = "live"; box.dataset.key = ""; box.replaceChildren(); return; }
  const tool = live.kind === "thinking" ? runningTool(c.agentId) : null;
  const text = live.kind === "thinking" ? (tool ? S.live.tool(tool, fmtDur(live.elapsed)) : S.live.thinking(fmtDur(live.elapsed)))
    : live.kind === "stalled" ? S.live.stalled(fmtDur(live.silent)) : S.live[live.kind];
  const key = live.kind + "|" + text;
  if (box.dataset.key === key) return;
  const moving = live.kind === "thinking";
  if (box.dataset.kind !== live.kind || !box.firstChild) {
    box.replaceChildren(moving ? el("span", { class: "live-dots", "aria-hidden": "true" }, el("i"), el("i"), el("i")) : el("span", { class: "live-mark", "aria-hidden": "true" }), el("span"));
  }
  box.className = "live " + live.kind;
  box.dataset.kind = live.kind;
  box.dataset.key = key;
  box.lastChild.textContent = text;
}
function costText(c) {
  const u = c && c.label && c.label.usage;
  if (!u || !c.session || c.session.sessionId !== u.sessionId) return "";
  return S.cost(u.tokens, u.cost, u.turns);
}
function sessionModelOf(c) {
  const model = c?.label?.model;
  if (!model || c.session?.state !== "running" || c.session.sessionId !== model.sessionId || c.atPrompt === true) return "";
  return model.name;
}
function fillSessionMeta(box, c) {
  const model = sessionModelOf(c);
  const cost = costText(c);
  const context = cost && c.label.usage.context;
  const key = JSON.stringify([model, cost, context]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(...[
    model && el("span", { id: "session-model", class: "session-model", title: S.sessionModelHint, text: S.sessionModel(model) }),
    cost && el("span", { id: "cost", class: "cost", title: S.costHint, text: cost }),
    context && el("span", { id: "session-context", class: "cost", text: S.contextUsage(context) }),
  ].filter(Boolean));
}
function renderSessionMeta(c) {
  const box = el("div", { id: "session-meta", class: "session-meta" });
  fillSessionMeta(box, c);
  return box;
}
function fmtAgo(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return S.ago.now;
  if (m < 60) return S.ago.min(m);
  const h = Math.floor(m / 60);
  return h < 24 ? S.ago.hour(h) : S.ago.day(Math.floor(h / 24));
}
// ── 마지막 입출력 시각(로그 바로 위) ──
function fillLastIo(box, c) {
  const log = c && logs.get(c.agentId);
  const at = log && log.attached && log.lastAt;
  const text = at ? S.lastIo(fmtTime(at), fmtAgo(nowMs() - at)) : "";
  if (box.dataset.key === text) return;
  box.dataset.key = text;
  box.textContent = text;
}
function renderLastIo(c, inPane = false) {
  const box = el("div", inPane ? { class: "last-io", title: S.lastIoHint, "data-agent": c.agentId } : { id: "last-io", class: "last-io", title: S.lastIoHint });
  fillLastIo(box, c);
  return box;
}
function refreshLive() {
  const box = document.getElementById("live");
  if (box) fillLive(box, currentChar());
  const lastIo = document.getElementById("last-io");
  if (lastIo) fillLastIo(lastIo, currentChar());
  for (const box of document.querySelectorAll("#panes .last-io[data-agent]")) fillLastIo(box, charOf(box.dataset.agent));
  for (const live of document.querySelectorAll("#panes .live[data-agent]")) fillLive(live, charOf(live.dataset.agent));
  refreshResetCountdowns();
}
setInterval(refreshLive, 1000);

// ── 직접 입력과 보낼 대기열 ──
const msgDrafts = new Map();
function msgDraftOf(agentId) {
  let d = msgDrafts.get(agentId);
  if (!d) { d = { text: "", sending: false, pasting: 0 }; msgDrafts.set(agentId, d); }
  return d;
}
function queueOf(c) { return (c.queue && c.queue.items) || []; }
function willQueue(c) {
  const p = c.turn && c.turn.phase;
  const steer = !!(c.queue && c.queue.steer);
  return (p === "working" && !steer) || p === "needs-human" || !!(c.asks && c.asks.length) || queueOf(c).length > 0;
}
function renderMsgForm(c) {
  const d = msgDraftOf(c.agentId);
  return el("div", { class: "card msgform", id: "msgform" },
    el("h3", { text: S.message }),
    el("textarea", { id: "msgtext", placeholder: S.messagePh, oninput: (e) => { d.text = e.target.value; }, onpaste: (e) => pasteIntoMsg(e, c) }, d.text),
    renderMsgActions(c),
    renderQueue(c),
    el("div", { class: "note", text: S.messageHelp + " " + S.pasteHint }));
}
// 직접 입력칸에 그림 붙여 넣기: 파일 보내기로 그 캐릭터에게 보내고(받은 파일/<캐릭터>/), 자리 표시를 받은 곳 경로로 바꾼다.
// 글이 함께 있으면(표 복사 등) 글 붙여 넣기로 둔다.
let pasteSeq = 0;
function pasteIntoMsg(e, c) {
  const cd = e.clipboardData;
  if (!cd || (cd.getData("text/plain") || "").trim()) return;
  const images = [...cd.items].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
  if (!images.length || !window.Dash.files) return;
  e.preventDefault();
  const box = e.target, agentId = c.agentId, d = msgDraftOf(agentId);
  const tokens = images.map(() => S.pastePending(++pasteSeq));
  const at = box.selectionStart ?? box.value.length, end = box.selectionEnd ?? at;
  box.value = box.value.slice(0, at) + tokens.join(" ") + box.value.slice(end);
  box.selectionStart = box.selectionEnd = at + tokens.join(" ").length;
  d.text = box.value;
  d.pasting++;
  const put = (fill) => {
    let text = d.text;
    tokens.forEach((tok, i) => { text = text.includes(tok) ? text.replace(tok, fill(i)) : text; });
    d.text = text;
    const cur = currentChar(), area = document.getElementById("msgtext");
    if (area && cur && cur.agentId === agentId) area.value = text;
  };
  window.Dash.files.pasteImages(c, images)
    .then((saved) => {
      put((i) => quotePath(saved[i] || saved[saved.length - 1]));
      toast(S.pasteDone);
    })
    .catch((err) => { put(() => ""); toast(S.pasteFailed(err.message)); })
    .finally(() => { d.pasting--; });
}
function quotePath(p) { return /\s/.test(p) ? `"${p}"` : p; }
function launchCliFor(c) {
  if (c.office || !c.session || c.session.state !== "running" || c.cli || c.atPrompt !== true) return null;
  const def = LAUNCH_CLIS.includes(c.defaultCli) && c.defaultCli !== "opencode" ? c.defaultCli : "claude";
  const pick = launchPick.get(c.agentId);
  return pick && pick !== "opencode" ? pick : def;
}
function renderMsgActions(c) {
  const d = msgDraftOf(c.agentId);
  const running = !!(c.session && c.session.state === "running");
  const launch = launchCliFor(c);
  const queue = !launch && willQueue(c);
  const text = launch ? (d.sending ? S.launchSending : S.launchSend(CLI_NAMES[launch] || launch)) : queue ? S.queueBtn : S.send;
  // 작업 중이면 대기열을 건너뛰고 턴을 끊어 바로 보낼 수 있다(답을 기다리는 중이면 글이 대화상자로 들어가 막는다).
  const now = running && !launch && !c.office && c.turn && c.turn.phase === "working" && !(c.asks && c.asks.length);
  return el("div", { id: "msgact", class: "btns", "data-key": JSON.stringify([running, queue, launch, d.sending, now]) },
    el("button", { class: "b primary", disabled: !running || d.sending, text, onclick: () => sendMessage(c.agentId) }),
    now && el("button", { class: "b", disabled: d.sending, text: S.sendNow, onclick: () => sendMessage(c.agentId, true) }));
}
async function sendMessage(agentId, now = false) {
  const d = msgDraftOf(agentId);
  if (d.sending) return;
  if (d.pasting > 0) { toast(S.pasteWait); return; }
  if (!d.text.trim()) { toast(errText("empty")); return; }
  const c = currentChar();
  const cli = !now && c && c.agentId === agentId ? launchCliFor(c) : null;
  d.sending = true; refreshMsg();
  try {
    const r = await api(`/agents/${encodeURIComponent(agentId)}/message`, { method: "POST", body: { text: d.text, ...(cli ? { cli } : {}), ...(now ? { now: true } : {}) } });
    toast(now ? S.sentNow : r && r.outcome === "queued" ? S.queued : r && r.outcome === "launched" ? S.launchedSend : S.done);
    d.text = "";
    const box = document.getElementById("msgtext");
    if (box) box.value = "";
    charsRev = null; setTimeout(refreshNow, 300);
  } catch (e) { toast(e.message); }
  finally { d.sending = false; refreshMsg(); }
}
function renderQueue(c) {
  const items = queueOf(c);
  const error = c.queue && c.queue.error;
  const box = el("div", { class: "queue", id: "queue", "data-key": JSON.stringify([items.map((m) => m.id), error || ""]) });
  if (items.length) box.append(el("div", { class: "q-title", text: S.queueTitle(items.length) }));
  items.forEach((m, i) => box.append(el("div", { class: "q-item" },
    el("span", { class: "q-n", text: String(i + 1) }),
    el("span", { class: "q-text", title: m.text, text: firstLine(m.text, 200) }),
    el("button", { class: "b", type: "button", text: S.queueCancel, onclick: () => cancelQueued(c, m.id) }))));
  if (error) box.append(el("div", { class: "q-err", text: errText(error) }));
  return box;
}
async function cancelQueued(c, id) {
  const path = c.office ? "/office-agent/queue-cancel" : `/agents/${encodeURIComponent(c.agentId)}/queue-cancel`;
  try { await api(path, { method: "POST", body: { id } }); toast(S.queueRemoved); }
  catch (e) { toast(e.message); }
  charsRev = null; setTimeout(refreshNow, 200);
}
function refreshMsg() {
  const c = currentChar();
  if (!c) return;
  for (const [id, make] of [["queue", renderQueue], ["msgact", renderMsgActions]]) {
    const box = document.getElementById(id);
    if (!box || (id === "msgact" && c.office)) continue;
    const next = make(c);
    if (next.dataset.key !== box.dataset.key) box.replaceWith(next);
  }
}

// ── 캐릭터에게 보낸 업무 (클릭하면 업무 탭 상세로 이동) ──
// 다른 머신 캐릭터는 그 머신 보드에서 찾는다(담당 id는 받을 때 `기기id:` 원격 id로 바꿔 둔다).
function sentOf(c) {
  const agentId = c.agentId;
  const open = (boardData(boardOfChar(c)) || {}).open || [];
  return open.filter((t) => t.assigneeAgentId === agentId && !t.plan && (t.status === "in_progress" || t.status === "review"))
    .sort((a, b) => (a.status === "review" ? 0 : 1) - (b.status === "review" ? 0 : 1) || (b.updatedAt || 0) - (a.updatedAt || 0));
}
const doneBusy = new Set();
function renderSent(c) {
  const rows = sentOf(c);
  const board = boardOfChar(c);
  const box = el("div", { id: "sent", "data-key": JSON.stringify([rows.map((t) => [t.id, t.status, t.title]), [...doneBusy]]) });
  if (!rows.length) return box;
  box.append(el("div", { class: "card" }, el("h3", { text: S.sentTasks, style: "font-size:14px;margin:0 0 4px" }),
    ...rows.map((t) => el("div", { class: "row sent-row clickable", onclick: () => openTask(t.id, board) },
      el("div", { class: "grow" }, el("div", { text: t.title || firstLine(t.body, 60) }), el("div", { class: "sub", text: fmtTime(t.updatedAt) })),
      el("span", { class: "chip " + (t.status === "review" ? "idle" : "working"), text: S.taskState[t.status] || t.status }),
      el("button", { class: "b" + (t.status === "review" ? " primary" : ""), disabled: doneBusy.has(t.id), text: S.markDone, onclick: (e) => { e.stopPropagation(); markDone(t.id, board); } })))));
  return box;
}
async function markDone(id, board) {
  if (doneBusy.has(id)) return;
  doneBusy.add(id); refreshSent();
  try {
    await api(`/tasks/${encodeURIComponent(id)}/done${boardQs(board)}`, { method: "POST", body: {} });
    toast(S.markedDone);
    const b = boards.get(board);
    if (b) { b.data = { ...b.data, open: b.data.open.filter((t) => t.id !== id) }; b.rev = null; }
  } catch (e) { toast(e.message); }
  finally { doneBusy.delete(id); refreshSent(); setTimeout(refreshNow, 400); }
}
function refreshSent() {
  const c = currentChar();
  const box = document.getElementById("sent");
  if (!c || c.office || !box) return;
  const next = renderSent(c);
  if (next.dataset.key !== box.dataset.key) box.replaceWith(next);
}

// ── 캐릭터별 업무 보내기 ──
// 이 머신 캐릭터는 저장소(등록부 · 저장소 없음)와 시작 방식(기본값 따름 · 워크트리 · 저장소에서 바로)을 고른다. 처음 값은 그 캐릭터의
// 지금 세션 저장소(없으면 저장소 없음)와 기본값 따름. 다른 머신 캐릭터는 그 머신 등록부를 모르므로 고르지 않는다(앱처럼 그 머신이 정한다).
const drafts = new Map();
function draftOf(c) {
  let d = drafts.get(c.agentId);
  if (!d) { d = { title: "", body: "", cli: c.cli || c.defaultCli || "claude", repoId: undefined, worktree: "", needRestart: false, sending: false, open: false }; drafts.set(c.agentId, d); }
  return d;
}
let taskRepoFetch = "";
/**
 * 이 머신 저장소 등록부(위층부터). 아직 없으면 불러오고 다 오면 업무 보내기 칸을 다시 그린다. null이면 불러오는 중,
 * undefined면 고를 수 없음(저장소 탭 스크립트가 없거나 불러오지 못함 — 예전처럼 지금 세션 저장소로 보낸다).
 */
function taskRepos() {
  const R = window.Dash && window.Dash.repos;
  if (!R || !R.summary) return undefined;
  const sum = window.Dash.repos.summary();
  if (sum) return [...(sum.repos || [])].sort((a, b) => (b.order || 0) - (a.order || 0));
  if (taskRepoFetch === "failed" || !window.Dash.repos.ensure) return undefined;
  if (!taskRepoFetch) {
    taskRepoFetch = "loading";
    Promise.resolve(window.Dash.repos.ensure()).catch(() => {}).finally(() => {
      taskRepoFetch = window.Dash.repos.summary() ? "" : "failed";
      const c = currentChar();
      if (c && !c.office) redrawTaskForm(c);
    });
  }
  return null;
}
/** 업무 보내기 칸을 다시 그린다(펼침·쓴 글은 그대로). */
function redrawTaskForm(c) {
  const form = document.getElementById("taskform");
  if (!form) return;
  draftOf(c).open = form.open;
  form.replaceWith(renderTaskForm(c));
}
/** 고른 저장소 id(""는 저장소 없음). 처음에는 지금 세션 저장소가 등록부에 있으면 그것. */
function taskRepoChoice(c, d, reg) {
  if (d.repoId !== undefined) return reg.some((r) => r.id === d.repoId) ? d.repoId : "";
  const id = c.repo && c.repo.id;
  return id && reg.some((r) => r.id === id) ? id : "";
}
function taskRepoFields(c, d) {
  const reg = taskRepos();
  if (reg === undefined) return [];
  if (!reg) return [el("div", { class: "sub", style: "margin-top:6px", text: S.taskRepoLoading })];
  const choice = taskRepoChoice(c, d, reg);
  const twin = (r) => reg.some((o) => o.id !== r.id && (o.key === r.key || o.name === r.name));
  const label = (r) => [r.note ? `${r.name} — ${r.note}` : r.name, twin(r) && r.path].filter(Boolean).join(" · ");
  const repoSel = el("select", { id: "tf-repo", onchange: (e) => { d.repoId = e.target.value; redrawTaskForm(c); } },
    ...reg.map((r) => el("option", { value: r.id, text: label(r), selected: choice === r.id })),
    el("option", { value: "", text: S.taskRepoNone, selected: choice === "" }));
  const out = [el("div", { class: "row", style: "margin-top:6px" }, el("label", { class: "sub", for: "tf-repo", text: S.taskRepo }), el("div", { class: "grow" }, repoSel))];
  const entry = reg.find((r) => r.id === choice);
  if (entry && !entry.folder) {
    const sum = window.Dash.repos.summary();
    const follow = typeof entry.worktree === "boolean" ? entry.worktree : !sum || sum.worktreeDefault !== false;
    out.push(el("div", { class: "row", style: "margin-top:6px" }, el("label", { class: "sub", for: "tf-worktree", text: S.taskWt }),
      el("div", { class: "grow" }, el("select", { id: "tf-worktree", title: S.taskWtHint, onchange: (e) => { d.worktree = e.target.value; } },
        el("option", { value: "", text: S.taskWtFollow(follow ? S.taskWtOn : S.taskWtOff), selected: d.worktree === "" }),
        el("option", { value: "on", text: S.taskWtOn, selected: d.worktree === "on" }),
        el("option", { value: "off", text: S.taskWtOff, selected: d.worktree === "off" })))));
  }
  return out;
}
/** 보낼 업무 저장소 값: 고른 등록부 항목(+시작 방식) 또는 저장소 없음. 다른 머신 캐릭터는 넘기지 않는다. */
function taskRepoValue(c, d) {
  if (c.remote) return undefined;
  const reg = taskRepos();
  if (!reg) return c.repo && c.repo.id ? { key: c.repo.key, repoId: c.repo.id } : undefined;
  const entry = reg.find((r) => r.id === taskRepoChoice(c, d, reg));
  if (!entry) return { none: true };
  return { key: entry.key, repoId: entry.id, ...(!entry.folder && d.worktree ? { worktree: d.worktree === "on" } : {}) };
}
function renderTaskForm(c) {
  const d = draftOf(c);
  const cli = el("select", { onchange: (e) => { d.cli = e.target.value; } },
    ...["claude", "codex", "agy", "kilo", "pi"].map((v) => el("option", { value: v, text: CLI_NAMES[v] || v, selected: d.cli === v })));
  return el("details", { class: "card taskform", id: "taskform", open: d.open, ontoggle: (e) => {
    d.open = e.currentTarget.open;
    if (d.open) e.currentTarget.querySelector(".term-prev")?._load?.();
  } },
    el("summary", null, S.sendTask, el("span", { class: "sub", text: S.taskHelp })),
    el("input", { value: d.title, style: "margin-top:8px", placeholder: S.titlePh, oninput: (e) => { d.title = e.target.value; } }),
    el("textarea", { placeholder: S.bodyPh, style: "margin-top:6px", oninput: (e) => { d.body = e.target.value; } }, d.body),
    ...(c.remote ? [] : taskRepoFields(c, d)),
    el("div", { class: "row", style: "margin-top:6px" }, el("label", { class: "sub", text: S.cli }), el("div", { style: "width:130px" }, cli)),
    renderTaskActions(c));
}
function renderTaskActions(c) {
  const d = draftOf(c);
  const restart = d.needRestart || busyShell(c);
  const what = c.cli ? S.cliRunning(CLI_NAMES[c.cli] || c.cli) : busyShell(c) ? S.cliBusy : S.restartNeeded;
  const key = JSON.stringify([restart, what, d.sending]);
  const submit = async () => {
    if (d.sending) return;
    if (!d.title.trim() && !d.body.trim()) { toast(errText("empty")); return; }
    d.sending = true; refreshTaskActions();
    try {
      // 다른 머신 캐릭터면 그 머신 보드에 만들고 그 머신이 보낸다(담당 `기기id:` 원격 id는 호스트가 그 머신 id로 바꾼다).
      const repo = taskRepoValue(c, d);
      await api("/tasks" + boardQs(boardOfChar(c)), { method: "POST", body: { title: d.title, body: d.body, assigneeAgentId: c.agentId, cli: d.cli, send: true, restart, ...(repo ? { repo } : {}) } });
      toast(S.done);
      drafts.delete(c.agentId);
      invalidateBoard(boardOfChar(c));
      const form = document.getElementById("taskform");
      if (form) form.replaceWith(renderTaskForm(c));
      setTimeout(refreshNow, 400);
    } catch (e) {
      if (e.code === "restart-required") d.needRestart = true;
      toast(e.message);
    } finally { d.sending = false; refreshTaskActions(); }
  };
  return el("div", { id: "taskact", "data-key": key },
    restart && el("div", { class: "warn", text: "⚠ " + S.restartWarn(what) }),
    restart && termPreview(c.agentId, { lazy: !d.open }),
    el("div", { class: "btns" }, restart
      ? confirmBtn(S.restartSend, submit, "b danger")
      : el("button", { class: "b primary", disabled: d.sending, text: S.send, onclick: submit })));
}
function refreshTaskActions() {
  const c = currentChar();
  const box = document.getElementById("taskact");
  if (!c || !box) return;
  const next = c.office ? renderOfficeActions(c) : renderTaskActions(c);
  if (next.dataset.key !== box.dataset.key) box.replaceWith(next);
}

// ── 일반 에이전트 지시 ──
const officeDraft = { text: "", cwd: null, cli: "claude", sending: false };
function tildePath(p) { return homeDir && p.startsWith(homeDir) ? "~" + p.slice(homeDir.length) : p; }
function officeMode(c) {
  const running = c.session && c.session.state === "running";
  if (c.opening) return "opening";
  if (!running) return "new";
  if (!c.cli) return c.atPrompt === true ? "new" : c.atPrompt === false ? "shell-busy" : "new";
  const p = c.turn && c.turn.phase;
  if (p === "idle") return "follow";
  if (p === "needs-human") return "human";
  return "working";
}
function renderOfficeForm(c) {
  const d = officeDraft;
  if (d.cwd == null || !folders.includes(d.cwd)) d.cwd = folders.includes(c.cwd) ? c.cwd : (folders[0] || "");
  const folder = el("select", { onchange: (e) => { d.cwd = e.target.value; } },
    ...folders.map((f) => el("option", { value: f, text: f === homeDir ? `~ (${S.home})` : tildePath(f), selected: d.cwd === f })));
  const cli = el("select", { onchange: (e) => { d.cli = e.target.value; } },
    ...["claude", "codex"].map((v) => el("option", { value: v, text: CLI_NAMES[v], selected: d.cli === v })));
  return el("div", { class: "card taskform", id: "taskform" },
    el("h3", { text: S.instruct }),
    el("textarea", { placeholder: S.instructPh, oninput: (e) => { d.text = e.target.value; } }, d.text),
    el("label", { class: "f", text: S.folder }), folder,
    el("div", { class: "row", style: "margin-top:6px" }, el("label", { class: "sub", text: S.cli }), el("div", { style: "width:130px" }, cli)),
    renderOfficeActions(c),
    renderQueue(c));
}
function renderOfficeActions(c) {
  const d = officeDraft;
  const mode = officeMode(c);
  const steer = !!(c.queue && c.queue.steer);
  const hasQueue = queueOf(c).length > 0;
  const key = JSON.stringify([mode, d.sending, hasQueue, steer]);
  const submit = (restart) => async () => {
    if (d.sending) return;
    if (!d.text.trim()) { toast(errText("empty")); return; }
    d.sending = true; refreshTaskActions();
    try {
      const r = await api("/office-agent", { method: "POST", body: { text: d.text, cwd: d.cwd || null, cli: d.cli, restart } });
      toast(r && r.outcome === "queued" ? S.queued : S.done);
      charsRev = null;
      d.text = "";
      const form = document.getElementById("taskform");
      if (form) form.replaceWith(renderOfficeForm(c));
      setTimeout(refreshNow, 400);
    } catch (e) { toast(e.message); }
    finally { d.sending = false; refreshTaskActions(); }
  };
  const restartBtn = el("button", { class: "b danger", type: "button", disabled: d.sending, text: S.newSession, onclick: () => {
    if (d.sending) return;
    if (!d.text.trim()) { toast(errText("empty")); return; }
    confirmRestart({
      agentId: OFFICE,
      title: S.officeRestartTitle,
      body: S.newWarn,
      confirmLabel: S.newSession,
      onConfirm: submit(true),
    });
  } });
  const note = { working: steer && !hasQueue ? S.officeWorkingSteer : S.officeWorking, human: S.officeHuman, "shell-busy": S.officeShellBusy }[mode];
  let row;
  if (mode === "opening") row = [el("button", { class: "b primary", disabled: true, text: S.opening })];
  else if (mode === "new") row = [el("button", { class: "b primary", disabled: d.sending, text: S.send, onclick: submit(false) })];
  else if (mode === "follow") row = [el("button", { class: "b primary", disabled: d.sending, text: hasQueue ? S.queueBtn : S.followUp, onclick: submit(false) }), restartBtn];
  else if (mode === "working") row = [el("button", { class: "b primary", disabled: d.sending, text: steer && !hasQueue ? S.send : S.queueBtn, onclick: submit(false) }), restartBtn];
  else if (mode === "human") row = [el("button", { class: "b primary", disabled: d.sending, text: S.queueBtn, onclick: submit(false) }), restartBtn];
  else row = [restartBtn];
  return el("div", { id: "taskact", "data-key": key },
    note && el("div", { class: "note", text: note }),
    mode !== "new" && mode !== "opening" && el("div", { class: "warn", text: "⚠ " + S.newWarn }),
    el("div", { class: "btns" }, ...row));
}

function firstLine(text, max = 90) {
  const line = (text || "").split("\n").find((l) => l.trim()) || "";
  return line.length > max ? line.slice(0, max) + "…" : line;
}
function renderLog(agentId, id = "log") {
  const box = el("div", { class: "log", id });
  box._agent = agentId;
  const log = logs.get(agentId);
  if (!log || !log.full) { box.append(el("div", { class: "empty", text: "…" })); return box; }
  box.dataset.last = String(log.last);
  if (!log.attached) { box.append(el("div", { class: "empty", text: S.noLog })); return box; }
  if (!log.items.length) { box.append(el("div", { class: "empty", text: S.noItems })); return box; }
  for (const it of log.items) placeItem(box, it);
  return box;
}
function placeItem(box, it) {
  const st = box._st || (box._st = { pending: [], last: null });
  const side = !!it.sidechain;
  if (it.kind === "image") {
    const top = box.firstElementChild;
    if (top && top._side === side && top._joins) { top.append(renderItem(it, box._agent)); return; }
  }
  if (it.kind === "tool_result") {
    const i = st.pending.findIndex((p) => p.side === side);
    const host = i >= 0 ? st.pending.splice(i, 1)[0].el : st.last && st.last.side === side ? st.last.el : null;
    if (host && host.parentNode === box) { host.append(renderItem(it, box._agent)); return; }
  }
  const blk = el("div", { class: "blk" }, renderItem(it, box._agent));
  blk._side = side;
  blk._joins = it.kind !== "text" || it.role === "user";
  box.prepend(blk);
  if (it.kind === "text") {
    st.pending = st.pending.filter((p) => p.side !== side);
    if (st.last && st.last.side === side) st.last = null;
  } else if (it.kind === "tool_use" && it.toolName) {
    st.pending.push({ el: blk, side });
    st.last = { el: blk, side };
  }
}
function messageBody(text) {
  const parts = [];
  let start = 0;
  let fence = "";
  function prose(end) {
    const paragraph = text.slice(start, end);
    if (paragraph.trim()) parts.push(el("div", { class: "msg-text" }, linkify(paragraph)));
  }
  for (const line of text.matchAll(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)(?:\r?\n|$)/gm)) {
    const [, marker, info] = line;
    if (fence) {
      if (marker[0] !== fence[0] || marker.length < fence.length || info.trim()) continue;
      parts.push(textBlock(text.slice(start, line.index)));
      fence = "";
    } else {
      if (marker[0] === "`" && info.includes("`")) continue;
      prose(line.index);
      fence = marker;
    }
    start = line.index + line[0].length;
  }
  if (fence) parts.push(textBlock(text.slice(start)));
  else prose(text.length);
  return parts;
}
async function copyImage(img) {
  if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    try {
      const png = img.decode().then(() => new Promise((resolve, reject) => {
        const canvas = el("canvas", { width: img.naturalWidth, height: img.naturalHeight });
        canvas.getContext("2d").drawImage(img, 0, 0);
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error()), "image/png");
      }));
      await Promise.all([png, navigator.clipboard.write([new ClipboardItem({ "image/png": png })])]);
      return toast(S.copied);
    } catch (_) {}
  }
  toast(S.imageCopyHelp);
}
function imageActions(img, url, name) {
  return el("div", { class: "content-actions", onclick: (e) => e.stopPropagation() },
    el("button", { class: "b", type: "button", text: S.copyImage, onclick: () => copyImage(img) }),
    downloadButton(S.downloadImage, url, name, S.imageGone));
}
const MEDIA_EXTENSIONS = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
  "image/bmp": "bmp", "image/x-icon": "ico", "image/avif": "avif", "image/svg+xml": "svg",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/ogg": "ogv",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/aac": "aac", "audio/flac": "flac",
  "application/pdf": "pdf",
};
function mediaKindOf(mediaType) {
  if (!mediaType) return "image";
  if (mediaType.startsWith("video/")) return "video";
  if (mediaType.startsWith("audio/")) return "audio";
  if (mediaType === "application/pdf") return "pdf";
  return "image";
}
function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
function markdownBody(html) {
  const box = el("div", { class: "md" });
  box.innerHTML = html;
  for (const pre of box.querySelectorAll("pre")) {
    const code = pre.textContent;
    const block = el("div", { class: "text-block" });
    pre.replaceWith(block);
    block.append(el("pre", { text: code }), code && el("div", { class: "content-actions" }, copyButton(code)));
  }
  for (const table of box.querySelectorAll("table")) {
    const wrap = el("div", { class: "tablewrap" });
    table.replaceWith(wrap);
    wrap.append(table);
  }
  linkifyTree(box);
  return box;
}
// 사람 쪽 말에 섞인 CLI 감싸기 태그(서버 `webdash/wrapped.rs`가 나눈 조각)를 카드로.
const TAG_ICON = { pasted_content: "📋", command: "⌘", "bash-input": "$", "task-notification": "🔔", "agent-message": "📨",
  "system-reminder": "ℹ️", "compact-summary": "🗜", "local-command-stdout": "↳", "local-command-stderr": "↳", "bash-stdout": "↳", "bash-stderr": "↳" };
const TAG_OPEN_LINES = { pasted_content: 6, "local-command-stdout": 6, "local-command-stderr": 6, "bash-stdout": 6, "bash-stderr": 6 };
const TASK_STATUS_CHIP = { completed: "idle", failed: "bad", killed: "bad", stopped: "off", running: "working" };
function fieldOf(p, key) { const f = (p.fields || []).find(([k]) => k === key); return f ? f[1] : ""; }
function commandLine(p) {
  if (p.tag === "bash-input") return "$ " + (p.body || "");
  return [fieldOf(p, "name") || "/" + fieldOf(p, "message"), fieldOf(p, "args")].filter(Boolean).join(" ");
}
function tagHint(p) {
  const hint = fieldOf(p, "summary") || firstLine(p.body || (p.fields || []).map(([, v]) => v).join(" "), 120);
  return p.html ? hint.replace(/^#{1,6}\s+/, "") : hint;
}
function partsBrief(it) {
  const said = !it.notice && it.parts.find((p) => p.type === "text");
  if (said) return "👤 " + firstLine(said.text, 200);
  const p = it.parts.find((q) => q.type === "tag");
  if (p.tag === "command" || p.tag === "bash-input") return "👤 " + commandLine(p);
  return [(TAG_ICON[p.tag] || "🏷") + " " + (S.tag[p.tag] || p.tag), tagHint(p)].filter(Boolean).join(" · ");
}
function tagCard(p) {
  if (p.tag === "command" || p.tag === "bash-input") return el("div", { class: "tagcmd" }, el("code", { text: commandLine(p) }));
  const body = p.body || "";
  const lines = body ? body.split("\n").length : 0;
  const status = fieldOf(p, "status");
  const hint = p.tag === "pasted_content" ? `${lines}${L === "ko" ? "" : " "}${S.lines} · ${firstLine(body, 80)}` : tagHint(p);
  const fields = (p.fields || []).filter(([k]) => k !== "summary" && k !== "status");
  const open = lines > 0 && lines <= (TAG_OPEN_LINES[p.tag] || 0);
  return el("details", { class: "tagcard", "data-tag": p.tag, open },
    el("summary", null, el("span", { class: "tagname", text: (TAG_ICON[p.tag] || "🏷") + " " + (S.tag[p.tag] || p.tag) }),
      hint && el("span", { class: "taghint", text: hint }),
      status && el("span", { class: "chip " + (TASK_STATUS_CHIP[status] || "off"), text: S.taskStatus[status] || status })),
    fields.length > 0 && el("div", { class: "tagfields" }, fields.map(([k, v]) =>
      el("div", { class: "tagfield" }, el("span", { class: "k", text: k }), el("span", { class: "v" }, linkify(v))))),
    p.html ? markdownBody(p.html) : body && el("div", { class: "msg-text" }, linkify(body)),
    (lines > 1 || body.length > 80) && el("div", { class: "content-actions" }, copyButton(body)));
}
function tagParts(parts) {
  return parts.flatMap((p) => p.type === "text" ? messageBody(p.text) : [tagCard(p)]);
}
function speakerAvatar(role, agentId) {
  if (role === "user") return el("div", { class: "msgav", "aria-hidden": "true" }, "👤");
  const c = charOf(agentId);
  if (!c || c.office) return el("div", { class: "msgav", "aria-hidden": "true" }, "🤖");
  const initial = () => el("div", { class: "msgav", "aria-hidden": "true" }, (c.name || "?").slice(0, 1));
  if (!c.portrait) return initial();
  const img = el("img", { class: "msgav", alt: "", src: `/api/portrait/${encodeURIComponent(c.agentId)}?v=${c.portrait}` });
  img.onerror = () => img.replaceWith(initial());
  return img;
}
function renderMedia(media, agent, role, side, fileName) {
  const kind = mediaKindOf(media.mediaType);
  const source = () => media.source && el("div", { class: "imgsrc", text: media.source });
  const url = `/api/image/${agent}/${encodeURIComponent(media.id)}`;
  const ext = MEDIA_EXTENSIONS[media.mediaType] || "bin";
  const name = fileName || `${kind === "pdf" ? "document" : kind}-${media.id}.${ext}`;
  if (kind === "video") {
    const vid = el("video", { class: "shot-video" + side, controls: true, preload: "metadata", playsInline: true, src: url });
    const expand = el("button", { class: "b", type: "button", text: S.viewMedia, onclick: () => {
      const startTime = vid.currentTime;
      vid.pause();
      openLightbox({ kind: "video", src: url, url, name, source: media.source, startTime, opener: expand });
    } });
    const wrap = el("div", { class: "imgwrap " + role },
      vid, source(),
      el("div", { class: "content-actions" }, expand, downloadButton(S.downloadMedia, url, name, S.mediaGone)));
    vid.onerror = () => wrap.replaceWith(el("div", { class: "tool" }, S.mediaGone, source()));
    return wrap;
  }
  if (kind === "audio") {
    const audio = el("audio", { class: "shot-audio", controls: true, preload: "metadata", src: url });
    const wrap = el("div", { class: "imgwrap " + role },
      el("div", { class: "media-audio-card" },
        el("div", { class: "media-title", text: `🔊 ${fileName || leaf(media.source || name)}` }),
        audio),
      source(),
      el("div", { class: "content-actions" }, downloadButton(S.downloadMedia, url, name, S.mediaGone)));
    audio.onerror = () => wrap.replaceWith(el("div", { class: "tool" }, S.mediaGone, source()));
    return wrap;
  }
  if (kind === "pdf") {
    const sizeText = media.bytes ? fmtBytes(media.bytes) : "";
    const card = el("button", { type: "button", class: "media-pdf-card", "aria-label": S.previewMedia,
      onclick: () => openLightbox({ kind: "pdf", src: url, url, name, source: media.source, opener: card }) },
      el("span", { class: "media-pdf-icon", "aria-hidden": "true", text: "📄" }),
      el("span", { class: "media-pdf-meta" },
        el("span", { class: "media-title", text: fileName || leaf(media.source || name) }),
        sizeText && el("span", { class: "media-sub", text: `PDF · ${sizeText}` })),
      el("span", { class: "media-pdf-cta", text: S.previewMedia }));
    const openLink = el("a", { class: "b", href: url, target: "_blank", rel: "noopener noreferrer", text: S.openNewTab });
    return el("div", { class: "imgwrap " + role },
      card, source(),
      el("div", { class: "content-actions" }, openLink, downloadButton(S.downloadMedia, url, name, S.mediaGone)));
  }
  const img = el("img", { class: "shot" + side, loading: "lazy", alt: "", src: url });
  const opener = el("button", { type: "button", class: "shot-open", "aria-label": S.viewImage,
    onclick: () => openLightbox({ kind: "image", src: url, url, name, source: media.source, opener }) }, img);
  const wrap = el("div", { class: "imgwrap " + role }, opener, source(), imageActions(img, url, name));
  img.onerror = () => wrap.replaceWith(el("div", { class: "tool" }, S.imageGone, source()));
  return wrap;
}
function renderItem(it, agentId) {
  const side = it.sidechain ? " side" : "";
  const agent = encodeURIComponent(agentId);
  if (it.kind === "image") {
    if (!it.image) return el("div", { class: "tool", text: S.imageGone });
    return renderMedia(it.image, agent, it.role, side);
  }
  if (it.kind === "text") {
    const epoch = logs.get(agentId).epoch;
    const mediaNodes = (it.files || []).flatMap((file) => {
      const m = file.image || file.media;
      return m ? [renderMedia(m, agent, it.role, side, file.name)] : [];
    });
    const actions = (it.files || []).map((file, index) =>
      downloadButton(`${S.download} · ${file.name}`, `/api/file/${agent}/${epoch}/${it.seq}/${index}`, file.name));
    if (it.notice && it.parts) {
      return el("div", { class: "notice" + side },
        tagParts(it.parts),
        mediaNodes,
        actions.length > 0 && el("div", { class: "content-actions" }, actions));
    }
    const commandOnly = it.parts && it.parts.every((p) => p.tag === "command" || p.tag === "bash-input");
    if (it.text && !commandOnly) actions.unshift(copyButton(it.text, S.copyMessage));
    const body = it.html ? markdownBody(it.html) : it.parts ? tagParts(it.parts) : messageBody(it.text);
    const msg = el("div", { class: "msg " + it.role + side }, body,
      mediaNodes,
      actions.length > 0 && el("div", { class: "content-actions" }, actions));
    return el("div", { class: "msgrow " + it.role + side }, speakerAvatar(it.role, agentId), msg);
  }
  if (it.kind === "tool_use") {
    const head = (it.toolName ? it.toolName + ": " : "⤷ ") + firstLine(it.text);
    if (!it.toolName) return el("div", { class: "tool" + side, text: head });
    return el("details", { class: "tool" + side }, el("summary", { text: "🔧 " + head }), textBlock(it.text));
  }
  const n = (it.text || "").split("\n").length;
  return el("details", { class: "tool" + (it.isError ? " err" : "") + side },
    el("summary", { text: `↳ ${S.result} · ${n}${L === "ko" ? "" : " "}${S.lines} · ${firstLine(it.text, 60)}` }), textBlock(it.text));
}
function openLightbox(opts) {
  const { kind = "image", src, url, name, source, startTime, opener } = opts;
  let videoEl = null;
  let mediaEl;
  let actions;
  if (kind === "video") {
    videoEl = el("video", { class: "lb-video", src, controls: true, autoplay: true, playsInline: true });
    if (startTime && Number.isFinite(startTime)) {
      videoEl.addEventListener("loadedmetadata", () => { videoEl.currentTime = startTime; }, { once: true });
    }
    mediaEl = videoEl;
    actions = el("div", { class: "content-actions", onclick: (e) => e.stopPropagation() },
      downloadButton(S.downloadMedia, url, name, S.mediaGone),
      el("button", { class: "b", type: "button", text: S.close, onclick: () => close() }));
  } else if (kind === "pdf") {
    mediaEl = el("iframe", { class: "lb-pdf", src, title: name || source || "PDF" });
    actions = el("div", { class: "content-actions", onclick: (e) => e.stopPropagation() },
      el("a", { class: "b", href: url, target: "_blank", rel: "noopener noreferrer", text: S.openNewTab }),
      downloadButton(S.downloadMedia, url, name, S.mediaGone),
      el("button", { class: "b", type: "button", text: S.close, onclick: () => close() }));
  } else {
    mediaEl = el("img", { src, alt: "" });
    actions = imageActions(mediaEl, url, name);
  }
  const content = el("div", { class: "lb-content", onclick: (e) => { if (kind !== "image") e.stopPropagation(); } },
    mediaEl,
    source && kind !== "image" && el("div", { class: "lb-source", text: source }),
    actions);
  const box = el("div", { class: "lb", onclick: () => close() }, content);
  const onKey = (e) => { if (e.key === "Escape") close(); };
  const close = () => {
    if (videoEl) videoEl.pause();
    box.remove();
    document.removeEventListener("keydown", onKey);
    if (opener && opener.focus) opener.focus({ preventScroll: true });
  };
  document.addEventListener("keydown", onKey);
  document.body.append(box);
  if (actions.firstElementChild && actions.firstElementChild.focus) actions.firstElementChild.focus({ preventScroll: true });
}

function renderTalks() {
  if (view.talk) return renderTalk();
  if (!talksData) return [el("div", { class: "empty", text: "…" })];
  if (!talksData.length) return [el("div", { class: "empty", text: S.noTalks })];
  const rows = [...talksData].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return rows.map((d) => el("div", { class: "card clickable", onclick: () => { view.talk = d.id; talkDetail = null; render(); refreshNow(); } },
    el("div", { class: "row" }, el("div", { class: "grow" }, el("div", { class: "name", text: d.topic || d.id }), el("div", { class: "sub", text: fmtTime(d.updatedAt) })),
      el("span", { class: "chip " + talkCls(d.state), text: S.talkState[d.state] || d.state }))));
}
function talkCls(state) {
  return { running: "working", wrapping_up: "working", waiting_user: "human", ready: "idle", paused: "bad" }[state] || "off";
}
let answerDraft = "";
// 사람 토론자가 쓰던 발언(토의마다). 폴링이 화면을 다시 그려도 남는다.
const speakDrafts = new Map();
function renderTalk() {
  const back = el("button", { class: "back", text: S.back, onclick: () => { view.talk = null; render(); } });
  if (!talkDetail || talkDetail.status.id !== view.talk) return [back, el("div", { class: "empty", text: "…" })];
  const st = talkDetail.status;
  const id = encodeURIComponent(st.id);
  const parts = st.participants || [];
  const byId = new Map(parts.map((p) => [p.agentId, p]));
  const head = el("div", { class: "card" },
    el("div", { class: "row" }, el("div", { class: "grow" }, el("div", { class: "name", text: st.topic })), el("span", { class: "chip " + talkCls(st.state), text: S.talkState[st.state] || st.state })),
    parts.length > 0 && el("div", { class: "talk-people" }, parts.map(talkPerson)),
    st.attention && st.attention.detail && !st.humanTurn && el("div", { class: "wait", text: (st.state === "waiting_user" ? S.question + ": " : "") + st.attention.detail }),
    st.state === "ready" && el("div", { class: "btns" }, el("button", { class: "b primary", text: S.start, onclick: () => act(`/discussions/${id}/start`) })),
    st.state === "waiting_user" && !st.humanTurn && el("div", null,
      el("textarea", { placeholder: S.answerPh, oninput: (e) => { answerDraft = e.target.value; } }, answerDraft),
      el("div", { class: "btns" }, el("button", { class: "b primary", text: S.answer, onclick: async () => { if (await act(`/discussions/${id}/answer`, { text: answerDraft })) { answerDraft = ""; } } }))),
    st.humanTurn && talkTurnForm(st, id, parts.find((p) => p.human)));
  const utts = [];
  let round;
  for (const u of talkDetail.transcript) {
    if (u.round !== round) { round = u.round; utts.push(el("div", { class: "talk-round", text: S.talkRound(u.round) })); }
    utts.push(talkUtterance(u, byId, id));
  }
  if (!utts.length) utts.push(el("div", { class: "empty", text: S.talkEmpty }));
  return [back, head, el("div", { class: "talk-log" }, utts)];
}
// 사람 토론자의 차례: 사회자 질문(첫 라운드면 안내)과 발언 칸, 발언하기·넘기기.
function talkTurnForm(st, id, me) {
  const key = st.id;
  const q = st.humanTurn.question;
  return el("div", { class: "talk-turn" },
    el("div", { class: "talk-turn-title", text: S.talkTurnTitle((me && me.name) || S.talkHuman) }),
    q ? el("div", { class: "wait", text: `${S.talkTurnQuestion}: ${q}` }) : el("div", { class: "sub", text: S.talkTurnOpening }),
    el("textarea", { placeholder: S.talkSpeakPh, oninput: (e) => speakDrafts.set(key, e.target.value) }, speakDrafts.get(key) || ""),
    el("div", { class: "btns" },
      el("button", { class: "b", text: S.talkPass, onclick: async () => { if (await act(`/discussions/${id}/pass`)) speakDrafts.delete(key); } }),
      el("button", { class: "b primary", text: S.talkSpeak, onclick: async () => {
        if (await act(`/discussions/${id}/speak`, { text: speakDrafts.get(key) || "" })) speakDrafts.delete(key);
      } })));
}
// 토의 화자 얼굴: 올린 초상, 없으면 이름 첫 글자. 사람의 답·사람 토론자는 👤. 다른 머신 캐릭터는 그 머신 초상을 묻는다.
function talkAvatar(agentId, name) {
  if (!agentId || agentId === "human") return el("div", { class: "msgav talkav", "aria-hidden": "true" }, "👤");
  const c = charOf(agentId);
  const initial = () => el("div", { class: "msgav talkav", "aria-hidden": "true" }, (name || (c && c.name) || "?").slice(0, 1));
  if (c && !c.portrait) return initial();
  const img = el("img", { class: "msgav talkav", alt: "", src: `/api/portrait/${encodeURIComponent(agentId)}${c ? `?v=${c.portrait}` : ""}` });
  img.onerror = () => img.replaceWith(initial());
  return img;
}
function talkPerson(p) {
  const sub = [...new Set([p.moderator && S.talkModerator, p.human && S.talkHumanBadge, p.roleName].filter(Boolean))].join(" · ") || p.cli || "";
  const title = p.yourTurn ? S.talkYourTurn : p.speaking ? S.talkSpeaking : null;
  return el("div", { class: "talk-person" + (p.moderator ? " mod" : "") + (p.speaking ? " speaking" : "") + (p.human ? " human" : "") + (p.yourTurn ? " your-turn" : ""), title },
    talkAvatar(p.agentId, p.name),
    el("div", { class: "talk-person-text" }, el("div", { class: "talk-person-name", text: p.name || p.agentId }), sub && el("div", { class: "talk-person-role", text: sub })),
    p.speaking && el("span", { class: "talk-speaking", "aria-label": S.talkSpeaking }, "💬"),
    p.yourTurn && el("span", { class: "talk-speaking", "aria-label": S.talkYourTurn }, "✋"));
}
const TALK_GROUP = { opening: "debate", statement: "debate", moderator: "moderator", question: "human", answer: "human", notice: "notice" };
function clockOf(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function talkUtterance(u, byId, talkId) {
  const p = u.agentId ? byId.get(u.agentId) : null;
  const group = TALK_GROUP[u.kind] || "debate";
  const body = u.html != null ? markdownBody(u.html) : el("div", { class: "msg-text" }, linkify(u.text));
  const images = (u.images || []).map((im) => talkImage(talkId, u.index, im));
  const shots = images.length > 0 && el("div", { class: "talk-images" }, images);
  const time = el("time", { class: "talk-time", title: fmtTime(u.at), text: clockOf(u.at) });
  if (group === "notice") return el("div", { class: "talk-notice" }, el("span", { class: "talk-notice-mark", "aria-hidden": "true", text: "ℹ" }), el("div", { class: "grow" }, body, shots), time);
  const name = u.name || u.agentId || (u.kind === "answer" ? S.talkHuman : S.talkApp);
  const moderator = p && p.moderator;
  const headRow = el("div", { class: "talk-head" },
    el("strong", { class: "talk-name", text: name }),
    moderator && el("span", { class: "talk-badge mod", text: S.talkModerator }),
    p && p.human && el("span", { class: "talk-badge human", text: S.talkHumanBadge }),
    !moderator && p && p.roleName && el("span", { class: "talk-badge", text: p.roleName }),
    el("span", { class: "talk-kind", text: S.talkKind[u.kind] || u.kind }),
    el("span", { class: "grow" }), time);
  return el("div", { class: `talk-utt g-${group} k-${u.kind}${moderator ? " by-mod" : ""}` },
    talkAvatar(u.agentId, name),
    el("div", { class: "talk-bubble" }, headRow, body, shots, u.clipped && el("div", { class: "talk-clipped", text: S.talkClipped })));
}
// 발언에 적힌 작업 폴더 미디어(그림·영상·오디오·PDF). 누르면 크게 본다.
function talkImage(talkId, index, im) {
  const url = `/api/discussions/${talkId}/image/${index}/${im.n}`;
  const kind = mediaKindOf(im.mediaType);
  const name = leaf(im.source);
  if (kind === "video") {
    const vid = el("video", { class: "shot-video", controls: true, preload: "metadata", playsInline: true, src: url });
    const expand = el("button", { class: "b", type: "button", text: S.viewMedia, onclick: () => {
      const startTime = vid.currentTime;
      vid.pause();
      openLightbox({ kind: "video", src: url, url, name, source: im.source, startTime, opener: expand });
    } });
    const wrap = el("figure", { class: "talk-shot talk-media" }, vid, el("figcaption", { class: "imgsrc", text: im.source }),
      el("div", { class: "content-actions" }, expand, downloadButton(S.downloadMedia, url, name, S.mediaGone)));
    vid.onerror = () => wrap.replaceWith(el("div", { class: "tool", text: `${S.mediaGone} · ${im.source}` }));
    return wrap;
  }
  if (kind === "audio") {
    const audio = el("audio", { class: "shot-audio", controls: true, preload: "metadata", src: url });
    const wrap = el("figure", { class: "talk-shot talk-media" },
      el("div", { class: "media-audio-card" }, el("div", { class: "media-title", text: `🔊 ${name}` }), audio),
      el("figcaption", { class: "imgsrc", text: im.source }));
    audio.onerror = () => wrap.replaceWith(el("div", { class: "tool", text: `${S.mediaGone} · ${im.source}` }));
    return wrap;
  }
  if (kind === "pdf") {
    const card = el("button", { type: "button", class: "media-pdf-card", "aria-label": S.previewMedia,
      onclick: () => openLightbox({ kind: "pdf", src: url, url, name, source: im.source, opener: card }) },
      el("span", { class: "media-pdf-icon", "aria-hidden": "true", text: "📄" }),
      el("span", { class: "media-pdf-meta" }, el("span", { class: "media-title", text: name }), el("span", { class: "media-sub", text: "PDF" })),
      el("span", { class: "media-pdf-cta", text: S.previewMedia }));
    return el("figure", { class: "talk-shot talk-media" }, card, el("figcaption", { class: "imgsrc", text: im.source }));
  }
  const img = el("img", { class: "shot", loading: "lazy", alt: "", src: url });
  const opener = el("button", { type: "button", class: "shot-open", "aria-label": S.viewImage,
    onclick: () => openLightbox({ kind: "image", src: url, url, name, source: im.source, opener }) }, img);
  const wrap = el("figure", { class: "talk-shot" }, opener, el("figcaption", { class: "imgsrc", text: im.source }));
  img.onerror = () => wrap.replaceWith(el("div", { class: "tool", text: `${S.imageGone} · ${im.source}` }));
  return wrap;
}

function renderUsage() {
  if (!usageData) return [el("div", { class: "empty", text: "…" })];
  const out = [];
  for (const key of USAGE_KEYS) {
    const p = usageData[key];
    if (!p || !p.windows || !p.windows.length) continue;
    out.push(el("h2", { text: USAGE_NAMES[key] + (p.planLabel ? ` · ${p.planLabel}` : "") }));
    out.push(el("div", { class: "card" }, ...p.windows.map((w) => {
      const pct = Math.max(0, Math.min(100, Math.round(w.usedPercent)));
      return el("div", { style: "margin: 6px 0" },
        el("div", { class: "row" }, el("div", { class: "grow sub", text: [S.win[w.kind] || w.kind, w.label].filter(Boolean).join(" · ") }), el("div", { text: pct + "%" })),
        el("div", { class: "meter" + (pct >= 95 ? " full" : pct >= 75 ? " hot" : "") }, el("div", { style: `width:${pct}%` })),
        w.resetsAtMs && el("div", { class: "sub usage-reset", "data-reset": String(w.resetsAtMs), text: resetText(w.resetsAtMs) }));
    })));
  }
  return out.length ? out : [el("div", { class: "empty", text: S.usageNone })];
}

// 초기화 시각과 남은 시간. 남은 시간은 매초 refreshLive가 고쳐 쓴다.
function resetLeftText(resetsAtMs, now = Date.now()) {
  const diff = resetsAtMs - now;
  if (diff <= 0) return S.resetPending;
  const totalMin = Math.floor(diff / 60000);
  return S.resetLeft(Math.floor(totalMin / 1440), Math.floor((totalMin % 1440) / 60), totalMin % 60);
}
function resetText(resetsAtMs) {
  return `${S.resets} ${fmtTime(resetsAtMs)} · ${resetLeftText(resetsAtMs)}`;
}
function refreshResetCountdowns() {
  for (const n of document.querySelectorAll(".usage-reset[data-reset]")) {
    const text = resetText(Number(n.dataset.reset));
    if (n.textContent !== text) n.textContent = text;
  }
}

// ── 하단 사용량 바 ──
const USAGE_TTL = 60000;
async function refreshUsage() {
  if (usageData && Date.now() - (usageData._at || 0) < USAGE_TTL) return false;
  const d = await api("/usage");
  d._at = Date.now(); usageData = d;
  renderUsageBar();
  return true;
}
function barWindows(p) {
  if (p.provider === "antigravity") {
    const top = p.windows.reduce((a, w) => (w.usedPercent > a.usedPercent ? w : a));
    return p.windows.filter((w) => w.label === top.label).slice(0, 2);
  }
  const main = p.windows.filter((w) => w.kind === "session" || w.kind === "weekly" || w.kind === "monthly");
  return (main.length ? main : p.windows).slice(0, 3);
}
function renderUsageBar() {
  const bar = document.getElementById("usagebar");
  if (unauthorized || !usageData) { bar.replaceChildren(); return; }
  const groups = [];
  for (const key of USAGE_KEYS) {
    const p = usageData[key];
    if (!p || !p.windows || !p.windows.length) continue;
    groups.push(el("span", { class: "ub-p" }, el("b", { text: USAGE_NAMES[key] }),
      ...barWindows(p).map((w) => {
        const pct = Math.max(0, Math.min(100, Math.round(w.usedPercent)));
        return el("span", { class: "ub-w" + (pct >= 95 ? " full" : pct >= 75 ? " hot" : ""), title: [S.win[w.kind] || w.kind, w.resetsAtMs && resetText(w.resetsAtMs)].filter(Boolean).join(" · ") },
          S.winShort[w.kind.replace("_model", "")] || S.win[w.kind] || w.kind, el("span", { class: "ub-m" }, el("i", { style: `width:${pct}%` })), pct + "%");
      })));
  }
  bar.replaceChildren(...groups);
}
{
  const bar = document.getElementById("usagebar");
  const open = () => { view.tab = "usage"; view.agent = null; view.talk = null; store("agent-office-web-dash-tab", "usage"); render(); window.scrollTo(0, 0); };
  bar.addEventListener("click", open);
  bar.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
}

// ── 데스크톱 알림·제목 대기 수 ──
// 답을 기다리게 되거나 턴이 끝나면 알린다(이 화면을 보고 있을 땐 안 보냄). 제목에는 답을 기다리는 수와
// 화면을 안 보는 동안 끝난 턴 수를 더해 "(N) …"로 띄운다. 끝난 턴은 화면을 다시 보거나 그 캐릭터를 열면 지운다.
const NOTIFY_KEY = "agent-office-web-dash-notify";
const canNotify = typeof Notification !== "undefined" && window.isSecureContext;
let notifyOn = canNotify && load(NOTIFY_KEY) === "1" && Notification.permission === "granted";
let baseTitle = "Agent Office", badgeShown = 0, attnSeeded = false;
const attnSeen = new Map(); // agentId -> { phase, idleSince }
const unseenDone = new Set();
function looking() { return !document.hidden && document.hasFocus(); }
function paintNotifyButton() {
  const b = document.getElementById("notify");
  const on = notifyOn && Notification.permission === "granted";
  b.textContent = on ? S.notify.on : S.notify.off;
  b.title = !canNotify ? S.notify.hintNo : on ? S.notify.hintOn : S.notify.hintOff;
  b.setAttribute("aria-label", b.title);
  b.setAttribute("aria-pressed", on ? "true" : "false");
  b.classList.toggle("on", on);
}
document.getElementById("notify").onclick = async () => {
  if (!canNotify) { toast(S.notify.unsupported); return; }
  if (notifyOn) { notifyOn = false; store(NOTIFY_KEY, null); paintNotifyButton(); toast(S.notify.turnedOff); return; }
  let perm = Notification.permission;
  if (perm === "default") { try { perm = await Notification.requestPermission(); } catch (_) { perm = "denied"; } }
  if (perm !== "granted") { paintNotifyButton(); toast(S.notify.denied); return; }
  notifyOn = true; store(NOTIFY_KEY, "1"); paintNotifyButton(); toast(S.notify.turnedOn);
};
paintNotifyButton();
function charName(c) { return c.remote && c.machine ? `${c.name} · ${c.machine.name}` : c.name; }
function notifyAgent(c, kind) {
  if (!notifyOn || Notification.permission !== "granted" || looking()) return;
  const title = kind === "human" ? S.notify.human(charName(c)) : S.notify.done(charName(c));
  const body = (kind === "human" ? waitingMessage(c) : goalOf(c)) || placeOf(c) || "";
  try {
    const n = new Notification(title, { body, tag: `agent-office:${c.agentId}` });
    n.onclick = () => { window.focus(); n.close(); openAgent(c.agentId); };
  } catch (_) { /* 모바일 Chrome 등 서비스 워커 없이는 못 띄우는 곳 */ }
}
function waitCount() {
  const human = allChars().filter((c) => phaseOf(c)[0] === "human").length;
  return human + unseenDone.size + talksWaiting.length;
}
function paintTitle() {
  const n = waitCount();
  document.title = n ? `(${n}) ${baseTitle}` : baseTitle;
  paintAttn();
  if (n !== badgeShown && navigator.setAppBadge) {
    badgeShown = n;
    (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  }
}
// ── 머리 대기 줄 ──
// 머리 아래에 답을 기다리는(권한·선택지·사람 대기) 에이전트와 턴을 끝내고 입력을 기다리는 에이전트를 단추로 늘어놓는다.
// 이름 아래 한 줄로 무슨 일인지(`attnWhat`) 보인다. 누르면 그 캐릭터 상세로 간다. 답 대기가 앞, 같은 무리 안에서는 그 상태가 된 지 최근인 순. 꺼진 머신의 캐릭터는 뺀다.
let attnKey = null;
// 사람을 기다리는 토의(`/state`의 talks: 사람 토론자 차례·사회자 질문). 대기 줄 맨 앞에 둔다.
let talksWaiting = [];
const talkSeen = new Set();
let talkSeeded = false;
function openTalk(id) {
  view.tab = "talks"; view.agent = null; view.talk = id; talkDetail = null;
  store("agent-office-web-dash-tab", "talks");
  syncHash(); render(); refreshNow(); window.scrollTo(0, 0);
}
function talkAttnButton(w) {
  const what = S.talkAttn[w.reason] || S.talkAttn.question;
  const title = [w.topic, what, w.detail].filter(Boolean).join(" · ");
  return el("button", { type: "button", class: "attn-b human talk", title, "aria-label": title,
    "aria-current": view.tab === "talks" && view.talk === w.id ? "page" : null, onclick: () => openTalk(w.id) },
    el("div", { class: "avatar" }, w.reason === "human-turn" ? "✋" : "❓"),
    el("span", { class: "attn-t" }, el("span", { class: "attn-n", text: w.topic }), el("span", { class: "attn-w", text: what })));
}
/** 새로 사람을 기다리게 된 토의를 알린다(이 화면을 보고 있을 땐 안 보냄). */
function watchTalks() {
  const keys = new Set(talksWaiting.map((w) => `${w.id}|${w.reason}|${w.since || 0}`));
  if (talkSeeded) {
    for (const w of talksWaiting) {
      const k = `${w.id}|${w.reason}|${w.since || 0}`;
      if (talkSeen.has(k) || !notifyOn || Notification.permission !== "granted" || looking()) continue;
      try {
        const n = new Notification(S.talkNotify(w.topic), { body: [S.talkAttn[w.reason], w.detail].filter(Boolean).join(" · "), tag: `agent-office:talk:${w.id}` });
        n.onclick = () => { window.focus(); n.close(); openTalk(w.id); };
      } catch (_) { /* 서비스 워커 없이는 못 띄우는 곳 */ }
    }
  }
  talkSeen.clear();
  keys.forEach((k) => talkSeen.add(k));
  talkSeeded = true;
}
function attnList() {
  const out = [];
  for (const c of allChars()) {
    if (c.remote && c.machine && !c.machine.online) continue;
    const p = phaseOf(c)[0];
    if (p !== "human" && !(p === "idle" && c.turn && c.turn.phase === "idle")) continue;
    out.push({ c, human: p === "human", since: (c.turn && c.turn.since) || 0 });
  }
  return out.sort((a, b) => (b.human - a.human) || (b.since - a.since));
}
/** 대기 줄 단추의 둘째 줄: 답 대기면 무엇에 답할지, 아니면 진행 중 업무 → 목표 → 작업 폴더 이름. */
function attnWhat(c, human) {
  return (human && waitingMessage(c)) || (!c.office && c.work && c.work.title) || goalOf(c) || (c.office ? leaf(cwdOf(c)) : withRepoNote(c, leaf(cwdOf(c)))) || "";
}
function paintAttn() {
  const box = document.getElementById("attn");
  if (!box) return;
  const list = unauthorized ? [] : attnList();
  const talks = unauthorized ? [] : talksWaiting;
  const key = JSON.stringify([view.tab === "chars" ? view.agent : null, view.tab === "talks" ? view.talk : null, talks,
    list.map(({ c, human }) => [c.agentId, c.name, c.portrait, human, unseenDone.has(c.agentId), c.machine && c.machine.name, attnWhat(c, human)])]);
  if (key === attnKey) return;
  attnKey = key;
  box.hidden = !list.length && !talks.length;
  box.replaceChildren(...talks.map(talkAttnButton), ...list.map(({ c, human }) => {
    const fresh = !human && unseenDone.has(c.agentId);
    const state = human ? S.attn.human : fresh ? S.attn.fresh : S.attn.idle;
    const what = attnWhat(c, human);
    const title = [charName(c), state, what].filter(Boolean).join(" · ");
    const current = view.tab === "chars" && view.agent === c.agentId;
    return el("button", { type: "button", class: "attn-b " + (human ? "human" : "idle") + (fresh ? " fresh" : ""), title, "aria-label": title,
      "aria-current": current ? "page" : null, onclick: () => openAgent(c.agentId) },
      avatar(c), el("span", { class: "attn-t" }, el("span", { class: "attn-n", text: c.name }), what && el("span", { class: "attn-w", text: what })));
  }));
  box.setAttribute("aria-label", S.attn.label);
  setHeaderVar();
}
function clearSeen() { if (unseenDone.size && looking()) { unseenDone.clear(); paintTitle(); } }
function seenAgent(agentId) { if (unseenDone.delete(agentId)) paintTitle(); }
window.addEventListener("focus", clearSeen);
document.addEventListener("visibilitychange", clearSeen);
function watchAttention() {
  const ids = new Set();
  for (const c of allChars()) {
    ids.add(c.agentId);
    const phase = phaseOf(c)[0];
    // 턴 끝(idle)의 since는 끝난 시각이다. 폴링 사이에 지나간 짧은 턴도 since가 바뀐 것으로 잡는다.
    const idleSince = c.turn && c.turn.phase === "idle" && phase === "idle" ? c.turn.since : null;
    const prev = attnSeen.get(c.agentId);
    attnSeen.set(c.agentId, { phase, idleSince });
    if (phase !== "idle") unseenDone.delete(c.agentId);
    if (!attnSeeded || !prev) continue;
    if (phase === "human" && prev.phase !== "human") notifyAgent(c, "human");
    else if (idleSince != null && idleSince !== prev.idleSince) {
      if (!looking()) unseenDone.add(c.agentId);
      notifyAgent(c, "done");
    }
  }
  for (const id of [...attnSeen.keys()]) if (!ids.has(id)) { attnSeen.delete(id); unseenDone.delete(id); }
  attnSeeded = true;
  paintTitle();
}

// ── 갱신 ──
const LOG_KEEP = 2000;
async function refreshChars() {
  const d = await api("/state");
  setHost(d.host, d.app);
  setAccess(d.access);
  loads = d.loads || {};
  outputAt = d.outputAt || {}; serverNow = d.now || 0; serverNowAt = Date.now();
  let changed = false;
  if (d.rev !== charsRev) {
    charsRev = d.rev; chars = d.characters;
    officeData = d.officeAgent || null; folders = d.folders || []; homeDir = d.home || "";
    machines = d.machines || []; hostName = d.host || ""; hostScene = d.scene || "";
    talksWaiting = d.talks || [];
    changed = true;
    watchTalks();
    watchAttention();
    if (window.Dash && window.Dash.scripts) window.Dash.scripts.alerts(chars || []);
  }
  const key = [...(chars || []), ...(officeData ? [officeChar()] : [])].filter((c) => (liveOf(c) || {}).kind === "stalled").map((c) => c.agentId).join(",");
  if (key !== stalledKey) { stalledKey = key; changed = true; }
  paintLoads();
  return changed;
}
// 다른 머신 보드를 못 읽는 까닭 중 화면에 띠로 보일 것(옛 앱·해제된 머신). 그 밖의 잠깐 오류는 들고 있던 사본을 둔다.
const BOARD_FATAL = new Set(["link-board-unsupported", "link-unknown-device"]);
/** 다른 머신 보드의 담당 id(그 머신 캐릭터 id)를 이 상태판의 원격 캐릭터 id(`기기id:캐릭터id`)로 바꾼다.
 *  그래야 캐릭터 상태·미리보기·이름을 그대로 쓴다. 조작에 실어 보내면 호스트가 다시 그 머신 id로 바꾼다. */
function remoteBoardIds(d, board) {
  const ids = new Map((d.agents || []).map((a) => [a.id, a.remoteId]));
  const pre = board + ":";
  const map = (a) => (a && !a.startsWith(pre) ? ids.get(a) || pre + a : a);
  // 담당·지난 담당(시작 창 추천)·자동 진행 진행자.
  const fix = (it) => {
    const out = { ...it, assigneeAgentId: map(it.assigneeAgentId), lastAssigneeAgentId: map(it.lastAssigneeAgentId) };
    if (it.autoRun && it.autoRun.runner) out.autoRun = { ...it.autoRun, runner: map(it.autoRun.runner) };
    return out;
  };
  return { ...d, open: (d.open || []).map(fix), done: (d.done || []).map(fix) };
}
async function refreshTasks(allDone, board = boardOf()) {
  let d;
  try {
    d = await api("/tasks" + boardQs(board, allDone ? { allDone: "1" } : null));
  } catch (e) {
    if (!board || !(BOARD_FATAL.has(e.code) || !boards.has(board))) throw e;
    const m = machines.find((x) => x.id === board);
    d = { open: [], done: [], doneTotal: 0, allDone: false, error: e.code || e.message, readOnly: true, online: !!(m && m.online), machine: { id: board, name: m ? m.name : board }, rev: "error:" + (e.code || e.message) };
  }
  if (board) d = remoteBoardIds(d, board);
  d.board = board;
  const rev = d.rev || JSON.stringify(d);
  const cur = boards.get(board);
  if (!cur || cur.rev !== rev) {
    boards.set(board, { data: d, rev, at: Date.now() });
    return true;
  }
  cur.at = Date.now();
  return false;
}
function invalidateBoard(board) { const b = boards.get(board); if (b) b.rev = null; }
let hostShown = null;
function setAccess(a) {
  const key = JSON.stringify(a || null);
  if (key === JSON.stringify(access)) return;
  const filesBefore = !access || access.features.files;
  access = a || null;
  const lv = document.getElementById("level");
  const level = access && access.level;
  lv.hidden = !level || level === "full";
  lv.textContent = level ? S.auth.level[level] || level : "";
  lv.title = S.auth.levelHint;
  if (filesBefore !== (!access || access.features.files)) renderNav();
}
function setHost(host, app) {
  const key = (host || "") + "|" + app;
  if (key === hostShown) return;
  hostShown = key;
  document.getElementById("title").textContent = host || "Agent Office";
  document.getElementById("ver").textContent = (host ? "Agent Office " : "") + "v" + app;
  baseTitle = host ? `${host} · Agent Office` : "Agent Office";
  paintTitle();
}
async function refreshLog(agentId, full = true) {
  let prev = logs.get(agentId);
  if (prev && full && !prev.full) { logs.delete(agentId); prev = null; }
  const q = new URLSearchParams();
  if (prev) { q.set("after", prev.last); q.set("epoch", prev.epoch); }
  if (!full && !(prev && prev.full)) q.set("tail", PV_TAIL);
  const qs = q.toString();
  const d = await api(`/log/${encodeURIComponent(agentId)}${qs ? "?" + qs : ""}`);
  if (prev && prev.epoch === d.epoch) {
    prev.lastAt = d.lastAt;
    if (!d.items.length && prev.attached === d.attached) return "same";
    const attachedChanged = prev.attached !== d.attached;
    const keep = prev.full ? LOG_KEEP : PV_TAIL;
    prev.items.push(...d.items);
    if (prev.items.length > keep) prev.items.splice(0, prev.items.length - keep);
    prev.last = d.last; prev.attached = d.attached;
    return attachedChanged ? "reset" : "append";
  }
  d.full = !q.has("tail");
  logs.set(agentId, d);
  return "reset";
}
function keepLogs(ids) { for (const k of [...logs.keys()]) if (!ids.includes(k)) logs.delete(k); }
let busy = false;
// 화면이 숨어 있어도 상태만은 가끔(HIDDEN_EVERY 틱마다) 받아 알림·제목 대기 수를 맞춘다.
const HIDDEN_EVERY = 4;
let hiddenTicks = 0;
async function tick() {
  if (busy || unauthorized) return;
  if (document.hidden) {
    if (hiddenTicks++ % HIDDEN_EVERY) return;
    busy = true;
    // 숨은 동안 바뀐 것은 다시 보일 때 그리도록 rev를 비운다.
    try { if (await refreshChars()) charsRev = null; } catch (e) { if (!unauthorized) console.warn(e); } finally { busy = false; }
    return;
  }
  hiddenTicks = 0;
  busy = true;
  try {
    let changed = false;
    const usageChanged = await refreshUsage().catch(() => false);
    // 알림·제목 대기 수가 어느 탭에서든 맞도록 상태는 늘 받는다.
    changed = await refreshChars();
    if (view.tab === "chars" && window.Dash.memo) window.Dash.memo.tick();
    if (view.tab === "chars" && window.Dash.proposals) await window.Dash.proposals.refresh().catch(() => false);
    if (view.tab === "chars" && syncPanes()) changed = true;
    if (view.tab === "chars" && view.agent) {
      const agentId = view.agent;
      keepLogs([agentId, ...(splitOn ? panes.keys() : [])]);
      const logMode = await refreshLog(agentId);
      if (agentId !== OFFICE) await refreshTasks(false, boardOfChar(charOf(agentId))).catch(() => false);
      if (agentId !== OFFICE && window.Dash.scripts && (charOf(agentId) || {}).remote) await window.Dash.scripts.refresh(agentId).catch((e) => console.warn(e));
      if (view.agent === agentId) { updateAgentView(changed, logMode); refreshSent(); }
    } else if (view.tab === "chars" && splitOn) {
      const ids = [...panes.keys()];
      keepLogs(ids);
      const modes = new Map(await Promise.all(ids.map(async (id) => [id, await refreshLog(id).catch(() => "same")])));
      if (view.tab === "chars" && !view.agent && splitOn) updateSplit(changed, modes);
    } else if (view.tab === "chars") {
      const ids = allChars().filter((c) => isActive(c) && !isFolded(c)).map((c) => c.agentId);
      keepLogs(ids);
      await Promise.all(ids.map((id) => refreshLog(id, false).catch(() => "same")));
      if (view.tab === "chars" && !view.agent && !splitOn) { if (changed) render(); else refreshPreviews(); }
    } else if (view.tab === "tasks") {
      // 이 머신 보드는 늘 저장소별이라 메모 수를 늘 받는다. 다른 머신 보드는 저장소별일 때만.
      if ((!boardOf() || groupBy === "repo") && window.Dash.memo) window.Dash.memo.tick();
      const allDone = !!(window.Dash && window.Dash.tasks && window.Dash.tasks.allDone);
      const tasksChanged = await refreshTasks(allDone);
      const ids = taskPreviewIds();
      // 업무 상세에서 펼친 진행 대화 로그(`task~<업무 id>`)도 들고 있다 받는다.
      const history = window.Dash.tasks && window.Dash.tasks.historyKey();
      keepLogs(history ? [...ids, history] : ids);
      await Promise.all(ids.map((id) => refreshLog(id, false).catch(() => "same")));
      const historyMode = history ? await refreshLog(history, true).catch(() => "same") : "same";
      if (view.tab === "tasks" && window.Dash && window.Dash.tasks) {
        window.Dash.tasks.onTick(changed, tasksChanged);
        refreshPreviews();
        window.Dash.tasks.onHistory(historyMode);
      }
    } else if (view.tab === "repos") {
      if (window.Dash.repos) await window.Dash.repos.tick(changed);
    } else if (view.tab === "files") {
      if (window.Dash.files) await window.Dash.files.refresh();
    } else if (view.tab === "talks") {
      if (view.talk) {
        const d = await api(`/discussions/${encodeURIComponent(view.talk)}`);
        if (!talkDetail || JSON.stringify(d) !== JSON.stringify(talkDetail)) {
          const typing = document.activeElement && document.activeElement.tagName === "TEXTAREA";
          talkDetail = d; if (!typing) render();
        }
      } else {
        const d = await api("/discussions");
        if (JSON.stringify(d) !== JSON.stringify(talksData)) { talksData = d; render(); }
      }
    } else if (view.tab === "shell") {
      if (window.Dash.shell) await window.Dash.shell.refresh().catch((e) => console.warn(e));
    } else if (view.tab === "usage") {
      if (usageChanged) render();
    } else if (changed) render();
  } catch (e) {
    if (!unauthorized) console.warn(e);
  } finally { busy = false; }
}
function updateAgentView(changed, logMode) {
  const c = currentChar();
  const head = document.getElementById("head");
  if (!c || !head || !document.getElementById("log") || shapeOf(c) !== agentShape) { if (changed || logMode !== "same") render(); return; }
  if (changed) { head.replaceWith(renderHead(c)); refreshTaskActions(); }
  refreshAsks();
  refreshMsg();
  refreshLive();
  const meta = document.getElementById("session-meta");
  if (meta) fillSessionMeta(meta, c);
  if (logMode === "reset") document.getElementById("log").replaceWith(renderLog(c.agentId));
  else if (logMode === "append") appendLog(document.getElementById("log"));
  updateMini();
}
function appendLog(box) {
  const agentId = box && box._agent;
  const log = agentId && logs.get(agentId);
  if (!box || !log) return;
  if (!box.dataset.last || box.querySelector(":scope > .empty")) { box.replaceWith(renderLog(agentId, box.id || null)); return; }
  const shown = Number(box.dataset.last);
  for (const it of log.items) if (it.seq > shown) placeItem(box, it);
  while (box.childElementCount > LOG_KEEP) box.lastElementChild.remove();
  box.dataset.last = String(log.last);
}
function updateUp() {
  document.getElementById("up").style.display = view.tab === "chars" && view.agent && window.scrollY > 600 ? "block" : "none";
  updateMini();
}
// 캐릭터 화면에서 머리 카드가 스크롤로 상단 바 밑에 가려지면, 그 자리에 이름·작업 위치·상태·추정 비용만 담은
// 한 줄 바를 고정해 둔다. 누르면 맨 위로 간다.
let miniKey = "";
function miniPlace(c) {
  if (!c.office) return placeOf(c);
  return c.session && c.session.state === "running" && c.cwd ? leaf(c.cwd) : S.officeSub;
}
function updateMini() {
  const mini = document.getElementById("mini");
  const c = view.tab === "chars" && view.agent ? currentChar() : null;
  const head = c && document.getElementById("head");
  const hdr = document.querySelector("header");
  const show = !!head && head.getBoundingClientRect().bottom <= (hdr ? hdr.getBoundingClientRect().bottom : 0);
  if (mini.hidden === show) mini.hidden = !show;
  if (!show) return;
  const [cls, label] = phaseOf(c);
  const u = c.label && c.label.usage;
  const place = miniPlace(c), cost = costText(c) ? S.miniCost(u.cost, u.turns) : "";
  const key = JSON.stringify([c.agentId, c.name, place, cls, label, cost]);
  if (key === miniKey) return;
  miniKey = key;
  mini.title = S.toTop;
  mini.replaceChildren(
    el("span", { class: "mini-name", text: c.name }),
    place && el("span", { class: "mini-place", title: c.office ? c.cwd || "" : cwdOf(c), text: place }),
    el("span", { class: "chip " + cls, text: label }),
    cost && el("span", { class: "mini-cost", title: costText(c), text: cost }));
}
const toTop = () => window.scrollTo({ top: 0, behavior: "smooth" });
const miniEl = document.getElementById("mini");
miniEl.onclick = toTop;
miniEl.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toTop(); } };
document.getElementById("up").onclick = () => window.scrollTo(0, 0);
window.addEventListener("scroll", updateUp, { passive: true });
window.addEventListener("resize", updateMini);
function refreshNow() { setTimeout(tick, 0); }
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshNow(); });

let booted = false;
function boot() {
  if (booted) return;
  booted = true;
  readHash();
  setInterval(tick, 2500);
  render();
  refreshNow();
}

window.Dash = {
  L, S, el, errText, toast, copyText, api, act, confirmBtn, termPreview, confirmRestart, fmtTime, firstLine, markdownBody,
  store, load, sstore, sload, avatar, phaseOf, waitingMessage, busyShell,
  leaf, cwdOf, placeOf, CLI_NAMES, WIDE, view, openAgent, openTask, render, nowMs, tildePath,
  refreshNow, setHeaderVar, boot, previewSlot,
  // 이 기기 등급·기능(`{device, level, features}`). 못 받았으면 null.
  access: () => access,
  // 이 머신 캐릭터(이 머신 보드의 담당 후보).
  getChars: () => chars && chars.filter((c) => !c.remote),
  // 다른 머신 캐릭터까지(담당 이름·묶음·그 머신 보드의 담당 후보).
  getAllChars: () => chars,
  charOf, repoOf, openRepo, syncHash,
  // 저장소 탭이 ‘일하는 중’ 카드로 스플릿 칸을 다시 쓴다.
  renderPane, renderPaneHead, renderLog, appendLog, refreshLog, keepLogs, fillLive, liveOf, chips, workBox, goalOf, allChars,
  // 업무 탭이 고른 보드의 사본(`board`: "" 또는 기기 id, 다른 머신이면 `machine`·`online`·`readOnly`·`syncedAt`·`agents`·`error`).
  getTasks: () => boardData(boardOf()),
  taskBoard: boardOf, setTaskBoard,
  // 그 보드 사본을 마지막으로 받은(바뀌지 않았어도) 시각.
  boardFetchedAt: (b) => (boards.get(b) || {}).at || 0,

  getMachines: () => machines, hostName: () => hostName, hostScene: () => hostScene, hostLabel, clientLabel,
  groupBy: () => groupBy, setGroupBy,
  refreshTasksNow: async (allDone) => { const b = boardOf(); invalidateBoard(b); await refreshTasks(allDone, b); },
  invalidateTasks: () => invalidateBoard(boardOf()),
  invalidateChars: () => { charsRev = null; },
  tasks: null,
};
})();
