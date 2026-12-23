"use strict";
(() => {
const D = window.Dash;
const { L, S, el, errText, toast, copyText, api, confirmBtn, fmtTime, firstLine, store, load, avatar, phaseOf, waitingMessage, busyShell, leaf, cwdOf, CLI_NAMES, WIDE, view } = D;

const T = {
  ko: {
    newWork: "+ 새 업무", resumeNew: "+ 새 업무 이어 쓰기", newWorkTitle: "새 업무",
    emptyBoard: "등록된 업무가 없습니다. '+ 새 업무'로 할 일을 만들어 보세요.",
    emptyGroup: "남은 업무가 없습니다.", pvOpen: "눌러서 담당 캐릭터의 대화 로그 보기",
    pickHint: "왼쪽 목록에서 업무를 고르거나 '+ 새 업무'를 눌러 만드세요.",
    unassigned: "미배정", missingAgent: "삭제된 캐릭터", missingWork: "(지워진 업무)", homeFolder: "홈",
    status: { review: "검토 대기", in_progress: "진행 중", todo: "할 일", done: "완료" },
    planChip: "플랜", rootRuns: "루트 작업 포함", rootRunsHint: "선행 작업을 마친 뒤 루트 업무도 마지막 단계로 실행합니다",
    planToggle: "플랜 단계 접기/펼치기",
    unsaved: "수정 중", blockedBy: (titles) => `대기: ${titles}`, dependents: (n) => `후속 ${n}`,
    waitingHuman: "⚠ 답을 기다림",
    openChat: "💬 대화 로그", openChatAnswer: "대화 로그에서 답하기 →",
    historyTitle: "진행 대화 로그", historyShow: "펼치기", historyHide: "접기",
    historyHint: (n) => `이 업무를 진행한 세션 ${n}개의 대화를 캐릭터 대화 로그처럼 봅니다.`,
    historyNone: "이 업무의 대화 기록을 찾지 못했습니다. 세션 로그 기록이 꺼져 있었거나 보존 기간(30일)이 지났을 수 있습니다.",
    attentionBanner: (name, msg) => `${name}이(가) 답을 기다립니다${msg ? `: ${msg}` : ""}`,
    doneMore: (n) => `완료된 업무 전체 보기 (${n}건 더 있음)`,
    copyId: "ID 복사",
    // 편집기
    title: "제목", titlePh: "비우면 본문 첫 줄을 제목으로 씁니다", body: "내용", bodyPh: "업무 설명·목표·제약(선택)",
    assignee: "담당 캐릭터", statusLabel: "상태",
    repoHome: "저장소 없음", repoMissing: "이 머신에 없음", repoMissingThere: "그 머신에 없음", repoPick: "저장소를 고르세요…", repoRequired: "새 업무는 저장소를 골라야 합니다(폴더 없이 하려면 ‘저장소 없음’).",
    repoStart: "▶ 저장소로 시작", repoNew: "＋ 새 업무", repoOpenHint: "저장소 탭에서 이 저장소 보기", repoBranch: "브랜치",
    worktreeMode: "시작 방식", worktreeFollow: (m) => `기본값 따름 (${m})`, worktreeThere: "그 머신 설정", worktreeOn: "업무용 워크트리 만들기", worktreeOff: "저장소에서 바로",
    worktreeHint: "기본값은 저장소 설정(앱 설정 → 저장소 목록), 없으면 앱 옵션을 따릅니다.", defaultCheckout: (name) => `기본 체크아웃 · ${name}`,
    sessionOpen: "눌러서 이 캐릭터의 터미널(대화 로그) 열기", sessionSub: "이 업무를 진행 중인 세션",
    workingTitle: "지금 일하는 중", workingHint: "눌러서 그 캐릭터 화면 열기", workingPhase: { working: "작업 중", human: "답을 기다림" },
    assigneeNow: "지금 담당", assigneeLast: "지난 담당", noOne: "없음", pickOnStart: "시작할 때 고름",
    startSend: (t) => `보내기 · ${t}`, startPlan: (t) => `자동 진행 시작 · ${t}`, startSchedule: (t) => `예약 켜기 · ${t}`, startRepo: (n) => `저장소로 시작 · ${n}`,
    createSend: "만들고 보내기", runnerNow: (n) => `진행자 ${n}`,
    agentOverride: "실행 CLI", useProfileDefault: "프로필 기본 사용", effectiveAgent: (a) => `실제 적용: ${a}`,
    model: "모델", cliDefault: "CLI 기본", modelsLoading: "모델 목록 불러오는 중…", modelsFailed: "목록을 못 불러왔습니다", retry: "다시 시도",
    effort: "추론 강도",
    dependsOn: "선행 작업", noDeps: "선행 작업이 없습니다.", addDep: "+ 선행 작업 추가…", noDepCand: "추가할 선행 작업이 없습니다",
    planRoot: "플랜 루트 (플랜 메모 전용)", planRootOn: "자동 진행 시 선행 작업만 순서대로 실행하고 루트는 메모로만 씁니다.", planRootOff: "선행 작업을 마친 뒤 이 루트 업무도 마지막 단계로 실행합니다.",
    limitsTitle: "자동 진행 상세 설정", limitsHint: "비워 두면 루트 설정 또는 기본값(후속 지시 3회 · 대기 10분)을 따릅니다.",
    maxFollowUps: "최대 후속 지시 (0~99)", permWait: "승인·질문 대기 시간(분, 1~1440)", inheritPh: "상속/기본",
    add: "추가", save: "저장", revert: "되돌리기", discard: "초안 버리기", deleteBtn: "삭제",
    edit: "수정", cancelEdit: "편집 취소", noBody: "본문이 없습니다.",
    viewLimits: (f, w) => [f != null && `후속 지시 최대 ${f}회`, w != null && `승인·질문 대기 ${w}분`].filter(Boolean).join(" · "),
    markDone: "완료", send: "보내기", saveAndSend: "저장하고 보내기", sending: "보내는 중…", restartSend: "재시작하고 보내기",
    moveUp: "↑ 위로", moveDown: "↓ 아래로",
    // 자동 진행
    arTitle: "자동 진행", arChip: { running: "자동 진행 중", paused: "일시정지", finished: "자동 진행 끝남", usageWait: "사용량 대기" },
    arIdle: (n, name) => `${name}이(가) 남은 ${n}개 태스크를 순서대로 진행합니다. 판단자 호출이 실패하면 Claude, Codex, Pi 중 다른 CLI로 다시 시도합니다.`,
    arRunning: (title) => `진행 중: ${title}`, arPreparing: "다음 태스크 준비 중…",
    arFollowUps: (c, m) => `후속 지시 ${c}/${m}`,
    arFinished: "모든 단계를 마쳤습니다.", arFinishedWithRoot: "루트 작업까지 모두 마쳤습니다.", arFinishedByRoot: "루트가 완료되어 자동 진행이 끝났습니다.",
    arJudge: (cli) => `마지막 판단자 ${cli}`,
    arProgress: (d, t) => `진행도 ${d}/${t}`, arCost: (c) => `판단자 비용 ${c}`,
    arUsageGuard: "사용량 대기 (한도 95% 초과 예상 시 리셋까지 자동 대기)",
    arUsageWaitDetail: (w) => `${w.provider === "codex" ? "Codex" : "Claude"} ${S.win[w.kind] || w.kind}${w.label ? ` · ${w.label}` : ""} 예상 ${Math.round(w.nowPercent)}%${w.addPercent != null ? ` (+${Math.round(w.addPercent)}%p)` : ""} / 한도 ${w.limit}%${w.resetsAtMs ? ` · 초기화 ${fmtTime(w.resetsAtMs)}` : ""}`,
    arStart: "자동 진행 시작", arPause: "일시정지", arResume: "계속", arSkipWait: "기다리지 않고 계속", arEnd: "끝내기", arClear: "기록 지우기",
    arEndHint: "끝내기는 자동 진행 기록만 지우며 업무 상태는 그대로 둡니다.",
    arOpenBusy: (title) => `진행 중인 플랜 열기 (${title})`,
    arLog: (n) => `진행 기록 (${n})`, arViaCtl: "CLI로 조작",
    arReasons: {
      "human-input": "터미널에 쓰다 만 사람 입력이 있어 멈췄습니다",
      "session-ended": "세션이 종료되어 멈췄습니다",
      "send-failed": "태스크를 보내지 못해 멈췄습니다",
      "judge-failed": "판단자 호출에 실패해 멈췄습니다",
      "followup-limit": (max) => `후속 지시 상한(${max}회)에 닿아 멈췄습니다`,
      "judge-stop": "판단자가 사람 확인을 요청했습니다",
      "task-busy": "태스크가 이미 진행 중이라 멈췄습니다",
      "task-changed": "진행 중 태스크가 바뀌어 멈췄습니다",
      "app-restarted": "앱을 다시 시작해 일시정지 상태로 복원되었습니다",
      user: "사용자가 일시정지했습니다",
      "ctl-pause": "CLI가 일시정지했습니다",
      escalated: "외부 CLI가 사람에게 넘겼습니다",
      "permission-timeout": "권한 승인·질문 대기 시간을 넘어 멈췄습니다",
      "usage-wait": "구독 사용량 한도에 가까워 리셋을 기다리는 중입니다",
    },
    arLogKinds: {
      start: () => "자동 진행 시작",
      send: (t) => `보냄: ${t}`,
      next: (t) => `통과: ${t}`,
      followup: (t) => `후속 지시: ${t}`,
      pause: () => "일시정지",
      resume: () => "계속",
      finish: () => "완료",
      "human-done": (t) => `사람이 완료 처리: ${t}`,
      "root-done": () => "루트 완료로 종료",
    },
    // 예약
    scTitle: "예약", scNone: "예약이 없습니다.", scOn: "켜짐", scOff: "꺼짐",
    scNext: (w) => `다음 실행: ${w}`, scLastRun: (w) => `마지막 실행: ${w}`,
    scLastSkip: (w, r) => `마지막 건너뜀(${w}): ${r}`,
    scOffDone: "완료된 업무는 예약이 꺼집니다.", scOffHint: "켜기를 누르면 다음 예정 시각에 실행됩니다.", scOffInvalid: "지난 시각의 예약입니다. 규칙을 바꾼 뒤 켜세요.",
    scKind: "반복", scKinds: { once: "한 번", interval: "일정 간격", daily: "매일", weekly: "매주" },
    scWhen: "실행 시각", scEvery: "간격", scUnits: { m: "분", h: "시간", d: "일" }, scDays: "요일", scTime: "시각",
    scAdd: "예약 추가", scChange: "규칙 바꾸기", scTurnOn: "켜기", scTurnOff: "끄기", scRemove: "예약 지우기", scSaveOn: "저장하고 켜기", scCancel: "취소",
    scChipOff: "예약 꺼짐", scChipRun: "예약 회차",
    qChip: "큐", qState: { off: "꺼짐", idle: "켜짐 · 대기", waiting: "켜짐 · 보낼 차례", usage: "켜짐 · 사용량 대기", running: "처리 중" },
    qTitle: "작업 큐", qReqTitle: "작업 큐 요청", qCount: (n) => `요청 ${n}`, qFrom: (n) => `← ${n}`, qAttempt: (a, m) => `${a}/${m}번째 시도`,
    qTrigger: (n) => `트리거 · ${n}`, qtChip: "트리거", qtTitle: "트리거",
    qtState: { running: "도는 중", on: "켜짐", failing: "켜짐 · 실패 중", paused: "큐 꺼짐 · 멈춤", off: "꺼짐", offFailures: "꺼짐 · 잇단 실패", offChanged: "꺼짐 · 내용 바뀜" },
    qtNext: (w) => `다음 ${w}`, qtFailures: (n, m) => `잇단 실패 ${n}/${m}`,
    qtLast: { ok: "성공", failed: "실패", timeout: "시간 초과", stopped: "멈춤", discarded: "버림", running: "도는 중" },
    qtLastLine: (w, st, c, s, i) => `최근 실행 ${w} · ${st} · 만든 ${c} · 건너뜀 ${s}${i ? ` · 잘못된 줄 ${i}` : ""}`,
    qtExit: (c) => `종료 코드 ${c}`, qtAppOnly: "트리거 편집·켜기·시험 실행은 앱 큐 상세에서만 합니다.",
    qHuman: "사람", qResult: { queued: (n) => `대기 ${n}번째`, running: "처리 중", failed: "실패", done: "큐 완료", stray: "처리되지 않음" },
    qText: { off: "꺼짐. 요청은 받아 두지만 처리하지 않습니다.", idle: "켜짐. 요청을 기다립니다.", waiting: "켜짐. 다음 요청을 보낼 차례입니다.", usage: "켜짐. 기다리는 요청이 있지만 담당 구독 사용량이 모자라 리셋을 기다립니다.", running: (t) => `"${t}" 처리 중` },
    qUsageWait: (w) => `${T.arUsageWaitDetail(w)} · ${w.resetsAtMs ? "리셋되면 스스로 이어 감" : `${fmtTime(w.until)}에 다시 확인`}`, qUsageOff: "사용량 대기 꺼짐 (한도에 가까워도 기다리지 않음)", qUsageLimits: (h, w) => `사용량 대기 한계선 · 5시간 ${h}% · 주간 ${w}%`, qTimeLimit: (m, h) => `처리 시간 제한 ${m}분 · 마감 ${h}분 전 인계 지시`, qDeadline: (h, d, sent) => `이 요청: ${sent ? `${h}에 인계 지시를 넣음` : `${h}에 인계 지시`} · ${d}에 마감`, qUsageUntil: (time) => `${time}에 이어 감`,
    qCounts: (p, f, d) => `대기 ${p} · 실패 ${f} · 완료 ${d}`, qMembers: (n) => `큐에 붙은 요청 (${n})`, qFailures: (n) => `최근 실패 (${n})`,
    qRejections: (n, u) => `재시도 한도 거절 ${n}건${u ? ` (확인 안 함 ${u})` : ""}`, qQueue: "큐", qRequester: "요청한 쪽", qRetryOf: "앞 시도",
    qDelivered: "보고 전달됨", qUndelivered: "보고 전달 전", qAppOnly: "작업 큐 켜기·끄기·거절 확인은 앱에서만 할 수 있습니다. 여기서 본문·담당을 고치면 큐가 꺼집니다.",
    qHowTo: (id) => `요청 넣기: office-task add --queue ${id} "<제목>" "<본문>"`, qMissing: "(지워진 큐)",
    qReasons: { "reported-failed": "작업자가 실패로 보고했습니다", "no-report": "작업자가 보고를 남기지 않았습니다", "permission-timeout": "권한 대기가 너무 길어 세션을 끊었습니다", "session-ended": "보고 전에 세션이 끝났습니다", "send-failed": "요청을 보내지 못했습니다", "app-restarted": "처리 중 앱이 두 번 다시 켜졌습니다", "time-limit": "처리 시간 제한을 넘겨 세션을 끊었습니다" },
    scRuleOnce: (w) => `한 번 · ${w}`, scRuleMin: (n) => `${n}분마다`, scRuleHour: (n) => `${n}시간마다`, scRuleDay: (n) => `${n}일마다`,
    scRuleDaily: (t) => `매일 ${t}`, scRuleWeekly: (d, t) => `매주 ${d} ${t}`,
    scHintOnce: "정한 시각에 이 업무를 담당 캐릭터에게 보내고 예약을 지웁니다.",
    scHintOncePlan: "정한 시각에 이 플랜의 자동 진행을 시작하고 예약을 지웁니다.",
    scHintRec: "반복 예약은 회차마다 새 카드로 복사해 실행합니다. 원본은 직접 보낼 수 없습니다.",
    scHintRecPlan: "반복 플랜 예약은 회차마다 루트와 단계를 모두 복사해 자동 진행합니다.",
    scInvalidPast: "지금보다 뒤의 시각을 고르세요.", scInvalidInterval: "간격은 5분에서 30일 사이여야 합니다.", scInvalidDays: "요일을 하나 이상 고르세요.", scInvalidTime: "시각을 입력하세요.",
    scSkipReasons: { missed: "예정 시각을 놓침", "previous-open": "지난 회차가 아직 끝나지 않음", "agent-working": "캐릭터가 작업 중", "agent-session": "터미널에 CLI가 열려 있음", blocked: "보내기 조건이 막힘", failed: "시작 실패" },
    // 보드 고르기·저장소별 묶기
    boardPick: "업무 보드: 호스트(🏠)나 연동된 클라이언트(💻)의 보드를 고릅니다",
    roBand: (when) => `끊김 · 읽기 전용 · ${when}`, copyAgo: (t) => `${t} 사본`, noCopy: "받은 사본 없음",
    agoNow: "방금", agoMin: (n) => `${n}분 전`, agoHour: (n) => `${n}시간 전`, agoDay: (n) => `${n}일 전`,
    roHint: "다시 붙으면 조작할 수 있습니다.",
    oldApp: (m) => `${m}의 Agent Office가 옛 버전이라 업무 보드를 볼 수 없습니다. 그 머신의 앱을 업데이트하세요.`,
    boardFailed: (m, e) => `${m} 보드를 불러오지 못했습니다: ${e}`,
    groupAssignee: "담당자별", groupRepo: "저장소별", groupHint: "업무를 담당자별로 묶거나 저장소별로 묶어 봅니다(캐릭터 목록의 머신별 | 저장소별과 함께 바뀝니다)",
    repoNone: "저장소 없음", repoField: "저장소", worktree: "워크트리", worktreeDirect: "저장소에서 바로",
    repoFieldHint: "다른 머신 캐릭터에게 맡길 때 그 머신의 이 저장소 클론에서 일합니다(앱 업무 패널에서 정합니다).",
    pmButton: "M↓ 마크다운 플랜", pmButtonHint: "마크다운 문서로 플랜 만들기·고치기",
    pmTitle: "마크다운 플랜 가져오기", pmEditTitle: "플랜을 마크다운으로 고치기",
    pmHint: "# 제목은 플랜 루트(플랜 메모), ## 제목은 단계이며 순서대로 앞 단계를 기다립니다. 템플릿에서 시작하세요. id가 있는 문서는 그 플랜을 고치고, 문서에서 뺀 단계는 지웁니다. 검사한 뒤 적용합니다.",
    pmTemplate: "템플릿 넣기", pmOpenFile: "파일 열기…", pmForce: "이미 진행한 단계도 고치기·지우기(--force)", pmCheck: "검사", pmApply: "적용", pmClose: "닫기",
    pmPlaceholder: "# 플랜 제목\n\n플랜 메모(목표·맥락)\n\n## 첫 단계\n\n할 일",
    pmRejected: (n) => `가져올 수 없습니다. 문제 ${n}개:`, pmNewPlan: (t) => `새 플랜 「${t}」`, pmUpdatePlan: (t) => `플랜 「${t}」 고치기`,
    pmCounts: (c, u, d, n) => `만들기 ${c} · 고치기 ${u} · 지우기 ${d} · 그대로 ${n}`, pmNoop: "바뀔 것이 없습니다.", pmRoot: "플랜 루트",
    pmCreated: (t) => `플랜 「${t}」을(를) 만들었습니다.`, pmUpdated: (t) => `플랜 「${t}」을(를) 고쳤습니다.`,
    pmLabel: "마크다운", pmEdit: "마크다운으로 고치기", pmDownload: ".md 내려받기", pmCopy: "복사",
    pmAtLine: (line, text) => `${line}번째 줄: ${text}`,
    pmFields: {"title": "제목", "body": "본문", "to": "담당", "cli": "CLI·모델", "after": "선행", "max-follow-ups": "후속 지시 한도", "permission-wait-minutes": "승인 대기"},
    pmIssues: {"too-large": "문서가 256 KiB를 넘습니다.", "control-char": "쓸 수 없는 제어 문자({{value}})가 있습니다. 탭과 줄바꿈만 됩니다.", "text-before-title": "# 플랜 제목보다 앞에 글이 있습니다. 문서는 # <플랜 제목>으로 시작해야 합니다.", "missing-title": "# <플랜 제목> 줄이 없습니다. 플랜 루트에 제목이 필요합니다.", "multiple-titles": "# 제목이 또 있습니다. 문서 하나에 플랜 하나입니다(단계는 ##, 글자 그대로 쓰려면 \\#).", "empty-title": "제목이 비어 있습니다.", "empty-plan-memo": "플랜 메모(# 제목 아래 글)가 비어 있습니다. 모든 단계가 받으니 목표와 맥락을 쓰세요.", "no-steps": "## 단계가 없습니다. 단계가 하나 이상 필요합니다.", "too-many-steps": "단계가 100개를 넘습니다.", "title-too-long": "제목이 1024바이트를 넘습니다.", "body-too-long": "본문이 64 KiB를 넘습니다.", "unclosed-fence": "여기서 연 코드 블록이 닫히지 않았습니다.", "unclosed-comment": "여기서 연 HTML 주석이 닫히지 않았습니다(-->).", "unclosed-meta": "여기서 연 메타데이터 블록이 닫히지 않았습니다.", "wrong-meta-block": "```{{value}} 블록 위치가 틀렸습니다. # 제목 아래는 ```plan, ## 단계 아래는 ```step입니다.", "bad-meta-line": "\"{{value}}\"은(는) 키: 값 모양이 아닙니다.", "unknown-key": "모르는 메타데이터 키 \"{{value}}\"입니다.", "duplicate-key": "메타데이터 키 \"{{value}}\"이(가) 두 번 나옵니다.", "bad-id": "\"{{value}}\"은(는) 업무 id가 아닙니다(영문·숫자·-·_).", "duplicate-id": "업무 id {{value}}이(가) 문서에 두 번 나옵니다.", "bad-cli": "모르는 cli \"{{value}}\"입니다. claude·codex·agy·kilo·pi 중 하나를 쓰세요.", "needs-cli": "model·effort를 쓰려면 cli도 정해야 합니다.", "bad-value": "값 \"{{value}}\"이(가) 올바르지 않습니다.", "bad-limit": "자동 진행 한도가 범위를 벗어났습니다(max-follow-ups 0~99, permission-wait-minutes 1~1440, 또는 inherit).", "bad-key": "단계 key \"{{value}}\"은(는) 영문·숫자·-·_로 64자까지 씁니다.", "duplicate-step-key": "단계 key \"{{value}}\"을(를) 두 단계가 씁니다.", "unknown-after": "after: \"{{value}}\"은(는) 이 문서의 단계 key·id도, 보드의 업무도 아닙니다.", "self-after": "단계가 자기 자신을 기다릴 수 없습니다.", "after-root": "단계가 플랜 루트를 기다릴 수 없습니다.", "after-removed": "after: {{value}}은(는) 이 문서가 빼는 이 플랜의 단계입니다.", "cycle": "선행 관계가 {{value}}을(를) 거쳐 돌고 있습니다.", "unknown-assignee": "이름이나 id가 \"{{value}}\"인 캐릭터가 없습니다.", "ambiguous-assignee": "\"{{value}}\" 이름의 캐릭터가 여럿입니다. id를 쓰세요.", "unknown-id": "보드에 업무 {{value}}이(가) 없습니다. 새로 만들려면 id 줄을 지우세요.", "not-plan-root": "{{value}}은(는) 보드에 있지만 플랜 루트가 아닙니다.", "not-in-plan": "{{value}}은(는) 보드에 있지만 이 플랜의 단계가 아닙니다.", "step-is-root": "{{value}}은(는) 플랜 루트라 단계가 될 수 없습니다.", "history-step": "단계 {{value}}은(는) 이미 보낸 적이 있습니다(진행 이력). 고치거나 지우려면 '이미 진행한 단계도 고치기'(--force)를 켜세요.", "current-step": "단계 {{value}}은(는) 지금 자동 진행 중이라 플랜 가져오기로는 바꾸지 않습니다(--force로도). office-task edit·report로 바꾸거나 플랜을 먼저 멈추세요.", "external-dependents": "플랜 밖 업무가 {{value}}을(를) 기다립니다. 지우면 그 선행이 풀립니다.", "not-found": "보드에 업무 {{value}}이(가) 없습니다.", "not-a-plan": "{{value}}은(는) 플랜 루트(단계를 기다리는 --plan 업무)가 아닙니다.", "unsafe-body": "업무 {{value}}의 글이 마크다운으로 되돌아오지 않습니다(닫히지 않은 코드 블록?)."},
  },
  en: {
    newWork: "+ New task", resumeNew: "+ Resume draft", newWorkTitle: "New task",
    emptyBoard: "No tasks yet. Click '+ New task' to create one.",
    emptyGroup: "No open tasks.", pvOpen: "Click to open the assignee's conversation log",
    pickHint: "Pick a task on the left or click '+ New task'.",
    unassigned: "Unassigned", missingAgent: "Deleted character", missingWork: "(deleted task)", homeFolder: "Home",
    status: { review: "Review", in_progress: "In progress", todo: "To do", done: "Done" },
    planChip: "Plan", rootRuns: "Includes root", rootRunsHint: "Runs the root task as the final step after prerequisites",
    planToggle: "Toggle plan steps",
    unsaved: "Unsaved", blockedBy: (titles) => `Waiting: ${titles}`, dependents: (n) => `${n} dependent(s)`,
    waitingHuman: "⚠ Needs answer",
    openChat: "💬 Conversation", openChatAnswer: "Answer in conversation →",
    historyTitle: "Work conversation log", historyShow: "Show", historyHide: "Hide",
    historyHint: (n) => `See the conversation of the ${n} session(s) that worked on this task, like a character's conversation log.`,
    historyNone: "No conversation was found for this task. Session logging may have been off, or the logs are past the 30-day retention.",
    attentionBanner: (name, msg) => `${name} is waiting for an answer${msg ? `: ${msg}` : ""}`,
    doneMore: (n) => `Show all completed tasks (${n} more)`,
    copyId: "Copy ID",
    title: "Title", titlePh: "Leave blank to use the first line of the body", body: "Body", bodyPh: "Details, goals, constraints (optional)",
    assignee: "Assignee", statusLabel: "Status",
    repoHome: "No repository", repoMissing: "not on this machine", repoMissingThere: "not on that machine", repoPick: "Pick a repository…", repoRequired: "A new task needs a repository (pick ‘No repository’ to work without one).",
    repoStart: "▶ Start in repo", repoNew: "＋ New task", repoOpenHint: "Open this repository in the Repositories tab", repoBranch: "Branch",
    worktreeMode: "Start in", worktreeFollow: (m) => `Default (${m})`, worktreeThere: "that machine's setting", worktreeOn: "A task worktree", worktreeOff: "The repository directly",
    worktreeHint: "The default comes from the repository's setting (app Settings → repository list), or else the app option.", defaultCheckout: (name) => `Default checkout · ${name}`,
    sessionOpen: "Click to open this character's terminal (conversation log)", sessionSub: "Live session working on this task",
    workingTitle: "Working now", workingHint: "Click to open that character", workingPhase: { working: "Working", human: "Needs answer" },
    assigneeNow: "Current assignee", assigneeLast: "Last assignee", noOne: "none", pickOnStart: "picked when started",
    startSend: (t) => `Send · ${t}`, startPlan: (t) => `Start auto-run · ${t}`, startSchedule: (t) => `Turn on schedule · ${t}`, startRepo: (n) => `Start in ${n}`,
    createSend: "Create & send", runnerNow: (n) => `runner ${n}`,
    agentOverride: "CLI override", useProfileDefault: "Use profile default", effectiveAgent: (a) => `Effective: ${a}`,
    model: "Model", cliDefault: "CLI default", modelsLoading: "Loading models…", modelsFailed: "Couldn't load models", retry: "Retry",
    effort: "Effort",
    dependsOn: "Prerequisites", noDeps: "No prerequisites.", addDep: "+ Add prerequisite…", noDepCand: "No eligible prerequisites",
    planRoot: "Plan root (notes only)", planRootOn: "Auto-run runs prerequisites in order and uses this root as plan notes only.", planRootOff: "Runs this root task as the final step after prerequisites finish.",
    limitsTitle: "Auto-run limits", limitsHint: "Leave blank to inherit from plan root or defaults (3 follow-ups · 10 min wait).",
    maxFollowUps: "Max follow-ups (0–99)", permWait: "Approval/question wait (min, 1–1440)", inheritPh: "Inherit/default",
    add: "Add", save: "Save", revert: "Revert", discard: "Discard draft", deleteBtn: "Delete",
    edit: "Edit", cancelEdit: "Cancel editing", noBody: "No description.",
    viewLimits: (f, w) => [f != null && `up to ${f} follow-ups`, w != null && `waits ${w} min for approvals`].filter(Boolean).join(" · "),
    markDone: "Done", send: "Send", saveAndSend: "Save & send", sending: "Sending…", restartSend: "Restart & send",
    moveUp: "↑ Up", moveDown: "↓ Down",
    arTitle: "Auto-run", arChip: { running: "Auto-running", paused: "Paused", finished: "Auto-run done", usageWait: "Usage wait" },
    arIdle: (n, name) => `${name} will run ${n} remaining task(s) in order. If the judge call fails, another CLI (Claude, Codex or Pi) retries it.`,
    arRunning: (title) => `Running: ${title}`, arPreparing: "Preparing next task…",
    arFollowUps: (c, m) => `Follow-ups ${c}/${m}`,
    arFinished: "All steps finished.", arFinishedWithRoot: "All steps including root finished.", arFinishedByRoot: "Ended because root was marked done.",
    arJudge: (cli) => `Last judge ${cli}`,
    arProgress: (d, t) => `Progress ${d}/${t}`, arCost: (c) => `Judge cost ${c}`,
    arUsageGuard: "Usage guard (wait for reset if projected over 95%)",
    arUsageWaitDetail: (w) => `${w.provider === "codex" ? "Codex" : "Claude"} ${S.win[w.kind] || w.kind}${w.label ? ` · ${w.label}` : ""} est. ${Math.round(w.nowPercent)}%${w.addPercent != null ? ` (+${Math.round(w.addPercent)}%p)` : ""} / limit ${w.limit}%${w.resetsAtMs ? ` · resets ${fmtTime(w.resetsAtMs)}` : ""}`,
    arStart: "Start auto-run", arPause: "Pause", arResume: "Resume", arSkipWait: "Continue without waiting", arEnd: "End", arClear: "Clear log",
    arEndHint: "Ending only clears the auto-run record; task statuses stay as-is.",
    arOpenBusy: (title) => `Open active plan (${title})`,
    arLog: (n) => `Run log (${n})`, arViaCtl: "via CLI",
    arReasons: {
      "human-input": "Paused because of unsent human input in the terminal",
      "session-ended": "Paused because the session ended",
      "send-failed": "Paused because sending the task failed",
      "judge-failed": "Paused because the judge call failed",
      "followup-limit": (max) => `Paused at follow-up limit (${max})`,
      "judge-stop": "Judge asked for human input",
      "task-busy": "Paused because the task was already busy",
      "task-changed": "Paused because the task changed mid-run",
      "app-restarted": "Paused after app restart",
      user: "Paused by user",
      "ctl-pause": "Paused via CLI",
      escalated: "Escalated to human by CLI",
      "permission-timeout": "Paused after waiting too long for approval/answer",
      "usage-wait": "Waiting for usage window reset",
    },
    arLogKinds: {
      start: () => "Started auto-run",
      send: (t) => `Sent: ${t}`,
      next: (t) => `Accepted: ${t}`,
      followup: (t) => `Follow-up: ${t}`,
      pause: () => "Paused",
      resume: () => "Resumed",
      finish: () => "Finished",
      "human-done": (t) => `Marked done by human: ${t}`,
      "root-done": () => "Ended on root done",
    },
    scTitle: "Schedule", scNone: "No schedule.", scOn: "On", scOff: "Off",
    scNext: (w) => `Next run: ${w}`, scLastRun: (w) => `Last run: ${w}`,
    scLastSkip: (w, r) => `Last skipped (${w}): ${r}`,
    scOffDone: "Schedules are turned off when done.", scOffHint: "Turn on to run at the next scheduled time.", scOffInvalid: "This time has passed. Change the rule first.",
    scKind: "Repeat", scKinds: { once: "Once", interval: "Interval", daily: "Daily", weekly: "Weekly" },
    scWhen: "When", scEvery: "Every", scUnits: { m: "min", h: "hr", d: "day" }, scDays: "Days", scTime: "Time",
    scAdd: "Add schedule", scChange: "Change rule", scTurnOn: "Turn on", scTurnOff: "Turn off", scRemove: "Remove", scSaveOn: "Save & turn on", scCancel: "Cancel",
    scChipOff: "Schedule off", scChipRun: "Scheduled run",
    qChip: "Queue", qState: { off: "Off", idle: "On · idle", waiting: "On · next up", usage: "On · usage wait", running: "Running" },
    qTitle: "Work queue", qReqTitle: "Work queue request", qCount: (n) => `${n} req.`, qFrom: (n) => `← ${n}`, qAttempt: (a, m) => `try ${a} of ${m}`,
    qTrigger: (n) => `Trigger · ${n}`, qtChip: "Trigger", qtTitle: "Trigger",
    qtState: { running: "Running", on: "On", failing: "On · failing", paused: "Queue off · paused", off: "Off", offFailures: "Off · repeated failures", offChanged: "Off · changed" },
    qtNext: (w) => `next ${w}`, qtFailures: (n, m) => `${n}/${m} failures in a row`,
    qtLast: { ok: "OK", failed: "Failed", timeout: "Timed out", stopped: "Stopped", discarded: "Discarded", running: "Running" },
    qtLastLine: (w, st, c, s, i) => `Last run ${w} · ${st} · ${c} created · ${s} skipped${i ? ` · ${i} bad line(s)` : ""}`,
    qtExit: (c) => `exit ${c}`, qtAppOnly: "Editing, turning on and test-running the trigger is done in the app's queue details.",
    qHuman: "a person", qResult: { queued: (n) => `#${n} in line`, running: "Running", failed: "Failed", done: "From queue", stray: "Not handled" },
    qText: { off: "Off. Requests are kept but not handled.", idle: "On. Waiting for requests.", waiting: "On. The next request is about to be sent.", usage: "On. Requests are waiting, but the assignee's subscription usage is running short, so the queue waits for the reset.", running: (t) => `Working on "${t}"` },
    qUsageWait: (w) => `${T.arUsageWaitDetail(w)} · ${w.resetsAtMs ? "resumes by itself after the reset" : `checks again at ${fmtTime(w.until)}`}`, qUsageOff: "Usage guard off (does not wait near the limit)", qUsageLimits: (h, w) => `Usage guard stops at · 5-hour ${h}% · weekly ${w}%`, qTimeLimit: (m, h) => `Time limit ${m} min · handoff ${h} min before the deadline`, qDeadline: (h, d, sent) => `This request: ${sent ? `handoff sent at ${h}` : `handoff at ${h}`} · deadline ${d}`, qUsageUntil: (time) => `resumes at ${time}`,
    qCounts: (p, f, d) => `Waiting ${p} · Failed ${f} · Done ${d}`, qMembers: (n) => `Requests in the queue (${n})`, qFailures: (n) => `Recent failures (${n})`,
    qRejections: (n, u) => `${n} retry-limit rejection(s)${u ? ` (${u} unseen)` : ""}`, qQueue: "Queue", qRequester: "From", qRetryOf: "Previous try",
    qDelivered: "report delivered", qUndelivered: "report not yet delivered", qAppOnly: "Turning a work queue on or off and marking rejections seen is only done in the app. Editing the body or assignee here turns the queue off.",
    qHowTo: (id) => `Add a request: office-task add --queue ${id} "<title>" "<body>"`, qMissing: "(deleted queue)",
    qReasons: { "reported-failed": "The worker reported it as failed", "no-report": "The worker left no report", "permission-timeout": "A permission prompt waited too long, so the session was stopped", "session-ended": "The session ended before a report", "send-failed": "The request could not be sent", "app-restarted": "The app restarted twice while it ran", "time-limit": "It ran past the time limit, so the session was stopped" },
    scRuleOnce: (w) => `Once · ${w}`, scRuleMin: (n) => `Every ${n}m`, scRuleHour: (n) => `Every ${n}h`, scRuleDay: (n) => `Every ${n}d`,
    scRuleDaily: (t) => `Daily ${t}`, scRuleWeekly: (d, t) => `Weekly ${d} ${t}`,
    scHintOnce: "Sends this task at the scheduled time and clears the schedule.",
    scHintOncePlan: "Starts auto-run for this plan at the scheduled time and clears the schedule.",
    scHintRec: "Recurring tasks clone a new card for each run; templates can't be sent directly.",
    scHintRecPlan: "Recurring plans clone the root and all steps for each run.",
    scInvalidPast: "Pick a time in the future.", scInvalidInterval: "Interval must be between 5 minutes and 30 days.", scInvalidDays: "Pick at least one day.", scInvalidTime: "Enter a time.",
    scSkipReasons: { missed: "Missed scheduled time", "previous-open": "Previous run still open", "agent-working": "Character is working", "agent-session": "CLI is open in terminal", blocked: "Send blocked", failed: "Failed to start" },
    boardPick: "Task board: pick the host's (🏠) board or a linked client's (💻)",
    roBand: (when) => `Offline · read-only · ${when}`, copyAgo: (t) => `copy from ${t}`, noCopy: "no copy received",
    agoNow: "just now", agoMin: (n) => `${n}m ago`, agoHour: (n) => `${n}h ago`, agoDay: (n) => `${n}d ago`,
    roHint: "Controls come back when it reconnects.",
    oldApp: (m) => `${m} runs an older Agent Office that can't share its task board. Update the app on that machine.`,
    boardFailed: (m, e) => `Couldn't load the board of ${m}: ${e}`,
    groupAssignee: "By assignee", groupRepo: "By repository", groupHint: "Group tasks by assignee or by repository (switches together with the character list's By machine | By repository)",
    repoNone: "No repository", repoField: "Repository", worktree: "worktree", worktreeDirect: "in the repository",
    repoFieldHint: "When given to a character on another machine, the work happens in that machine's clone of this repository (set in the app's task panel).",
    pmButton: "M↓ Markdown plan", pmButtonHint: "Create or edit a plan from a Markdown document",
    pmTitle: "Import Markdown plan", pmEditTitle: "Edit plan as Markdown",
    pmHint: "# title is the plan root (the plan memo); each ## title is a step that waits on the one before it. Start from the template. A document with an id updates that plan and deletes steps it leaves out. Check, then apply.",
    pmTemplate: "Insert template", pmOpenFile: "Open file…", pmForce: "Also change or remove steps that already ran (--force)", pmCheck: "Check", pmApply: "Apply", pmClose: "Close",
    pmPlaceholder: "# Plan title\n\nPlan memo (goal, context)\n\n## First step\n\nWhat to do",
    pmRejected: (n) => `Can't import: ${n} problem(s):`, pmNewPlan: (t) => `New plan “${t}”`, pmUpdatePlan: (t) => `Update plan “${t}”`,
    pmCounts: (c, u, d, n) => `${c} created · ${u} updated · ${d} deleted · ${n} unchanged`, pmNoop: "Nothing to change.", pmRoot: "plan root",
    pmCreated: (t) => `Created the plan “${t}”.`, pmUpdated: (t) => `Updated the plan “${t}”.`,
    pmLabel: "Markdown", pmEdit: "Edit as Markdown", pmDownload: "Download .md", pmCopy: "Copy",
    pmAtLine: (line, text) => `Line ${line}: ${text}`,
    pmFields: {"title": "title", "body": "text", "to": "assignee", "cli": "CLI/model", "after": "prerequisites", "max-follow-ups": "follow-up limit", "permission-wait-minutes": "approval wait"},
    pmIssues: {},
  },
}[L];

const WORK_STATUS_ORDER = ["review", "in_progress", "todo", "done"];
const WORK_CLIS = ["claude", "codex", "agy", "kilo", "pi"];
const EFFORTS = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh", "max"],
  agy: ["low", "medium", "high"],
  kilo: [],
  pi: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
};
const AUTO_RUN_LIMITS = { maxFollowUps: { min: 0, max: 99, def: 3 }, permissionWaitMinutes: { min: 1, max: 1440, def: 10 } };
const SCHEDULE_MIN = 5, SCHEDULE_MAX = 30 * 24 * 60;
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const UNIT_MINUTES = { m: 1, h: 60, d: 1440 };
const MISSING_ASSIGNEE = "__missing__";
const COLLAPSE_KEY = "agent-office-web-dash-task-groups";

// ── 로컬 상태 (폴링 시 유지) ──
let allDone = false;
let creating = false;
// 배지에서 연 업무가 고른 보드에 없을 때 찾아볼 보드(`{ id, board }`). 다른 머신 캐릭터가 호스트에서 받은 업무.
let fallback = null;
// 업무를 연 시각. 그 뒤에 받은 보드 사본으로만 "그 보드에 없다"를 판단한다(들고 있던 옛 사본에는 새 업무가 없을 수 있다).
let selectAt = 0;
let lastBoardKey = "";
let createDraft = null;
// 마크다운 플랜 화면(`{ board, text, force, checked, busy, editing }`). 보드마다 하나이고 업무를 고르면 닫는다.
let planMd = null;
const edits = new Map(); // itemId -> partial patch
// 기존 업무는 읽기 보기로 열고, 수정을 누른 업무만 편집 폼으로 연다(저장 안 한 초안이 있으면 바로 편집 폼). 다른 업무를 고르면 비운다.
const editing = new Set(); // itemId
const schedEditors = new Map(); // itemId -> { open, draft }
const usageGuardPicks = new Map(); // itemId -> boolean
const needRestart = new Set(); // itemId
const busyOps = new Set(); // itemId or "create"
const modelCache = new Map(); // cli -> { status: "loading"|"ready"|"failed", list: [] }
const logOpen = new Set(); // itemId
const limitsOpen = new Set(); // itemId or "__new__"
const doneGroupOpen = new Set(); // groupKey
let collapsed = new Set((() => { try { return JSON.parse(load(COLLAPSE_KEY) || "[]"); } catch (_) { return []; } })());
let lastListKey = "";

function saveCollapsed() { store(COLLAPSE_KEY, JSON.stringify([...collapsed])); }
function setGroupCollapsed(key, isCollapsed) {
  if (isCollapsed) collapsed.add(key); else collapsed.delete(key);
  saveCollapsed();
}

// ── 보드 (이 머신 | 다른 머신) ──
// 다른 머신 보드는 호스트가 들고 있는 사본이다. 담당 id는 dash.js가 받을 때 `기기id:캐릭터id`로 바꿔 둔다.
function boardId() { const d = D.getTasks(); return d ? d.board || "" : D.taskBoard(); }
function remoteBoard() { return !!boardId(); }
/** 끊긴 머신(사본만)이거나 못 읽는 머신 보드 — 조작 단추를 끈다. */
function readOnly() { const d = D.getTasks(); return !!(d && d.board && (d.readOnly || d.error)); }
/** 업무 경로 + 고른 보드(`?machine=`). */
function bq(path) { const b = boardId(); return b ? `${path}?machine=${encodeURIComponent(b)}` : path; }
/** 이 보드 머신의 캐릭터인가(이 머신 보드면 이 머신 캐릭터, 다른 머신 보드면 그 머신 캐릭터). */
function isHere(c) {
  const b = boardId();
  return b ? !!(c && c.remote && c.machine && c.machine.id === b) : !!(c && !c.remote);
}
/** 이 보드의 담당 후보. 다른 머신 보드는 그 머신 캐릭터(명단에 아직 없으면 사본의 `agents`로 채운다). */
function boardChars() {
  const d = D.getTasks();
  if (!d || !d.board) return D.getChars() || [];
  const mine = (D.getAllChars() || []).filter((c) => c.remote && c.machine && c.machine.id === d.board);
  for (const a of d.agents || []) {
    if (!mine.some((c) => c.agentId === a.remoteId)) mine.push({ agentId: a.remoteId, name: a.name, remote: true, machine: { id: d.board, name: (d.machine || {}).name || "", online: !!d.online } });
  }
  return mine;
}
/** 읽기 전용 보드면 안의 입력·단추를 끈다(`data-ro-ok` 단추는 둔다 — 고르기·닫기 같은 보기 조작). */
function roLock(node) {
  if (!readOnly()) return node;
  for (const x of node.querySelectorAll("input, select, textarea, button")) if (!x.hasAttribute("data-ro-ok")) x.disabled = true;
  return node;
}
function agoText(ms) {
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (m < 1) return T.agoNow;
  if (m < 60) return T.agoMin(m);
  if (m < 1440) return T.agoHour(Math.floor(m / 60));
  return T.agoDay(Math.floor(m / 1440));
}
function switchBoard(id) {
  if ((id || "") === boardId()) return;
  D.setTaskBoard(id);
  view.task = null;
  creating = false;
  allDone = false;
  fallback = null;
  D.render();
  D.refreshNow();
}
function localBoard() { return !remoteBoard(); }
/** 보드 머신 등록부에 없는 저장소 표시. */
function missingText() { return localBoard() ? T.repoMissing : T.repoMissingThere; }
/** 새 업무 흐름(저장소 칸·저장소별 묶음·시작할 때 담당 고르기)을 쓰는 보드: 이 머신 보드와, 시작 조작(`ops`의 `start`)을
 *  받는 새 앱의 다른 머신 보드(앱 RemoteBoardView `pickAtStart`와 같은 기준). 옛 앱 보드만 담당 칸 + 담당자별 토글이 남는다. */
function newFlow() {
  if (localBoard()) return true;
  const d = D.getTasks();
  return !!(d && Array.isArray(d.ops) && d.ops.includes("start"));
}
function byRepo() { return newFlow() || D.groupBy() === "repo"; }
/** 다른 머신 보드의 그 머신(`/state` machines 항목). */
function boardMachine() { const b = boardId(); return b ? (D.getMachines() || []).find((m) => m.id === b) || null : null; }
/** 보드 머신의 등록부 저장소(위층부터). 이 머신은 저장소 탭 요약, 다른 머신은 그 머신이 보낸 층 목록(`floors`, 아래층부터)이다. */
function boardRepos() {
  if (localBoard()) return registryRepos();
  const floors = (boardMachine() || {}).floors || [];
  // 층 id를 보내지 않는 앱이면 key로 고르고 업무에는 key만 싣는다(`noId`).
  return floors.map((f, i) => ({ id: f.id || "key:" + f.key, noId: !f.id, key: f.key, name: f.name || f.key, kind: f.kind, folder: f.kind === "folder", note: f.note, order: i })).reverse();
}
/** 등록부 저장소(위층부터). 저장소 탭 요약(`D.repos.summary()`)을 빌려 쓴다. 아직 없으면 받아 오고 목록을 다시 그린다. */
let repoFetching = false;
function registryRepos() {
  const sum = D.repos && D.repos.summary ? D.repos.summary() : null;
  if (!sum && D.repos && D.repos.ensure && !repoFetching) {
    repoFetching = true;
    Promise.resolve(D.repos.ensure()).catch(() => {}).finally(() => { repoFetching = false; if (D.repos.summary && D.repos.summary()) refreshListOnly(); });
  }
  return sum && sum.repos ? [...sum.repos].sort((a, b) => (b.order || 0) - (a.order || 0)) : [];
}
function registryEntry(repo) {
  if (!repo || repo.none) return null;
  const reg = boardRepos();
  if (repo.repoId) return reg.find((r) => r.id === repo.repoId && r.key === repo.key);
  const matches = reg.filter((r) => r.key === repo.key);
  return matches.find((r) => !r.alternate) || matches.sort((a, b) => a.id.localeCompare(b.id))[0];
}
/** 업무가 워크트리를 정하지 않았을 때 따르는 값: 저장소 기본값 → 이 머신 옵션(없으면 워크트리). 다른 머신 보드는 모른다(null). */
function repoWorktreeDefault(entry) {
  if (entry && typeof entry.worktree === "boolean") return entry.worktree;
  if (!localBoard()) return null;
  const sum = D.repos && D.repos.summary ? D.repos.summary() : null;
  return !sum || sum.worktreeDefault !== false;
}
/** 업무 저장소의 워크트리 표시(정하지 않았으면 빈 문자열). */
function worktreeText(r) { return r.worktree === true ? T.worktree : r.worktree === false ? T.worktreeDirect : ""; }
/** 묶음 머리의 저장소 이름: 이름·주소가 같은 체크아웃이 또 있으면 경로까지. 폴더 메모는 따로 그린다. */
function repoDisplayName(reg, entry) {
  return reg.some((r) => r.id !== entry.id && (r.key === entry.key || r.name === entry.name))
    ? `${entry.name} · ${entry.path || entry.key}` : entry.name;
}
/** 고르기 목록의 글 한 줄: `이름 — 폴더 메모 · 경로`(앱 workPlace.ts repoOptionLabel과 같다). */
function repoOptionLabel(reg, entry) {
  const name = repoDisplayName(reg, entry);
  return entry.note ? `${entry.name} — ${entry.note}${name.slice(entry.name.length)}` : name;
}
/** 업무 저장소(`repoRef`)의 이름과 폴더 메모. */
function repoRefText(ref) { return ref.note ? `${ref.name} — ${ref.note}` : ref.name; }
const HOME_KEY = "__none__";
const KEEP_KEY = "__keep__";
const defaultChoice = (key) => "__default__:" + key;
function repoChoice(value, isNew, current, defaults) {
  const r = value.repo;
  if (!r) return isNew ? "" : HOME_KEY;
  if (r.none) return HOME_KEY;
  if (!current) return KEEP_KEY;
  return !r.repoId && defaults.some((e) => e.id === current.id) ? defaultChoice(current.key) : current.id;
}
function repoFromChoice(choice, cur) {
  if (choice === HOME_KEY) return { none: true };
  if (!choice || choice === KEEP_KEY) return cur;
  const key = choice.startsWith("__default__:") ? choice.slice("__default__:".length) : "";
  const entry = key ? registryEntry({ key }) : boardRepos().find((r) => r.id === choice);
  if (!entry) return cur;
  const keep = cur && (cur.key === entry.key) ? Object.fromEntries(
    ["subpath", "branch", "worktree"].filter((k) => cur[k] !== undefined).map((k) => [k, cur[k]])
  ) : {};
  return { key: entry.key, ...(key || entry.noId ? {} : { repoId: entry.id }), ...keep };
}
/** 새 업무는 저장소가 있어야 한다(새 흐름 보드). */
function repoOk(value, isNew) { return !isNew || !newFlow() || !!value.repo; }

// ── 순수 계산 (데스크톱 workpanels 로직 미러) ──
function allItems() {
  const d = D.getTasks();
  if (!d) return [];
  return [...(d.open || []), ...(d.done || [])];
}
function itemById(id) { return allItems().find((i) => i.id === id); }
function charsMap() {
  // 다른 머신 캐릭터에게 맡긴 업무도 그 캐릭터 묶음에 보이게 넣는다(앱에서 맡긴 것).
  const m = new Map();
  for (const c of D.getAllChars() || []) m.set(c.agentId, c);
  for (const c of boardChars()) if (!m.has(c.agentId)) m.set(c.agentId, c);
  return m;
}
/** 업무의 저장소: 업무에 정한 저장소(서버가 붙인 `repoRef`, 저장소 없음이면 null)가 먼저, 정하지 않은 옛 업무는 담당 캐릭터의 지금 저장소. */
function itemRepo(item, cmap) {
  if (item.repoRef) return item.repoRef.key ? item.repoRef : null;
  const c = item.assigneeAgentId && cmap.get(item.assigneeAgentId);
  return (c && D.repoOf(c)) || null;
}
function repoKey(item, cmap) { const r = itemRepo(item, cmap); return "repo:" + (r ? r.id || r.key : ""); }
/** 묶음 키: 담당자별이면 담당 캐릭터, 저장소별이면 `repo:<key>`. */
function groupKeyOf(item, cmap) { return byRepo() ? repoKey(item, cmap) : assigneeKey(item, cmap); }
function workItemTitle(item) {
  const t = (item.title || "").trim();
  if (t) return t;
  const line = (item.body || "").split("\n").map((l) => l.trim()).find(Boolean) || "";
  return line.length > 80 ? line.slice(0, 80) + "…" : line;
}
function hasWorkContent(item) { return !!((item.title || "").trim() || (item.body || "").trim()); }
function workAgentLabel(agent) {
  if (!agent || !agent.cli) return "claude";
  return [agent.cli, agent.model, agent.effort].filter(Boolean).join(" / ");
}
function sameVal(a, b) { return JSON.stringify(a ?? null) === JSON.stringify(b ?? null); }
function hasDraftChanges(item, patch) {
  if (!patch) return false;
  for (const [k, v] of Object.entries(patch)) {
    if (k === "dependsOn") {
      if (!sameVal(v && v.length ? v : [], item.dependsOn && item.dependsOn.length ? item.dependsOn : [])) return true;
    } else if (k === "plan") {
      if (!!v !== !!item.plan) return true;
    } else if (!sameVal(v, item[k])) return true;
  }
  return false;
}
function validLimit(key, val) {
  if (val == null || val === "") return true;
  const { min, max } = AUTO_RUN_LIMITS[key];
  return typeof val === "number" && Number.isInteger(val) && val >= min && val <= max;
}
function validWorkLimits(v) { return validLimit("maxFollowUps", v.maxFollowUps) && validLimit("permissionWaitMinutes", v.permissionWaitMinutes); }
function effectiveLimit(key, root, task) {
  const o = task && task[key], p = root && root[key];
  if (o != null && validLimit(key, o)) return o;
  return p != null && validLimit(key, p) ? p : AUTO_RUN_LIMITS[key].def;
}
function reaches(from, target, byId) {
  const seen = new Set();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop();
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const it = byId.get(id);
    if (it && it.dependsOn) stack.push(...it.dependsOn);
  }
  return false;
}
function pendingPrerequisites(item, items) {
  const byId = new Map(items.map((i) => [i.id, i]));
  return (item.dependsOn || []).map((id) => byId.get(id)).filter((o) => o && o.status !== "done");
}
function dependencyCandidates(id, dependsOn, items) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const deps = dependsOn || [];
  return items.filter((it) => it.id !== id && it.status !== "done" && !deps.includes(it.id) && !(id && reaches(it.id, id, byId)));
}
function dependentCount(id, items) { return items.filter((i) => (i.dependsOn || []).includes(id)).length; }
function planItems(root, items) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const members = new Map();
  const stack = [...(root.dependsOn || [])];
  while (stack.length) {
    const id = stack.pop();
    const it = byId.get(id);
    if (!it || id === root.id || members.has(id)) continue;
    members.set(id, it);
    if (it.dependsOn) stack.push(...it.dependsOn);
  }
  const rank = (it) => (it.status === "done" ? 0 : 1) * 1e9 + (it.order || 0);
  const placed = new Set();
  const ordered = [];
  let rest = [...members.values()];
  while (rest.length) {
    const ready = rest.filter((it) => (it.dependsOn || []).every((id) => !members.has(id) || placed.has(id)));
    const batch = (ready.length ? ready : rest).sort((a, b) => rank(a) - rank(b)).slice(0, 1);
    for (const it of batch) { placed.add(it.id); ordered.push(it); }
    rest = rest.filter((it) => !placed.has(it.id));
  }
  return ordered;
}
function runSteps(root, items) {
  const plan = planItems(root, items);
  return root.plan || !plan.length ? plan : [...plan, root];
}
function assigneeKey(item, cmap) {
  if (!item.assigneeAgentId) return "";
  return cmap.has(item.assigneeAgentId) ? item.assigneeAgentId : MISSING_ASSIGNEE;
}
function compareWorkOrder(a, b) {
  return (b.order || 0) - (a.order || 0) || (a.status === "done" ? (b.updatedAt || 0) - (a.updatedAt || 0) : (b.createdAt || 0) - (a.createdAt || 0));
}
// 담당자별: 루트와 같은 담당(또는 미배정) 단계만 루트 밑에 둔다. 저장소별: 단계는 모두 루트 밑(묶음이 갈라지지 않게).
function planLayout(items, cmap) {
  const waitedOn = new Set(items.flatMap((i) => i.dependsOn || []));
  const roots = items.filter((i) => i.status !== "done" && i.dependsOn && i.dependsOn.length && !waitedOn.has(i.id))
    .sort(compareWorkOrder);
  const members = new Map();
  const claimed = new Set();
  const all = byRepo();
  for (const root of roots) {
    const plan = planItems(root, items);
    if (!plan.length) continue;
    const key = assigneeKey(root, cmap);
    const moved = plan.filter((it) => !claimed.has(it.id) && (all || assigneeKey(it, cmap) === key || assigneeKey(it, cmap) === ""));
    for (const it of moved) claimed.add(it.id);
    members.set(root.id, moved);
  }
  return { members, claimed };
}
// 플랜 하위 작업 중 연속된 완료(done) 작업끼리 따로 묶어 접는다.
function planMemberRuns(members) {
  const runs = [];
  for (const item of members) {
    if (item.status === "done") {
      const prev = runs[runs.length - 1];
      if (prev && prev.kind === "done") prev.items.push(item);
      else runs.push({ kind: "done", items: [item] });
    } else {
      runs.push({ kind: "item", item });
    }
  }
  return runs;
}
function isRecurring(item) { return !!(item.schedule && item.schedule.rule && item.schedule.rule.kind !== "once"); }
// ── 작업 큐(앱 workQueueView.ts와 같은 규칙). 웹은 보기만 한다: 켜기·끄기·거절 확인은 앱에서만. ──
const MAX_QUEUE_ATTEMPTS = 3;
function queueArrival(a, b) { return (a.createdAt || 0) - (b.createdAt || 0) || (a.order || 0) - (b.order || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }
function queueMembers(root, items) { return items.filter((i) => i.queueRoot === root.id && i.status !== "done").sort(queueArrival); }
function queueState(root, items) {
  const q = root.queue || {};
  if (q.current) return "running";
  if (!q.enabled) return "off";
  if (!queueMembers(root, items).some((i) => i.status === "todo")) return "idle";
  return q.usageWait ? "usage" : "waiting";
}
function latestQueueFailure(root, taskId) {
  const f = (root && root.queue && root.queue.failures) || [];
  for (let i = f.length - 1; i >= 0; i--) if (f[i].taskId === taskId) return f[i];
  return null;
}
function queueRequestResult(item, items) {
  const root = items.find((i) => i.id === item.queueRoot);
  if (item.status === "done") return { kind: "done", root };
  if (!root || !root.queue) return { kind: "stray", root };
  if (root.queue.current && root.queue.current.taskId === item.id) return { kind: "running", root };
  if (item.status === "todo") return { kind: "queued", root, position: queueMembers(root, items).filter((i) => i.status === "todo").findIndex((i) => i.id === item.id) + 1 };
  if (item.status === "review") return { kind: "failed", root, failure: latestQueueFailure(root, item.id) };
  return { kind: "stray", root };
}
function requesterText(r) { return r && r.kind === "agent" ? (r.label || r.agentId) : r && r.kind === "trigger" ? T.qTrigger(r.label || "") : T.qHuman; }
// 큐 트리거(보기 전용, board_view `queueTrigger`). 큐가 꺼져 있으면 트리거도 멈춘다.
function triggerState(root) {
  const tr = root.queueTrigger;
  if (!tr) return null;
  if (tr.running) return "running";
  if (!tr.enabled) return tr.offReason === "failures" ? "offFailures" : tr.offReason === "changed" ? "offChanged" : "off";
  if (!tr.queueEnabled || !(root.queue && root.queue.enabled)) return "paused";
  return tr.failures > 0 ? "failing" : "on";
}
const TRIGGER_WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** 정규형 주기(`every 30m`·`daily 09:00`·`weekly mon,wed 09:00`) → 예약 규칙 모양. */
function triggerRule(spec) {
  const [kind, ...rest] = String(spec || "").trim().split(/\s+/);
  const m = kind === "every" && /^(\d+)m$/.exec(rest[0] || "");
  if (m) return { kind: "interval", minutes: Number(m[1]) };
  if (kind === "daily" && rest.length === 1) return { kind: "daily", time: rest[0] };
  if (kind === "weekly" && rest.length === 2) return { kind: "weekly", days: rest[0].split(",").map((d) => TRIGGER_WEEKDAYS.indexOf(d)).filter((d) => d >= 0), time: rest[1] };
  return null;
}
function triggerPillClass(st) { return st === "failing" || st === "offFailures" ? "tb-pill warn" : "tb-pill queue" + (st === "on" || st === "running" ? "" : " off"); }
function queueResultText(res) { return res.kind === "queued" ? T.qResult.queued(res.position) : T.qResult[res.kind]; }
function planMemberIds(root, byId) {
  const seen = new Set();
  const stack = [...(root.dependsOn || [])];
  while (stack.length) {
    const id = stack.pop();
    if (id === root.id || seen.has(id)) continue;
    seen.add(id);
    const it = byId.get(id);
    if (it && it.dependsOn) stack.push(...it.dependsOn);
  }
  return [...seen];
}
function scheduleTemplateOf(item, items) {
  const byId = new Map(items.map((o) => [o.id, o]));
  return items.find((o) => isRecurring(o) && (o.id === item.id || planMemberIds(o, byId).includes(item.id)));
}
function busyRunRoot(root, items) {
  return items.find((it) => it.id !== root.id && it.autoRun && it.autoRun.state !== "finished" && it.assigneeAgentId === root.assigneeAgentId);
}
function workSendDisabledReason(c, items) {
  if (!c) return "work-send-agent-missing";
  if (readOnly()) return "link-board-offline";
  // 이 보드 머신 밖의 캐릭터(이 머신 보드에서 앱이 맡긴 다른 머신 캐릭터): 그 머신이 붙어 있어야 한다(저장소 확인은 앱이 한다).
  if (!isHere(c)) return c.machine && c.machine.online ? null : "link-device-offline";
  if (items.some((i) => i.autoRun && i.autoRun.state === "running" && i.assigneeAgentId === c.agentId)) return "work-send-auto-run";
  if (c.session && c.session.state === "starting") return "work-send-busy";
  if (c.hasStartupCommand) return "work-send-profile-unsupported";
  return null;
}
function startBlockedReason(root, items, cmap, observerEnabled) {
  if (root.status === "done") return "auto-run-root-done";
  const local = newFlow();
  if (!local && (!root.assigneeAgentId || !cmap.has(root.assigneeAgentId))) return "auto-run-no-assignee";
  const open = runSteps(root, items).filter((i) => i.status !== "done");
  if (!open.length) return "auto-run-no-plan";
  if (open.length === 1 && open[0].id === root.id && root.status !== "todo") return "auto-run-root-busy";
  if (open.some((i) => scheduleTemplateOf(i, items)) || scheduleTemplateOf(root, items)) return "auto-run-schedule-template";
  // 새 흐름 보드: 진행자는 시작 창에서 고른다(진행자 막힘은 그 앱이 시작할 때 알린다).
  if (local) return observerEnabled ? null : "auto-run-observer-off";
  if (busyRunRoot(root, items)) return "auto-run-runner-busy";
  // 단계마다 맡는 캐릭터(없으면 루트 담당)를 본다. 다른 머신 단계는 그 차례에 머신이 붙기를 기다린다.
  let here = false;
  for (const step of open) {
    const c = cmap.get(step.assigneeAgentId || root.assigneeAgentId);
    if (c && !isHere(c)) continue;
    here = true;
    const prof = workSendDisabledReason(c, items);
    if (prof) return prof;
  }
  if (here && !observerEnabled) return "auto-run-observer-off";
  return null;
}
function sendBlockedReason(value, origItem, items, cmap) {
  if (!hasWorkContent(value)) return null;
  if (origItem.queue) return "work-send-queue-root";
  if (origItem.queueRoot && origItem.status !== "done") return "work-send-queue-request";
  if (scheduleTemplateOf(origItem, items)) return "work-send-schedule-template";
  if (value.plan) return "work-send-plan-root";
  if (value.status !== "done" && pendingPrerequisites(value, items).length) return "work-send-blocked";
  // 새 흐름 보드: 맡길 캐릭터는 시작 창에서 고른다(캐릭터별 막힘은 시작 창·서버가 알린다).
  if (newFlow()) return readOnly() ? "link-board-offline" : null;
  return workSendDisabledReason(value.assigneeAgentId ? cmap.get(value.assigneeAgentId) : null, items);
}
function charNeedsHuman(agentId) {
  const c = agentId && D.charOf(agentId);
  return !!(c && phaseOf(c)[0] === "human");
}
function itemNeedsHuman(item) {
  if (!item.assigneeAgentId) return false;
  if (item.status === "in_progress") return charNeedsHuman(item.assigneeAgentId);
  if (item.autoRun && item.autoRun.state === "running") return charNeedsHuman(item.assigneeAgentId);
  return false;
}

// ── 예약 규칙 도우미 ──
function pad2(n) { return String(n).padStart(2, "0"); }
function formatLocalMinute(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function localDateTime(date, time) {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || "");
  const tm = /^(\d{1,2}):(\d{2})$/.exec(time || "");
  if (!dm || !tm) return undefined;
  const y = +dm[1], mo = +dm[2], day = +dm[3], h = +tm[1], m = +tm[2];
  if (h >= 24 || m >= 60) return undefined;
  const at = new Date(y, mo - 1, day, h, m);
  return at.getFullYear() === y && at.getMonth() === mo - 1 && at.getDate() === day ? at.getTime() : undefined;
}
function weekdayName(day) {
  return new Date(2023, 0, 1 + day).toLocaleDateString(L === "ko" ? "ko-KR" : undefined, { weekday: "short" });
}
function ruleText(rule) {
  if (!rule) return "";
  switch (rule.kind) {
    case "once": return T.scRuleOnce(formatLocalMinute(rule.at));
    case "interval": {
      const u = rule.minutes % 1440 === 0 ? "d" : rule.minutes % 60 === 0 ? "h" : "m";
      const n = rule.minutes / UNIT_MINUTES[u];
      return u === "d" ? T.scRuleDay(n) : u === "h" ? T.scRuleHour(n) : T.scRuleMin(n);
    }
    case "daily": return T.scRuleDaily(rule.time);
    case "weekly": return T.scRuleWeekly(DAY_ORDER.filter((d) => (rule.days || []).includes(d)).map(weekdayName).join(", "), rule.time);
    default: return "";
  }
}
function validScheduleRule(rule, now = Date.now()) {
  if (!rule) return false;
  switch (rule.kind) {
    case "once": return Number.isFinite(rule.at) && rule.at > now;
    case "interval": return Number.isInteger(rule.minutes) && rule.minutes >= SCHEDULE_MIN && rule.minutes <= SCHEDULE_MAX;
    case "daily": return /^\d{1,2}:\d{2}$/.test(rule.time || "");
    case "weekly": return /^\d{1,2}:\d{2}$/.test(rule.time || "") && Array.isArray(rule.days) && rule.days.length > 0;
    default: return false;
  }
}
function makeSchedDraft(rule) {
  const soon = formatLocalMinute(Date.now() + 3600_000).split(" ");
  const base = { kind: "daily", date: soon[0], time: "09:00", amount: 1, unit: "h", days: [1, 2, 3, 4, 5] };
  if (!rule) return base;
  if (rule.kind === "once") { const [date, time] = formatLocalMinute(rule.at).split(" "); return { ...base, kind: "once", date, time }; }
  if (rule.kind === "interval") {
    const unit = rule.minutes % 1440 === 0 ? "d" : rule.minutes % 60 === 0 ? "h" : "m";
    return { ...base, kind: "interval", amount: rule.minutes / UNIT_MINUTES[unit], unit };
  }
  if (rule.kind === "daily") return { ...base, kind: "daily", time: rule.time };
  if (rule.kind === "weekly") return { ...base, kind: "weekly", days: [...(rule.days || [])], time: rule.time };
  return base;
}
function ruleOfDraft(d) {
  if (d.kind === "once") { const at = localDateTime(d.date, d.time); return at == null ? null : { kind: "once", at }; }
  if (d.kind === "interval") { const n = Number(d.amount); return Number.isFinite(n) ? { kind: "interval", minutes: Math.round(n * UNIT_MINUTES[d.unit]) } : null; }
  if (d.kind === "daily") return { kind: "daily", time: d.time };
  if (d.kind === "weekly") return { kind: "weekly", days: [...d.days].sort((a, b) => a - b), time: d.time };
  return null;
}

// ── 모델 목록 조회 ──
function ensureModels(cli, datalistId, statusEl) {
  if (!cli || cli === "kilo") return;
  let entry = modelCache.get(cli);
  if (entry && (entry.status === "ready" || entry.status === "loading")) {
    paintModels(entry, datalistId, statusEl);
    return;
  }
  entry = { status: "loading", list: [] };
  modelCache.set(cli, entry);
  paintModels(entry, datalistId, statusEl);
  api(`/models/${encodeURIComponent(cli)}`).then((list) => {
    entry.list = Array.isArray(list) ? list : [];
    entry.status = entry.list.length ? "ready" : "failed";
    paintModels(entry, datalistId, statusEl);
  }).catch(() => {
    entry.status = "failed";
    paintModels(entry, datalistId, statusEl);
  });
}
function paintModels(entry, datalistId, statusEl) {
  const dl = document.getElementById(datalistId);
  if (dl) dl.replaceChildren(...entry.list.map((m) => el("option", { value: m })));
  if (!statusEl) return;
  if (entry.status === "loading") statusEl.replaceChildren(el("span", { text: T.modelsLoading }));
  else if (entry.status === "failed") statusEl.replaceChildren(el("span", { text: T.modelsFailed + " " }));
  else statusEl.replaceChildren();
}

// ── API 액션 ──
/** `quiet`: 실패를 알리지 않고 던지기만(시작 창이 그 자리에 보여 준다). */
async function runTaskApi(busyKey, fn, okMsg, quiet) {
  if (busyOps.has(busyKey)) return null;
  busyOps.add(busyKey);
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    D.invalidateChars();
    await D.refreshTasksNow(allDone).catch(() => {});
    setTimeout(D.refreshNow, 250);
    return r;
  } catch (e) {
    if (!quiet) toast(e.message);
    throw e;
  } finally {
    busyOps.delete(busyKey);
  }
}

/** 다른 머신 보드의 시작 후보: 그 머신 캐릭터(시작 명령 캐릭터 빼고). 추천은 앱 `defaultRemotePick`과 같이
 *  지금·지난 담당 → 쉬는 캐릭터. 재시작 필요는 그 머신이 보내기 때 알린다(시작 창이 재시작 확인으로 바뀐다). */
function remoteCandidates(item) {
  const list = boardChars().filter((c) => !c.hasStartupCommand).map((c) => {
    const p = phaseOf(c)[0];
    return { agentId: c.agentId, name: c.name, idle: p !== "working" && p !== "human", humanInputPending: false };
  });
  const ids = new Set(list.map((c) => c.agentId));
  const last = item && [item.assigneeAgentId, item.lastAssigneeAgentId].find((id) => id && ids.has(id));
  const idle = list.find((c) => c.idle);
  const recommended = last ? { agentId: last, reason: "last" } : idle ? { agentId: idle.agentId, reason: "idle" } : null;
  return { candidates: list, recommended, ...(last ? { agentId: last } : {}) };
}
/** 시작 창(start.js)으로 맡길 캐릭터를 고르고 `run(agentId, opts)`. 시작 창이 없으면(옛 캐시) 추천에 맡긴다.
 *  다른 머신 보드면 후보를 그 머신 캐릭터로 채운다(`item`: 추천에 쓰는 업무). */
function openStart(opts) {
  if (!localBoard()) opts = { ...remoteCandidates(opts.item), ...opts };
  if (D.start && D.start.open) return D.start.open(opts);
  return opts.run(undefined, { restart: false }).catch(() => {});
}
/** 저장소로 시작(묶음 머리 ▶). */
function startRepo(entry) {
  if (D.repos && D.repos.startRepo) return D.repos.startRepo(entry);
  openStart({
    title: T.startRepo(entry.name), repoId: entry.id, mode: "repo", path: entry.path, note: entry.note, folder: entry.folder, worktree: repoWorktreeDefault(entry),
    run: async (agentId, o) => {
      await runTaskApi("repo:" + entry.id, () => api(`/repos/${encodeURIComponent(entry.id)}/start`, { method: "POST", body: { agentId, restart: !!o.restart, text: o.text || "", branch: o.branch, keepAsTask: !!o.keepAsTask, worktree: o.worktree } }), S.done, true);
    },
  });
}
/** 플랜 자동 진행 시작(▶): 이 머신 보드는 시작 창에서 진행자를 고른다. */
function startPlan(root, usageGuard) {
  const post = (runner, quiet) => runTaskApi("ar:" + root.id, () => api(bq(`/tasks/${encodeURIComponent(root.id)}/autorun`), { method: "POST", body: { action: "start", usageGuard, ...(runner ? { runner } : {}) } }), S.done, quiet);
  const after = () => {
    refreshListOnly();
    const fresh = itemById(root.id);
    if (fresh) { const cur = document.getElementById("tb-autorun"); if (cur) cur.replaceWith(renderAutoRunSection(fresh)); }
  };
  if (!newFlow()) return post().then(after).catch(() => {});
  return openStart({ title: T.startPlan(workItemTitle(root)), itemId: root.id, item: root, mode: "plan", run: async (agentId) => { await post(agentId, true); after(); } });
}

// 새 업무 초안은 보드마다 하나(`board`) — 다른 보드로 가면 이어 쓰지 않는다(담당 후보·선행 작업이 다르다).
function emptyCreateDraft(assigneeAgentId, repo) {
  return { board: boardId(), title: "", body: "", status: "todo", assigneeAgentId: assigneeAgentId || "", repo: repo || null, agent: null, dependsOn: [], plan: false, maxFollowUps: undefined, permissionWaitMinutes: undefined };
}
function boardDraft() { return createDraft && createDraft.board === boardId() ? createDraft : null; }
/** 새 흐름 보드: 그 저장소(등록부 id, 홈이면 HOME_KEY)를 미리 고른 새 업무. */
function startCreateInRepo(key) {
  const repo = repoFromChoice(key, null);
  createDraft = boardDraft() ? { ...createDraft, repo } : emptyCreateDraft("", repo);
  creating = true;
  planMd = null;
  view.task = null;
  D.render();
  if (!WIDE.matches) window.scrollTo(0, 0);
}
function startCreate(assigneeAgentId) {
  createDraft = boardDraft() ? { ...createDraft, ...(assigneeAgentId != null ? { assigneeAgentId } : {}) } : emptyCreateDraft(assigneeAgentId);
  creating = true;
  planMd = null;
  view.task = null;
  D.render();
  if (!WIDE.matches) window.scrollTo(0, 0);
}
function selectTask(id) {
  if (id !== view.task) editing.clear();
  creating = false;
  planMd = null;
  view.task = id;
  D.render();
  if (!WIDE.matches && id) window.scrollTo(0, 0);
}

// ── 드래그 앤 드롭 순서 변경 ──
let dragId = null;
async function reorderCard(id, targetId, after) {
  if (!id || !targetId || id === targetId) return;
  try {
    await runTaskApi("reorder", () => api(bq(`/tasks/${encodeURIComponent(id)}/reorder`), { method: "POST", body: { targetId, after } }));
    refreshListOnly();
    const curItem = view.task && itemById(view.task);
    if (curItem) { const sa = document.getElementById("tb-sendact"); if (sa) sa.replaceWith(renderSendActions(curItem)); }
  } catch (_) {}
}

// ── 보드 목록 렌더링 ──
function listFingerprint() {
  const td = D.getTasks();
  const cs = D.getChars() || [];
  const att = cs.map((c) => [c.agentId, phaseOf(c)[0], c.cli, c.atPrompt]);
  const dirtyIds = [...edits.keys()].filter((id) => { const it = itemById(id); return it && hasDraftChanges(it, edits.get(id)); });
  const repos = byRepo() ? (D.getAllChars() || []).map((c) => [c.agentId, (D.repoOf(c) || {}).key, c.work && c.work.title, phaseOf(c)[0]]) : null;
  const reg = newFlow() ? boardRepos().map((r) => [r.id, r.key, r.name, r.note, r.order]) : null;
  return JSON.stringify([td && td.board, td && td.rev, td && td.allDone, readOnly(), D.groupBy(), repos, reg, att, view.task, creating, !!boardDraft(), [...collapsed], [...doneGroupOpen], dirtyIds]);
}

function renderBoardList() {
  const td = D.getTasks();
  const chars = D.getChars();
  const wrap = el("div", { class: "tb-list", id: "tb-list" });
  if (!td || !chars) { wrap.append(el("div", { class: "empty", text: "…" })); return wrap; }
  // 못 읽는 머신 보드(옛 앱 등)는 띠(`renderBoardBar`)만 보인다.
  if (td.error) return wrap;

  const items = allItems();
  const cmap = charsMap();
  const plans = planLayout(items, cmap);
  const observerEnabled = td.observerEnabled !== false;
  const ro = readOnly();
  const repoMode = byRepo();
  const here = boardChars();

  const topbar = el("div", { class: "tb-topbar" },
    el("button", { class: "b primary", type: "button", disabled: ro, text: boardDraft() && !creating ? T.resumeNew : T.newWork, onclick: () => startCreate() }),
    el("button", { class: "b", type: "button", disabled: ro, title: T.pmButtonHint, text: T.pmButton, onclick: () => startPlanMd("") }),
    el("span", { class: "grow", text: `${(td.open || []).length} / ${items.length}` }));
  wrap.append(topbar);
  if (newFlow()) { const strip = renderWorkingStrip(); if (strip) wrap.append(strip); }

  if (!items.length && !here.length && !newFlow()) {
    wrap.append(el("div", { class: "empty", text: T.emptyBoard }));
    return wrap;
  }

  const nameOf = (c) => (isHere(c) ? c.name : `${c.name} · ${(c.machine || {}).name || ""}`);
  let groups;
  if (newFlow()) {
    // 새 흐름 보드: 그 머신 등록부 저장소(위층부터, 업무 없는 저장소도) → 그 머신에 없는 저장소 → 저장소 없음.
    const byKey = new Map();
    for (const it of items) {
      if (plans.claimed.has(it.id)) continue;
      const r = it.repoRef && it.repoRef.key ? it.repoRef : null;
      const key = r ? r.id || r.key : "";
      if (!byKey.has(key)) byKey.set(key, { repo: r, items: [] });
      byKey.get(key).items.push(it);
    }
    // 층 id를 모르는 머신이면 key로 묶는다.
    for (const e of boardRepos().filter((x) => x.noId)) {
      for (const [k, g] of [...byKey]) if (k && g.repo.key === e.key) { byKey.delete(k); byKey.set(e.id, { repo: g.repo, items: [...((byKey.get(e.id) || {}).items || []), ...g.items] }); }
    }
    const reg = boardRepos();
    groups = reg.map((e) => ({ key: "repo:" + e.id, entry: e, repo: { key: e.key, name: e.name, kind: e.kind }, char: null, name: repoDisplayName(reg, e), note: e.note, kind: e.kind, items: (byKey.get(e.id) || {}).items || [] }));
    const known = new Set(reg.map((e) => e.id));
    for (const [key, g] of byKey) {
      if (!key || known.has(key)) continue;
      groups.push({ key: "repo:" + key, repo: g.repo, char: null, name: g.repo.name || key, kind: g.repo.kind || "remote", missing: true, items: g.items });
    }
    groups.push({ key: "repo:", repo: null, home: true, char: null, name: T.repoHome, kind: "none", items: (byKey.get("") || {}).items || [] });
  } else if (repoMode) {
    // 저장소별: 원격 저장소(이름순) → 원격 없는 로컬 저장소 → 저장소 없음. 업무가 있는 저장소만.
    const RANK = { remote: 0, local: 1, none: 2 };
    const map = new Map();
    for (const it of items) {
      if (plans.claimed.has(it.id)) continue;
      const r = itemRepo(it, cmap);
      const key = "repo:" + (r ? r.id || r.key : "");
      if (!map.has(key)) map.set(key, { key, repo: r, char: null, name: r ? r.name : T.repoNone, note: r && r.note, kind: r ? r.kind : "none", items: [] });
      map.get(key).items.push(it);
    }
    groups = [...map.values()].sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  } else {
    // 캐릭터(오피스 순서) → (이 보드 머신 밖 담당) → 미배정 → 삭제된 캐릭터
    const remoteKeys = [...cmap.values()].filter((c) => !isHere(c) && items.some((it) => it.assigneeAgentId === c.agentId)).map((c) => c.agentId);
    const keys = [...here.map((c) => c.agentId), ...remoteKeys, "", MISSING_ASSIGNEE];
    groups = keys.map((key) => ({
      key,
      char: cmap.get(key) || null,
      name: key === "" ? T.unassigned : key === MISSING_ASSIGNEE ? T.missingAgent : nameOf(cmap.get(key)),
      items: items.filter((it) => assigneeKey(it, cmap) === key && !plans.claimed.has(it.id)),
    })).filter((g) => g.items.length > 0 || g.char);
  }

  const renderCard = (item, role) => {
    const patch = edits.get(item.id);
    const dirty = hasDraftChanges(item, patch);
    const waitingOn = item.status === "done" ? [] : pendingPrerequisites(item, items);
    const deps = dependentCount(item.id, items);
    const plan = role && role.plan;
    const run = item.autoRun;
    const startable = plan && (!run || run.state === "finished");
    const blocked = startable ? startBlockedReason(item, items, cmap, observerEnabled) : null;
    const waitingHuman = itemNeedsHuman(item);
    const title = workItemTitle(item);
    const derived = !(item.title || "").trim();

    const badges = el("div", { class: "tb-badges" });
    if (plan) badges.append(el("span", { class: "tb-pill plan", text: T.planChip }));
    if (!plan || item.status !== "todo") badges.append(el("span", { class: "tb-pill st-" + item.status, text: T.status[item.status] || item.status }));
    if (dirty) badges.append(el("span", { class: "tb-pill dirty", text: T.unsaved }));
    if (waitingHuman) badges.append(el("span", { class: "tb-pill warn", text: T.waitingHuman }));
    if (run) {
      const arKey = run.pauseReason === "usage-wait" && run.state === "paused" ? "usageWait" : run.state;
      badges.append(el("span", { class: "tb-pill ar-" + run.state, text: T.arChip[arKey] || run.state }));
    }
    if (item.schedule) {
      const scText = item.schedule.enabled && item.schedule.nextAt != null
        ? `${isRecurring(item) ? "↻ " : "⏰ "}${fmtTime(item.schedule.nextAt)}`
        : T.scChipOff;
      badges.append(el("span", { class: "tb-pill sched" + (item.schedule.enabled ? "" : " off"), text: scText }));
    }
    if (item.scheduledFrom) badges.append(el("span", { class: "tb-pill", text: T.scChipRun }));
    if (item.queue) {
      const qs = queueState(item, items);
      badges.append(el("span", { class: "tb-pill queue" + (qs === "off" ? " off" : qs === "usage" ? " warn" : ""), text: `${T.qChip} · ${T.qState[qs]}` }));
      if (qs === "usage") badges.append(el("span", { class: "tb-pill warn", text: T.qUsageUntil(fmtTime(item.queue.usageWait.until)) }));
      const n = queueMembers(item, items).length;
      if (n) badges.append(el("span", { class: "tb-pill", text: T.qCount(n) }));
      const ts = triggerState(item);
      if (ts) badges.append(el("span", { class: triggerPillClass(ts), text: `${T.qtChip} · ${T.qtState[ts]}` }));
    }
    if (item.queueRoot) {
      const res = queueRequestResult(item, items);
      badges.append(el("span", { class: "tb-pill queue", text: T.qFrom(requesterText(item.requester)) }));
      badges.append(el("span", { class: "tb-pill", text: T.qAttempt(item.attempt || 1, MAX_QUEUE_ATTEMPTS) }));
      badges.append(el("span", { class: "tb-pill" + (res.kind === "failed" ? " warn" : res.kind === "done" ? " queue off" : ""),
        title: res.failure ? (T.qReasons[res.failure.reason] || res.failure.reason) + (res.failure.detail ? "\n" + res.failure.detail : "") : undefined,
        text: res.kind === "done" ? `${T.qResult.done} · ${res.root ? workItemTitle(res.root) : T.qMissing}` : queueResultText(res) }));
    }
    if (plan && !item.plan) badges.append(el("span", { class: "tb-pill", title: T.rootRunsHint, text: T.rootRuns }));
    if (plan) badges.append(el("span", { class: "tb-pill", text: `${plan.done}/${plan.total}` }));
    if (role && role.member && role.member.unassigned) badges.append(el("span", { class: "tb-pill", text: T.unassigned }));
    if (repoMode && (item.assigneeAgentId || !newFlow())) {
      const who = item.assigneeAgentId ? cmap.get(item.assigneeAgentId) : null;
      badges.append(el("span", { class: "tb-pill who", text: "👤 " + (!item.assigneeAgentId ? T.unassigned : who ? nameOf(who) : T.missingAgent) }));
    }
    if (!plan && waitingOn.length) badges.append(el("span", { class: "tb-pill warn", text: T.blockedBy(waitingOn.map(workItemTitle).join(", ")) }));
    if (!plan && !(role && role.member) && deps > 0 && item.status !== "done") badges.append(el("span", { class: "tb-pill", text: T.dependents(deps) }));
    if (item.lastError) badges.append(el("span", { class: "tb-pill bad", text: "!" }));

    const btn = el("button", { class: "tb-card-btn", type: "button", onclick: () => selectTask(item.id) },
      el("div", { class: "tb-card-title" + (derived ? " derived" : ""), text: title }),
      badges);

    const head = el("div", { class: "tb-card-head" });
    if (plan) {
      head.append(el("button", { class: "tb-plan-toggle", type: "button", "data-ro-ok": "", disabled: !plan.toggle, "aria-expanded": String(plan.expanded), "aria-label": T.planToggle, text: plan.expanded ? "▾" : "▸", onclick: (e) => { e.stopPropagation(); plan.toggle && plan.toggle(); } }));
    }
    head.append(btn);
    if (startable) {
      const busy = blocked === "auto-run-runner-busy" ? busyRunRoot(item, items) : null;
      const hint = blocked ? (errText(blocked) + (busy ? ` (${workItemTitle(busy)})` : "")) : T.arStart;
      head.append(el("button", { class: "tb-plan-start", type: "button", disabled: ro || !!blocked || busyOps.has(item.id), title: ro ? errText("link-board-offline") : hint, "aria-label": T.arStart, text: "▶", onclick: async (e) => {
        e.stopPropagation();
        await startPlan(item, true);
      } }));
    }

    const card = el("article", {
      class: `tb-card status-${item.status}${plan ? " is-plan" : ""}${waitingHuman ? " waiting" : ""}${view.task === item.id ? " selected" : ""}`,
      "data-id": item.id,
      draggable: ro ? "false" : "true",
      ondragstart: (e) => { dragId = item.id; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", item.id); } catch (_) {} },
      ondragend: () => { dragId = null; card.classList.remove("drag-before", "drag-after"); },
      ondragover: (e) => {
        if (!dragId || dragId === item.id) return;
        const src = itemById(dragId);
        if (!src || src.status !== item.status) return;
        e.preventDefault();
        const r = card.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        card.classList.toggle("drag-after", after);
        card.classList.toggle("drag-before", !after);
      },
      ondragleave: () => { card.classList.remove("drag-before", "drag-after"); },
      ondrop: (e) => {
        card.classList.remove("drag-before", "drag-after");
        if (!dragId || dragId === item.id) return;
        e.preventDefault();
        const r = card.getBoundingClientRect();
        reorderCard(dragId, item.id, e.clientY > r.top + r.height / 2);
        dragId = null;
      },
    }, head);
    const pvChar = item.status === "in_progress" && item.assigneeAgentId && D.charOf(item.assigneeAgentId);
    if (pvChar) {
      const slot = D.previewSlot(pvChar);
      slot.classList.add("tb-pv");
      slot.title = T.pvOpen;
      slot.onclick = () => D.openAgent(pvChar.agentId);
      card.append(slot);
    }
    return card;
  };

  const renderPlanBlock = (root, groupKey) => {
    const members = plans.members.get(root.id) || [];
    const steps = runSteps(root, items);
    const pkey = `plan:${root.id}`;
    const expanded = !collapsed.has(pkey) || members.some((m) => m.id === view.task);
    const toggle = members.length ? () => { setGroupCollapsed(pkey, expanded); refreshListOnly(); } : null;
    const memberCard = (m) => renderCard(m, { member: { unassigned: !repoMode && assigneeKey(m, cmap) !== groupKey } });
    return el("div", { class: "tb-plan" },
      renderCard(root, { plan: { done: steps.filter((s) => s.status === "done").length, total: steps.length, expanded, toggle } }),
      expanded && members.length > 0 && el("div", { class: "tb-plan-members" },
        ...planMemberRuns(members).map((run) => {
          if (run.kind === "item") return memberCard(run.item);
          const runKey = `plan-done:${root.id}:${run.items[0].id}`;
          const forceOpen = run.items.some((i) => i.id === view.task || (i.autoRun && i.autoRun.state !== "finished"));
          const doneOpen = doneGroupOpen.has(runKey) || forceOpen;
          return el("details", {
            class: "tb-plan-done",
            open: doneOpen,
            ontoggle: (e) => {
              const open = e.currentTarget.open;
              if (open && forceOpen) return;
              if (open) doneGroupOpen.add(runKey); else doneGroupOpen.delete(runKey);
            },
          },
          el("summary", { text: `${T.status.done} (${run.items.length})` }),
          ...run.items.map(memberCard));
        })));
  };

  for (const g of groups) {
    const open = WORK_STATUS_ORDER.filter((st) => st !== "done").flatMap((st) =>
      g.items.filter((i) => i.status === st).sort(compareWorkOrder));
    const done = g.items.filter((i) => i.status === "done").sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const remaining = open.length + open.reduce((sum, it) => sum + ((plans.members.get(it.id) || []).filter((m) => m.status !== "done").length), 0);
    const proj = g.char ? leaf(cwdOf(g.char)) : "";
    const isOpen = !collapsed.has(g.key);
    // 저장소 묶음 머리: 담당자 이름들(묶음 안 업무와 플랜 단계)과 저장소 메모 단추(memo.js `groupButton`).
    const whoNames = repoMode ? [...new Set([...g.items, ...g.items.flatMap((it) => plans.members.get(it.id) || [])]
      .map((it) => it.assigneeAgentId && cmap.get(it.assigneeAgentId)).filter(Boolean).map(nameOf))] : [];
    const memoBtn = repoMode && g.repo && D.memo ? D.memo.groupButton(g.repo) : null;
    if (memoBtn) { memoBtn.setAttribute("data-ro-ok", ""); memoBtn.addEventListener("click", (e) => e.preventDefault()); }

    const stop = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); fn(e); };
    const nameEl = g.entry && D.openRepo && localBoard()
      ? el("button", { type: "button", class: "tb-repo-link", "data-ro-ok": "", title: T.repoOpenHint, text: g.name, onclick: stop(() => D.openRepo(g.entry.id)) })
      : el("strong", { text: g.name, title: g.repo ? g.repo.key : g.name });
    const localTools = newFlow() && !ro && (g.entry || g.home) ? [
      g.entry && localBoard() && el("button", { class: "tb-gbtn", type: "button", disabled: !!g.entry.folderMissing, title: g.entry.folderMissing ? errText("work-repo-folder-missing") : T.startRepo(g.name), text: T.repoStart, onclick: stop(() => startRepo(g.entry)) }),
      el("button", { class: "tb-gbtn", type: "button", title: `${g.name} · ${T.newWork}`, text: T.repoNew, onclick: stop(() => startCreateInRepo(g.home ? HOME_KEY : g.entry.id)) }),
    ] : [];
    const summary = el("summary", { class: repoMode ? "repo " + g.kind : null },
      g.char && avatar(g.char),
      el("span", { class: "tb-gname" }, nameEl,
        g.note && el("small", { class: "repo-note", title: g.note, text: g.note }),
        g.missing && el("small", { class: "tb-missing", text: missingText() }),
        proj && el("small", { text: proj, title: cwdOf(g.char) }),
        // 새 흐름 보드는 묶음 머리에 단추가 있어 담당 이름은 카드(👤)와 ‘지금 일하는 중’ 띠에만 둔다.
        !localTools.length && whoNames.length > 0 && el("small", { text: whoNames.join(", "), title: whoNames.join(", ") })),
      el("span", { class: "tb-count" + (remaining ? "" : " zero"), text: String(remaining) }),
      ...localTools,
      memoBtn,
      g.char && isHere(g.char) && !ro && el("button", { class: "tb-add", type: "button", title: `${g.name} · ${T.newWork}`, text: "+", onclick: (e) => { e.preventDefault(); e.stopPropagation(); startCreate(g.key); } }));

    const body = el("div", { class: "tb-group-body" });
    if (!open.length && !done.length) body.append(el("div", { class: "tb-group-empty", text: T.emptyGroup }));
    for (const it of open) body.append(plans.members.has(it.id) ? renderPlanBlock(it, g.key) : renderCard(it));
    if (done.length) {
      const doneOpen = doneGroupOpen.has(g.key) || done.some((i) => i.id === view.task || (i.autoRun && i.autoRun.state !== "finished"));
      body.append(el("details", { class: "tb-done", open: doneOpen, ontoggle: (e) => { if (e.currentTarget.open) doneGroupOpen.add(g.key); else doneGroupOpen.delete(g.key); } },
        el("summary", { text: `${T.status.done} (${done.length})` }),
        ...done.map((it) => renderCard(it))));
    }

    wrap.append(el("details", { class: "tb-group" + (repoMode ? " by-repo" : ""), "data-group": g.key, open: isOpen,
 ontoggle: (e) => setGroupCollapsed(g.key, !e.currentTarget.open) }, summary, body));
  }

  const hiddenDone = (td.doneTotal || 0) - (td.done || []).length;
  if (hiddenDone > 0 && !allDone) {
    wrap.append(el("button", { class: "b tb-more-done", type: "button", text: T.doneMore(hiddenDone), onclick: () => {
      allDone = true;
      D.invalidateTasks();
      D.refreshNow();
    } }));
  }

  return wrap;
}

/** ‘지금 일하는 중’ 띠: 보드 머신 캐릭터 가운데 작업 중·답 대기인 캐릭터(얼굴·이름·지금 업무·세션 저장소). */
function renderWorkingStrip() {
  const live = (localBoard() ? D.getChars() || [] : boardChars()).filter((c) => { const p = phaseOf(c)[0]; return p === "working" || p === "human"; });
  if (!live.length) return null;
  return el("div", { class: "tb-working", role: "group", "aria-label": T.workingTitle },
    el("span", { class: "tb-working-h", text: T.workingTitle }),
    ...live.map((c) => {
      const p = phaseOf(c)[0];
      const repo = D.repoOf(c);
      return el("button", { type: "button", class: "tb-working-row " + p, "data-ro-ok": "", title: T.workingHint, onclick: () => D.openAgent(c.agentId) },
        avatar(c),
        el("span", { class: "tb-working-txt" },
          el("strong", { text: c.name }),
          el("small", { text: [T.workingPhase[p], c.work && c.work.title, repo ? repoRefText(repo) : T.repoHome].filter(Boolean).join(" · ") })));
    }));
}

function refreshListOnly() {
  const cur = document.getElementById("tb-list");
  if (!cur) return;
  const scrollY = window.scrollY;
  cur.replaceWith(renderBoardList());
  lastListKey = listFingerprint();
  window.scrollTo(0, scrollY);
}

// ── 읽기 보기 ──
// 기존 업무를 열면 먼저 보이는 화면: 담당·실행 설정을 두 칸 표로, 본문은 서버가 그린 Markdown(`bodyHtml`)으로, 선행 작업은 상태와 함께.
function renderTaskView(item, onEdit) {
  const items = allItems();
  const cmap = charsMap();
  const box = el("div", { class: "tb-view" });
  const meta = el("dl", { class: "tb-view-meta" });
  const row = (label, value, cls) => meta.append(el("dt", { text: label }), el("dd", { class: cls || null }, value));
  const nameOfId = (id) => (cmap.get(id) || {}).name || (id === item.assigneeAgentId ? item.assigneeName : "") || T.missingAgent;
  if (newFlow()) {
    row(T.repoField, item.repoRef && item.repoRef.key ? repoRefText(item.repoRef) + (item.repoRef.missing ? ` (${missingText()})` : "") : T.repoHome);
    const r = item.repo || {};
    const extra = [r.subpath, r.branch && "⎇ " + r.branch, worktreeText(r)].filter(Boolean).join(" · ");
    if (extra) row("", extra, "mono");
    row(T.assigneeNow, item.assigneeAgentId ? nameOfId(item.assigneeAgentId) : T.noOne);
    if (item.lastAssigneeAgentId && item.lastAssigneeAgentId !== item.assigneeAgentId) row(T.assigneeLast, nameOfId(item.lastAssigneeAgentId));
  } else {
    row(T.assignee, item.assigneeAgentId ? nameOfId(item.assigneeAgentId) : T.unassigned);
  }
  if (item.agent && item.agent.cli) row(T.agentOverride, workAgentLabel(item.agent));
  if (!newFlow() && item.repo && item.repo.url) {
    const r = item.repo;
    row(T.repoField, [(item.repoRef && repoRefText(item.repoRef)) || r.url, r.subpath, r.branch && "⎇ " + r.branch, worktreeText(r)].filter(Boolean).join(" · "), "mono");
  }
  if (item.maxFollowUps != null || item.permissionWaitMinutes != null) row(T.limitsTitle, T.viewLimits(item.maxFollowUps, item.permissionWaitMinutes));
  box.append(meta);
  const body = (item.body || "").trim();
  box.append(body
    ? el("div", { class: "tb-view-body" }, item.bodyHtml ? D.markdownBody(item.bodyHtml) : el("div", { class: "tb-view-plain", text: body }))
    : el("div", { class: "tb-hint tb-view-empty", text: T.noBody }));
  const deps = item.dependsOn || [];
  if (deps.length) {
    const ul = el("ul", { class: "tb-dep-list" });
    for (const id of deps) {
      const other = items.find((i) => i.id === id);
      ul.append(el("li", { class: "tb-dep-item" },
        other && el("span", { class: "tb-pill st-" + other.status, text: T.status[other.status] }),
        el("span", { class: "grow" + (other && other.status === "done" ? " sub" : ""), text: other ? workItemTitle(other) : T.missingWork })));
    }
    box.append(el("div", { class: "tb-deps" }, el("label", { class: "f", text: T.dependsOn }), ul,
      item.plan && el("div", { class: "tb-hint", text: T.planRootOn })));
  }
  box.append(el("div", { class: "btns" }, el("span", { class: "tb-spacer" }),
    el("button", { class: "b", type: "button", id: "tb-edit-btn", disabled: readOnly() || busyOps.has("edit:" + item.id), text: "✎ " + T.edit, onclick: onEdit })));
  return box;
}

// ── 편집기 공통 ──
function renderEditorForm(opts) {
  const { itemId, value, creating: isNew, dirty, onChange, onSave, onDiscard } = opts;
  const items = allItems();
  const chars = boardChars();
  const cmap = charsMap();
  const dependsOn = value.dependsOn || [];
  const candidates = dependencyCandidates(itemId, dependsOn, items);
  const canSave = !busyOps.has(itemId || "create") && dirty && hasWorkContent(value) && validWorkLimits(value) && repoOk(value, isNew);
  const agent = value.agent || null;
  const cli = agent ? agent.cli : "";
  const dlId = `tb-models-${itemId || "new"}`;
  const modelStatus = el("div", { class: "tb-hint" });

  const inherited = value.assigneeAgentId && cmap.get(value.assigneeAgentId) && cmap.get(value.assigneeAgentId).defaultAgent
    ? cmap.get(value.assigneeAgentId).defaultAgent
    : { cli: "claude" };

  const form = el("form", { class: "tb-form", onsubmit: (e) => { e.preventDefault(); const sb = document.getElementById("tb-save-btn"); if (sb && !sb.disabled) onSave(); } });

  // 제목
  form.append(el("label", { class: "f", text: T.title }),
    el("input", { type: "text", maxlength: "500", value: value.title || "", placeholder: (!value.title && value.body ? firstLine(value.body, 60) : T.titlePh), oninput: (e) => onChange({ title: e.target.value }) }));

  // 본문
  form.append(el("label", { class: "f", text: T.body }),
    el("textarea", { rows: "5", placeholder: T.bodyPh, oninput: (e) => onChange({ body: e.target.value }) }, value.body || ""));

  // 담당 + 상태 (2열)
  const assigneeSel = el("select", { onchange: (e) => onChange({ assigneeAgentId: e.target.value || undefined }, true) },
    el("option", { value: "", text: T.unassigned, selected: !value.assigneeAgentId }),
    value.assigneeAgentId && !cmap.has(value.assigneeAgentId) && el("option", { value: value.assigneeAgentId, text: T.missingAgent, selected: true }),
    ...chars.map((c) => el("option", { value: c.agentId, text: c.name, selected: value.assigneeAgentId === c.agentId })));

  const statusSel = el("select", { onchange: (e) => onChange({ status: e.target.value }, true) },
    ...WORK_STATUS_ORDER.map((st) => el("option", { value: st, text: T.status[st], selected: value.status === st })));

  if (newFlow()) {
    // 새 흐름 보드: 담당 칸 대신 저장소 칸(그 머신 등록부 위층부터 + 저장소 없음). 담당은 시작할 때 정한다.
    const reg = boardRepos();
    const current = registryEntry(value.repo) || (value.repo?.url && value.repoRef && reg.find((r) => r.id === value.repoRef.id));
    const defaults = reg.filter((r) => reg.some((other) => other.id !== r.id && other.key === r.key) && registryEntry(r)?.id === r.id);
    const choice = repoChoice(value, isNew, current, defaults);
    const repoSel = el("select", { id: "tb-repo-sel", onchange: (e) => onChange({ repo: repoFromChoice(e.target.value, value.repo) }, true) },
      !choice && el("option", { value: "", text: T.repoPick, selected: true, disabled: true }),
      ...defaults.map((r) => el("option", { value: defaultChoice(r.key), text: T.defaultCheckout(repoOptionLabel(reg, r)), selected: choice === defaultChoice(r.key) })),
      ...reg.map((r) => el("option", { value: r.id, text: repoOptionLabel(reg, r), selected: choice === r.id })),
      choice === KEEP_KEY && el("option", { value: KEEP_KEY, text: `${value.repo?.key || value.repo?.url} (${missingText()})`, selected: true }),
      el("option", { value: HOME_KEY, text: T.repoHome, selected: choice === HOME_KEY }));
    form.append(el("div", { class: "tb-grid2" },
      el("div", null, el("label", { class: "f", text: T.repoField }), repoSel),
      el("div", null, el("label", { class: "f", text: T.statusLabel }), statusSel)));
    const r = value.repo || {};
    if (current && !current.folder) {
      const keyFix = !value.repo.key ? { key: current.key, url: undefined } : {};
      // 브랜치 입력은 다시 그리지 않으므로 마지막 값을 따로 들고 있다가 시작 방식을 바꿀 때 함께 쓴다.
      let latest = value.repo;
      // 시작 방식: 기본값 따름(값 없음) / 워크트리 / 저장소에서 바로. 앱 업무 편집기와 같은 셋.
      const setWorktree = (v) => {
        const next = { ...latest, ...keyFix, worktree: v };
        if (v === undefined) delete next.worktree;
        onChange({ repo: next }, true);
      };
      const def = repoWorktreeDefault(current);
      const followMode = def === null ? T.worktreeThere : def ? T.worktreeOn : T.worktreeOff;
      const wtSel = el("select", { id: "tb-repo-worktree", title: T.worktreeHint, onchange: (e) => setWorktree(e.target.value === "" ? undefined : e.target.value === "on") },
        el("option", { value: "", text: T.worktreeFollow(followMode), selected: r.worktree === undefined }),
        el("option", { value: "on", text: T.worktreeOn, selected: r.worktree === true }),
        el("option", { value: "off", text: T.worktreeOff, selected: r.worktree === false }));
      form.append(el("div", { class: "tb-grid2" },
        el("div", null, el("label", { class: "f", for: "tb-repo-worktree", text: T.worktreeMode }), wtSel),
        el("div", null, el("label", { class: "f", for: "tb-repo-branch", text: T.repoBranch }),
          el("input", { id: "tb-repo-branch", type: "text", value: r.branch || "", spellcheck: false, oninput: (e) => { latest = { ...latest, ...keyFix, branch: e.target.value }; onChange({ repo: latest }); } }))));
    }
    if (!repoOk(value, isNew)) form.append(el("div", { class: "tb-hint err", id: "tb-repo-req", text: T.repoRequired }));
  } else {
    form.append(el("div", { class: "tb-grid2" },
      el("div", null, el("label", { class: "f", text: T.assignee }), assigneeSel),
      el("div", null, el("label", { class: "f", text: T.statusLabel }), statusSel)));
  }

  // CLI / 모델 / 추론 강도
  const cliSel = el("select", { onchange: (e) => {
    const nextCli = e.target.value;
    onChange({ agent: nextCli ? { cli: nextCli } : null }, true);
  } },
    el("option", { value: "", text: T.useProfileDefault, selected: !cli }),
    ...WORK_CLIS.map((v) => el("option", { value: v, text: CLI_NAMES[v] || v, selected: cli === v })));

  const agentRow = el("div", { class: "tb-grid2" },
    el("div", null, el("label", { class: "f", text: T.agentOverride }), cliSel));

  if (cli) {
    // 모델 입력 중에는 폼을 다시 그리지 않으므로 그릴 때의 agent 대신 최신 초안에 합친다.
    let latestAgent = agent;
    const updateAgent = (patch, structural) => {
      latestAgent = { ...latestAgent, ...patch };
      onChange({ agent: latestAgent }, structural);
    };
    const modelInput = el("input", { type: "text", list: dlId, value: agent.model || "", placeholder: T.cliDefault, oninput: (e) => updateAgent({ model: e.target.value || undefined }) });
    const dl = el("datalist", { id: dlId });
    agentRow.append(el("div", null, el("label", { class: "f", text: T.model }), modelInput, dl, modelStatus));
    if (cli !== "kilo") {
      const effs = EFFORTS[cli] || [];
      const curEff = agent.effort || "";
      const effSel = el("select", { onchange: (e) => updateAgent({ effort: e.target.value || undefined }, true) },
        el("option", { value: "", text: T.cliDefault, selected: !curEff }),
        curEff && !effs.includes(curEff) && el("option", { value: curEff, text: curEff, selected: true }),
        ...effs.map((ef) => el("option", { value: ef, text: ef, selected: curEff === ef })));
      agentRow.append(el("div", null, el("label", { class: "f", text: T.effort }), effSel));
    }
    setTimeout(() => ensureModels(cli, dlId, modelStatus), 0);
  }
  form.append(agentRow);
  if (!cli) form.append(el("div", { class: "tb-hint", text: T.effectiveAgent(workAgentLabel(inherited)) }));

  // 선행 작업
  const depWrap = el("div", { class: "tb-deps" }, el("label", { class: "f", text: T.dependsOn }));
  if (dependsOn.length) {
    const ul = el("ul", { class: "tb-dep-list" });
    for (const depId of dependsOn) {
      const other = items.find((i) => i.id === depId);
      const title = other ? workItemTitle(other) : T.missingWork;
      ul.append(el("li", { class: "tb-dep-item" },
        el("span", { class: "grow" + (other && other.status === "done" ? " sub" : ""), text: title }),
        other && el("span", { class: "tb-pill st-" + other.status, text: T.status[other.status] }),
        el("button", { class: "b", type: "button", text: "×", onclick: () => {
          const next = dependsOn.filter((d) => d !== depId);
          onChange({ dependsOn: next }, true);
        } })));
    }
    depWrap.append(ul);
  } else {
    depWrap.append(el("div", { class: "tb-hint", text: T.noDeps }));
  }
  const depSel = el("select", { disabled: !candidates.length, onchange: (e) => {
    if (!e.target.value) return;
    onChange({ dependsOn: [...dependsOn, e.target.value] }, true);
  } },
    el("option", { value: "", text: candidates.length ? T.addDep : T.noDepCand }),
    ...candidates.map((it) => el("option", { value: it.id, text: workItemTitle(it) })));
  depWrap.append(depSel);
  form.append(depWrap);

  // 플랜 루트 체크박스 (선행 작업이 있거나 이미 켜져 있을 때)
  if (dependsOn.length > 0 || value.plan) {
    form.append(el("label", { class: "inline" },
      el("input", { type: "checkbox", checked: !!value.plan, onchange: (e) => onChange({ plan: e.target.checked }, true) }),
      T.planRoot),
      el("div", { class: "tb-hint", text: value.plan ? T.planRootOn : T.planRootOff }));
  }

  // 자동 진행 상세 설정 (접힘)
  const limKey = itemId || "__new__";
  form.append(el("details", { class: "tb-fold", open: limitsOpen.has(limKey), ontoggle: (e) => { if (e.currentTarget.open) limitsOpen.add(limKey); else limitsOpen.delete(limKey); } },
    el("summary", { text: T.limitsTitle }),
    el("div", { class: "tb-hint", text: T.limitsHint }),
    el("div", { class: "tb-grid2" },
      el("div", null,
        el("label", { class: "f", text: T.maxFollowUps }),
        el("input", { type: "number", min: "0", max: "99", step: "1", value: value.maxFollowUps != null ? String(value.maxFollowUps) : "", placeholder: T.inheritPh,
          oninput: (e) => onChange({ maxFollowUps: e.target.value === "" ? null : Number(e.target.value) }) })),
      el("div", null,
        el("label", { class: "f", text: T.permWait }),
        el("input", { type: "number", min: "1", max: "1440", step: "1", value: value.permissionWaitMinutes != null ? String(value.permissionWaitMinutes) : "", placeholder: T.inheritPh,
          oninput: (e) => onChange({ permissionWaitMinutes: e.target.value === "" ? null : Number(e.target.value) }) })))));

  // 저장 / 되돌리기 줄
  const saveBtn = el("button", { class: "b primary", type: "submit", id: "tb-save-btn", disabled: !canSave, text: isNew ? T.add : T.save });
  // 기존 업무의 편집 취소는 초안을 버리고 읽기 보기로 돌아가므로 늘 보인다.
  const discardBtn = el("button", { class: "b", type: "button", id: "tb-discard-btn", style: dirty || !isNew ? "" : "visibility:hidden", text: isNew ? T.discard : T.cancelEdit, onclick: onDiscard });
  form.append(el("div", { class: "btns" }, discardBtn, el("span", { class: "tb-spacer" }), saveBtn));
  return roLock(form);
}

function updateSaveBar(itemId, value, dirty) {
  const canSave = !readOnly() && !busyOps.has(itemId || "create") && dirty && hasWorkContent(value) && validWorkLimits(value) && repoOk(value, !itemId);
  const sb = document.getElementById("tb-save-btn");
  if (sb) sb.disabled = !canSave;
  const db = document.getElementById("tb-discard-btn");
  if (db) db.style.visibility = dirty || itemId ? "" : "hidden";
  const cs = !itemId && document.getElementById("tb-create-send");
  if (cs) cs.disabled = readOnly() || busyOps.has("create") || !(hasWorkContent(value) && validWorkLimits(value) && value.repo && !value.plan && !(value.dependsOn && value.dependsOn.length) && value.status !== "done");
}

// ── 자동 진행 섹션 ──
function pauseText(run) {
  const lastLog = run.log && run.log[run.log.length - 1];
  const max = (lastLog && lastLog.followUpLimit != null) ? lastLog.followUpLimit : AUTO_RUN_LIMITS.maxFollowUps.def;
  const r = T.arReasons[run.pauseReason || "user"];
  const reason = typeof r === "function" ? r(max) : (r || run.pauseReason || "");
  if (!run.pauseDetail) return { reason };
  const literal = ["judge-stop", "followup-limit", "task-busy", "task-changed", "session-ended", "escalated", "permission-timeout"].includes(run.pauseReason);
  return { reason, detail: literal ? run.pauseDetail : errText(run.pauseDetail) };
}

function renderAutoRunSection(root) {
  const td = D.getTasks() || {};
  const items = allItems();
  const cmap = charsMap();
  const run = root.autoRun || null;
  const plan = planItems(root, items);
  const box = el("section", { class: "tb-section", id: "tb-autorun" });
  if (!run && !plan.length) {
    box.style.display = "none";
    box.dataset.key = "none";
    return box;
  }
  const steps = runSteps(root, items);
  const done = steps.filter((s) => s.status === "done").length;
  const titles = new Map(items.map((i) => [i.id, workItemTitle(i)]));
  const runnerId = newFlow() ? run && run.state !== "finished" && run.runner : root.assigneeAgentId;
  const runner = runnerId && cmap.get(runnerId) ? cmap.get(runnerId).name : newFlow() ? T.pickOnStart : T.unassigned;
  const observerEnabled = td.observerEnabled !== false;
  const blocked = run && run.state !== "finished" ? null : startBlockedReason(root, items, cmap, observerEnabled);
  const busyRoot = blocked === "auto-run-runner-busy" ? busyRunRoot(root, items) : null;
  const current = run && run.currentId ? items.find((i) => i.id === run.currentId) : null;
  const usageWaiting = !!(run && run.state === "paused" && run.pauseReason === "usage-wait");
  const guardVal = run ? run.usageGuard !== false : (usageGuardPicks.has(root.id) ? usageGuardPicks.get(root.id) : true);
  const isBusy = busyOps.has("ar:" + root.id);

  box.dataset.key = JSON.stringify([run, done, steps.length, blocked, busyRoot && busyRoot.id, guardVal, isBusy, td.sessionCostEnabled, readOnly()]);
  box.append(el("h3", { text: T.arTitle }));

  if (!run) {
    box.append(el("div", { class: "tb-hint", text: T.arIdle(steps.length - done, runner) }));
  } else if (run.state === "running") {
    const curText = current
      ? `${T.arRunning(workItemTitle(current))} · ${T.arFollowUps(run.followUps || 0, effectiveLimit("maxFollowUps", root, current))}`
      : T.arPreparing;
    box.append(el("div", { style: "font-size:13.5px;font-weight:500", text: newFlow() && runnerId && cmap.get(runnerId) ? `${curText} · ${T.runnerNow(cmap.get(runnerId).name)}` : curText }));
  } else if (run.state === "paused") {
    const p = pauseText(run);
    const pbox = el("div", { class: "tb-ar-paused" },
      el("p", { style: "font-weight:600", text: p.reason }),
      p.detail && el("p", { class: "tb-ar-detail", text: p.detail }),
      usageWaiting && run.usageWait && el("p", { class: "tb-hint", text: T.arUsageWaitDetail(run.usageWait) }));
    box.append(pbox);
  } else if (run.state === "finished") {
    const lastKind = run.log && run.log.length ? run.log[run.log.length - 1].kind : null;
    const msg = lastKind === "root-done" ? T.arFinishedByRoot : root.plan ? T.arFinished : T.arFinishedWithRoot;
    box.append(el("div", { style: "font-size:13.5px", text: msg }));
  }

  const progParts = [T.arProgress(done, steps.length)];
  if (run?.judgeCli) progParts.push(T.arJudge(run.judgeCli));
  if (run && td.sessionCostEnabled && run.costUsd > 0) progParts.push(T.arCost(`$${run.costUsd.toFixed(2)}`));
  box.append(el("div", { class: "tb-hint", text: progParts.join(" · ") }));

  // 실행 제어는 상태 바로 아래에 두고 사용량 옵션·다른 업무 조작과 분리한다.
  const btns = el("div", { class: "btns tb-ar-controls", role: "group", "aria-label": T.arTitle });
  const control = (icon, label, onclick, { style = "", disabled = isBusy } = {}) =>
    el("button", { class: `b ${style}`, type: "button", disabled, onclick }, el("span", { "aria-hidden": "true", text: icon }), " ", label);
  const arPost = (action, extra) => async () => {
    try {
      await runTaskApi("ar:" + root.id, () => api(bq(`/tasks/${encodeURIComponent(root.id)}/autorun`), { method: "POST", body: { action, ...(extra || {}) } }), S.done);
      refreshListOnly();
      const fresh = itemById(root.id);
      if (fresh) { const cur = document.getElementById("tb-autorun"); if (cur) cur.replaceWith(renderAutoRunSection(fresh)); }
    } catch (_) {}
  };
  const finished = run && run.state === "finished";
  if (!run || finished) {
    btns.append(control("▶️", T.arStart, () => startPlan(root, guardVal), { style: "primary", disabled: !!blocked || isBusy }));
  }
  if (run && run.state === "paused") {
    btns.append(control(usageWaiting ? "⏩" : "▶️", usageWaiting ? T.arSkipWait : T.arResume, arPost("resume"), { style: "primary" }));
  }
  if (run && (run.state === "running" || usageWaiting)) {
    btns.append(control("⏸️", T.arPause, arPost("pause")));
  }
  if (run && run.state !== "running") {
    btns.append(control(finished ? "🧹" : "⏹️", finished ? T.arClear : T.arEnd, arPost("end"), { style: finished ? "" : "danger" }));
  }
  box.append(btns);

  if (blocked) {
    const h = el("div", { class: "tb-hint err" }, errText(blocked));
    if (busyRoot) {
      h.append(" ", el("button", { class: "b", type: "button", "data-ro-ok": "", style: "padding:2px 8px;font-size:12px", text: T.arOpenBusy(workItemTitle(busyRoot)), onclick: () => selectTask(busyRoot.id) }));
    }
    box.append(h);
  }
  if (run && run.state !== "running") box.append(el("div", { class: "tb-hint", text: T.arEndHint }));

  // 사용량 대기 체크박스
  box.append(el("label", { class: "inline", style: "font-size:13px" },
    el("input", { type: "checkbox", checked: guardVal, disabled: isBusy, onchange: async (e) => {
      const on = e.target.checked;
      usageGuardPicks.set(root.id, on);
      if (run && run.state !== "finished") {
        try { await runTaskApi("ar:" + root.id, () => api(bq(`/tasks/${encodeURIComponent(root.id)}/autorun`), { method: "POST", body: { action: "usage-guard", usageGuard: on } })); } catch (_) {}
      }
    } }),
    T.arUsageGuard));

  if (run && run.log && run.log.length) {
    const ol = el("ol", { class: "tb-log" });
    for (const entry of run.log) {
      const time = new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const title = titles.get(entry.taskId || "") || T.missingWork;
      const headFn = T.arLogKinds[entry.kind];
      const head = headFn ? headFn(title) : entry.kind;
      let txt = "";
      if (entry.kind === "pause") {
        const rr = T.arReasons[entry.text || "user"];
        txt = typeof rr === "function" ? rr(entry.followUpLimit != null ? entry.followUpLimit : AUTO_RUN_LIMITS.maxFollowUps.def) : (rr || entry.text || "");
      } else if (entry.text === "ctl") txt = T.arViaCtl;
      else if (entry.text && entry.text.trim()) txt = entry.text.trim();
      ol.append(el("li", null, el("time", { text: time }), el("strong", { text: head }), txt && el("span", { class: "tb-log-text", text: txt })));
    }
    box.append(el("details", { class: "tb-fold", open: logOpen.has(root.id), ontoggle: (e) => { if (e.currentTarget.open) logOpen.add(root.id); else logOpen.delete(root.id); } },
      el("summary", { text: T.arLog(run.log.length) }), ol));
  }
  return roLock(box);
}

// ── 예약 섹션 ──
// 작업 큐 영역(보기 전용). 루트: 상태·처리 중·대기·실패·거절 수. 요청: 큐·요청한 쪽·시도·결과·실패 이유.
function renderQueueSection(item) {
  const items = allItems();
  const box = el("section", { class: "tb-section tb-queue", id: "tb-queue" });
  if (!item.queue && !item.queueRoot) { box.style.display = "none"; box.dataset.key = "none"; return box; }
  const titleOf = (id) => { const it = items.find((i) => i.id === id); return it ? workItemTitle(it) : T.missingWork; };
  const line = (text, cls) => el("div", { class: cls || "tb-hint", text });
  if (item.queue) {
    const q = item.queue;
    const members = queueMembers(item, items);
    const state = queueState(item, items);
    const detached = items.filter((i) => i.queueRoot === item.id && i.status === "done").length;
    const failures = (q.failures || []).slice().reverse();
    const rejections = q.rejections || [];
    const unseen = rejections.filter((r) => !r.seen).length;
    box.dataset.key = JSON.stringify([q, members.map((m) => [m.id, m.status]), detached, item.queueTrigger || null]);
    box.append(el("h3", {}, T.qTitle + " ", el("span", { class: "tb-pill queue" + (state === "off" ? " off" : state === "usage" ? " warn" : ""), text: T.qState[state] })));
    box.append(line(state === "running" ? T.qText.running(titleOf(q.current.taskId)) : T.qText[state], "tb-q-state"));
    if (state === "usage") box.append(line(T.qUsageWait(q.usageWait), "tb-hint warn"));
    if (q.usageGuard === false) box.append(line(T.qUsageOff));
    else box.append(line(T.qUsageLimits((q.usageLimits && q.usageLimits.session) || 95, (q.usageLimits && q.usageLimits.weekly) || 95)));
    const tl = q.timeLimit;
    if (tl && tl.minutes >= 5) {
      // 앱 workQueueRun.ts `effectiveHandoffMinutes`와 같다(기본 10분, 제한의 절반을 넘지 않는다).
      const handoff = Math.max(1, Math.min(tl.handoffMinutes || 10, Math.floor(tl.minutes / 2)));
      box.append(line(T.qTimeLimit(tl.minutes, handoff)));
      if (q.current) {
        const deadline = q.current.startedAt + tl.minutes * 60000;
        const sent = q.current.handoffAt != null;
        box.append(line(T.qDeadline(fmtTime(sent ? q.current.handoffAt : deadline - handoff * 60000), fmtTime(deadline), sent)));
      }
    }
    box.append(line(T.qCounts(members.filter((m) => m.status === "todo").length, members.filter((m) => m.status === "review").length, detached)));
    if (members.length) {
      const ol = el("ol", { class: "tb-q-list" });
      for (const m of members) ol.append(el("li", {},
        el("button", { class: "tb-q-link", type: "button", "data-ro-ok": "", text: workItemTitle(m), onclick: () => selectTask(m.id) }),
        el("small", { text: ` · ${requesterText(m.requester)} · ${T.qAttempt(m.attempt || 1, MAX_QUEUE_ATTEMPTS)} · ${queueResultText(queueRequestResult(m, items))}` })));
      box.append(el("details", { open: "" }, el("summary", { text: T.qMembers(members.length) }), ol));
    }
    if (failures.length) {
      const ol = el("ol", { class: "tb-q-list" });
      for (const f of failures) ol.append(el("li", {},
        el("small", { text: fmtTime(f.at) + " " }),
        el("button", { class: "tb-q-link", type: "button", "data-ro-ok": "", text: f.title || titleOf(f.taskId), onclick: () => selectTask(f.taskId) }),
        el("small", { text: ` · ${requesterText(f.requester)} · ${T.qAttempt(f.attempt, MAX_QUEUE_ATTEMPTS)} · ${f.delivered ? T.qDelivered : T.qUndelivered}` }),
        el("div", { class: "tb-hint", text: (T.qReasons[f.reason] || f.reason) + (f.detail ? " — " + f.detail : "") })));
      box.append(el("details", {}, el("summary", { text: T.qFailures(failures.length) }), ol));
    }
    if (rejections.length) box.append(line(T.qRejections(rejections.length, unseen), unseen ? "tb-hint warn" : "tb-hint"));
    const tr = item.queueTrigger;
    if (tr) {
      const ts = triggerState(item);
      const parts = [ruleText(triggerRule(tr.schedule))];
      if (tr.nextAt && (ts === "on" || ts === "failing" || ts === "running")) parts.push(T.qtNext(fmtTime(tr.nextAt)));
      if (tr.failures) parts.push(T.qtFailures(tr.failures, tr.maxFailures));
      const tbox = el("div", { class: "tb-q-trigger" },
        el("div", {}, el("strong", { text: T.qtTitle + " " }), el("span", { class: triggerPillClass(ts), text: T.qtState[ts] })),
        line(parts.filter(Boolean).join(" · ")));
      const lr = tr.lastRun;
      if (lr) {
        const st = (T.qtLast[lr.status] || lr.status) + (lr.exit != null && lr.status !== "ok" ? ` (${T.qtExit(lr.exit)})` : "");
        tbox.append(line(T.qtLastLine(fmtTime(lr.endedAt || lr.startedAt), st, lr.created, lr.seenSkipped, lr.invalid), lr.status === "ok" ? "tb-hint" : "tb-hint warn"));
      }
      tbox.append(line(T.qtAppOnly));
      box.append(tbox);
    }
    box.append(line(T.qHowTo(item.id)));
    box.append(line(T.qAppOnly));
    return box;
  }
  const res = queueRequestResult(item, items);
  const failure = res.failure || null;
  box.dataset.key = JSON.stringify([item.status, item.attempt, res.kind, res.position, failure, res.root && res.root.title]);
  box.append(el("h3", {}, T.qReqTitle + " ", el("span", { class: "tb-pill" + (res.kind === "failed" ? " warn" : " queue"), text: queueResultText(res) })));
  box.append(el("div", {}, T.qQueue + ": ", res.root
    ? el("button", { class: "tb-q-link", type: "button", "data-ro-ok": "", text: workItemTitle(res.root), onclick: () => selectTask(res.root.id) })
    : el("span", { text: T.qMissing })));
  box.append(line(`${T.qRequester}: ${requesterText(item.requester)} · ${T.qAttempt(item.attempt || 1, MAX_QUEUE_ATTEMPTS)}${item.retryOf ? ` · ${T.qRetryOf} ${item.retryOf}` : ""}`));
  if (failure) {
    box.append(line(`${T.qReasons[failure.reason] || failure.reason} (${fmtTime(failure.at)}, ${failure.delivered ? T.qDelivered : T.qUndelivered})`, "tb-hint warn"));
    if (failure.detail) box.append(el("div", { class: "tb-q-detail", text: failure.detail }));
  }
  return box;
}

function renderScheduleSection(item) {
  const items = allItems();
  const sc = item.schedule || null;
  const ed = schedEditors.get(item.id) || { open: false, draft: makeSchedDraft(sc && sc.rule) };
  const box = el("section", { class: "tb-section", id: "tb-sched" });

  if (!sc && (item.status === "done" || item.scheduledFrom || item.queue || item.queueRoot)) {
    box.style.display = "none";
    box.dataset.key = "none";
    return box;
  }

  const isPlan = planItems(item, items).length > 0;
  const now = Date.now();
  const canEnable = !!(sc && !sc.enabled && validScheduleRule(sc.rule, now) && item.status !== "done");
  const isBusy = busyOps.has("sc:" + item.id);

  box.dataset.key = JSON.stringify([sc, item.status, ed.open, isBusy, readOnly()]);
  box.append(el("h3", { text: T.scTitle }));

  if (!sc && !ed.open) box.append(el("div", { class: "tb-hint", text: T.scNone }));
  if (sc) {
    box.append(el("div", { style: "font-size:13.5px" },
      el("strong", { text: ruleText(sc.rule) }),
      " · ",
      sc.enabled
        ? el("span", { text: sc.nextAt != null ? T.scNext(formatLocalMinute(sc.nextAt)) : T.scOn })
        : el("span", { style: "color:var(--warn)", text: T.scOff })));
    if (!sc.enabled) box.append(el("div", { class: "tb-hint", text: item.status === "done" ? T.scOffDone : canEnable ? T.scOffHint : T.scOffInvalid }));
    if (sc.lastRunAt != null) box.append(el("div", { class: "tb-hint", text: T.scLastRun(formatLocalMinute(sc.lastRunAt)) }));
    if (sc.lastSkip) {
      const rText = T.scSkipReasons[sc.lastSkip.reason] || sc.lastSkip.reason;
      const detail = sc.lastSkip.detail ? ` (${errText(sc.lastSkip.detail)})` : "";
      box.append(el("div", { class: "tb-hint", text: T.scLastSkip(formatLocalMinute(sc.lastSkip.at), rText + detail) }));
    }
  }

  const recurring = (ed.open ? ed.draft.kind : sc && sc.rule && sc.rule.kind) !== "once" && (ed.open || !!sc);
  if (ed.open || sc) {
    box.append(el("div", { class: "tb-hint", text: recurring ? (isPlan ? T.scHintRecPlan : T.scHintRec) : (isPlan ? T.scHintOncePlan : T.scHintOnce) }));
  }

  const scPost = (body, msg) => async () => {
    // 새 흐름 보드: 켜는 것(enable·set)은 켤 때 담당을 시작 창에서 고른다.
    if (newFlow() && (body.action === "enable" || body.action === "set")) {
      return openStart({ title: T.startSchedule(workItemTitle(item)), itemId: item.id, item, mode: "schedule", run: (agentId) => scSend({ ...body, ...(agentId ? { agentId } : {}) }, msg, true) });
    }
    try { await scSend(body, msg); } catch (_) {}
  };
  const scSend = async (body, msg, quiet) => {
    await runTaskApi("sc:" + item.id, () => api(bq(`/tasks/${encodeURIComponent(item.id)}/schedule`), { method: "POST", body }), msg || S.saved, quiet);
    schedEditors.delete(item.id);
    refreshListOnly();
    const fresh = itemById(item.id);
    if (fresh) {
      const cur = document.getElementById("tb-sched"); if (cur) cur.replaceWith(renderScheduleSection(fresh));
      const sa = document.getElementById("tb-sendact"); if (sa) sa.replaceWith(renderSendActions(fresh));
    }
  };

  if (ed.open) {
    const redraw = () => { const cur = document.getElementById("tb-sched"); if (cur) cur.replaceWith(renderScheduleSection(item)); };
    const upd = (p) => { ed.draft = { ...ed.draft, ...p }; schedEditors.set(item.id, ed); redraw(); };
    const rule = ruleOfDraft(ed.draft);
    const valid = validScheduleRule(rule, Date.now());
    let invalidHint = "";
    if (!valid) {
      if (ed.draft.kind === "once") invalidHint = T.scInvalidPast;
      else if (ed.draft.kind === "interval") invalidHint = T.scInvalidInterval;
      else if (ed.draft.kind === "weekly" && !ed.draft.days.length) invalidHint = T.scInvalidDays;
      else invalidHint = T.scInvalidTime;
    }

    box.append(el("label", { class: "f", text: T.scKind }),
      el("select", { onchange: (e) => upd({ kind: e.target.value }) },
        ...["once", "interval", "daily", "weekly"].map((k) => el("option", { value: k, text: T.scKinds[k], selected: ed.draft.kind === k }))));

    if (ed.draft.kind === "once") {
      box.append(el("label", { class: "f", text: T.scWhen }),
        el("input", { type: "datetime-local", value: `${ed.draft.date}T${ed.draft.time}`, onchange: (e) => {
          const [date, time = ""] = e.target.value.split("T");
          upd({ date, time: time.slice(0, 5) });
        } }));
    }
    if (ed.draft.kind === "interval") {
      box.append(el("div", { class: "tb-sched-row", style: "margin-top:8px" },
        el("label", null, el("span", { class: "sub", text: T.scEvery }),
          el("input", { type: "number", min: "1", step: "1", value: Number.isFinite(ed.draft.amount) ? String(ed.draft.amount) : "", onchange: (e) => upd({ amount: Number(e.target.value) }) })),
        el("select", { onchange: (e) => upd({ unit: e.target.value }) },
          ...["m", "h", "d"].map((u) => el("option", { value: u, text: T.scUnits[u], selected: ed.draft.unit === u })))));
    }
    if (ed.draft.kind === "weekly") {
      box.append(el("label", { class: "f", text: T.scDays }),
        el("div", { class: "tb-days" },
          ...DAY_ORDER.map((day) => {
            const on = ed.draft.days.includes(day);
            return el("label", { class: "tb-day" + (on ? " on" : "") },
              el("input", { type: "checkbox", checked: on, onchange: (e) => upd({ days: e.target.checked ? [...ed.draft.days, day] : ed.draft.days.filter((x) => x !== day) }) }),
              weekdayName(day));
          })));
    }
    if (ed.draft.kind === "daily" || ed.draft.kind === "weekly") {
      box.append(el("label", { class: "f", text: T.scTime }),
        el("input", { type: "time", value: ed.draft.time, onchange: (e) => upd({ time: e.target.value }) }));
    }
    if (invalidHint) box.append(el("div", { class: "tb-hint err", text: invalidHint }));
    box.append(el("div", { class: "btns" },
      el("button", { class: "b", type: "button", text: T.scCancel, onclick: () => { schedEditors.delete(item.id); redraw(); } }),
      el("span", { class: "tb-spacer" }),
      el("button", { class: "b primary", type: "button", disabled: !valid || isBusy, text: T.scSaveOn, onclick: scPost({ action: "set", rule }) })));
  } else {
    const btns = el("div", { class: "btns" });
    if (sc) btns.append(el("button", { class: "b", type: "button", disabled: isBusy, text: T.scRemove, onclick: scPost({ action: "remove" }) }));
    btns.append(el("span", { class: "tb-spacer" }));
    if (item.status !== "done") {
      btns.append(el("button", { class: "b", type: "button", disabled: isBusy, text: sc ? T.scChange : T.scAdd, onclick: () => {
        schedEditors.set(item.id, { open: true, draft: makeSchedDraft(sc && sc.rule) });
        const cur = document.getElementById("tb-sched");
        if (cur) cur.replaceWith(renderScheduleSection(item));
      } }));
    }
    if (sc && sc.enabled) btns.append(el("button", { class: "b", type: "button", disabled: isBusy, text: T.scTurnOff, onclick: scPost({ action: "disable" }) }));
    if (canEnable) btns.append(el("button", { class: "b primary", type: "button", disabled: isBusy, text: T.scTurnOn, onclick: scPost({ action: "enable" }) }));
    box.append(btns);
  }
  return roLock(box);
}

// ── 보내기·완료·삭제·순서변경 하단 액션 줄 ──
function siblingsForReorder(item) {
  const items = allItems();
  const cmap = charsMap();
  const gk = groupKeyOf(item, cmap);
  return items.filter((i) => i.status === item.status && groupKeyOf(i, cmap) === gk)
    .sort(compareWorkOrder);
}

function renderSendActions(item) {
  const items = allItems();
  const cmap = charsMap();
  const patch = edits.get(item.id) || {};
  const value = { ...item, ...patch };
  const dirty = hasDraftChanges(item, patch);
  const blocked = sendBlockedReason(value, item, items, cmap);
  const targetChar = value.assigneeAgentId ? cmap.get(value.assigneeAgentId) : null;
  // 이 머신 보드는 시작 창이 재시작 경고를 대신한다.
  const restart = !newFlow() && !blocked && (needRestart.has(item.id) || busyShell(targetChar));
  const what = targetChar && targetChar.cli ? S.cliRunning(CLI_NAMES[targetChar.cli] || targetChar.cli) : busyShell(targetChar) ? S.cliBusy : S.restartNeeded;
  const sending = busyOps.has("send:" + item.id);
  const canSend = !sending && !blocked && hasWorkContent(value) && validWorkLimits(value);
  const sibs = siblingsForReorder(item);
  const idx = sibs.findIndex((s) => s.id === item.id);
  const prevSib = idx > 0 ? sibs[idx - 1] : null;
  const nextSib = idx >= 0 && idx < sibs.length - 1 ? sibs[idx + 1] : null;

  const box = el("div", { id: "tb-sendact", "data-key": JSON.stringify([item.status, dirty, blocked, restart, what, targetChar && targetChar.agentId, sending, canSend, prevSib && prevSib.id, nextSib && nextSib.id, readOnly()]) });

  const doSend = async () => {
    if (!canSend) return;
    if (newFlow()) {
      return openStart({
        title: T.startSend(workItemTitle(value)), itemId: item.id, item: value, mode: "send",
        run: async (agentId, o) => {
          if (dirty) await saveEdit(item.id);
          await runTaskApi("send:" + item.id, () => api(bq(`/tasks/${encodeURIComponent(item.id)}/send`), { method: "POST", body: { restart: !!o.restart, ...(agentId ? { agentId } : {}) } }), S.done, true);
        },
      });
    }
    try {
      if (dirty) await saveEdit(item.id);
      await runTaskApi("send:" + item.id, () => api(bq(`/tasks/${encodeURIComponent(item.id)}/send`), { method: "POST", body: { restart } }), S.done);
      needRestart.delete(item.id);
    } catch (e) {
      if (e && e.code === "restart-required") {
        needRestart.add(item.id);
        const cur = document.getElementById("tb-sendact");
        if (cur) cur.replaceWith(renderSendActions(item));
      }
    }
  };

  if (restart) {
    box.append(el("div", { class: "warn", text: "⚠ " + S.restartWarn(what) }));
    if (targetChar && D.termPreview) {
      const prev = D.termPreview(targetChar.agentId);
      if (prev) box.append(prev);
    }
  }

  const row = el("div", { class: "tb-actions" },
    confirmBtn(T.deleteBtn, async () => {
      try {
        await runTaskApi("del:" + item.id, () => api(bq(`/tasks/${encodeURIComponent(item.id)}/delete`), { method: "POST", body: {} }), S.deleted);
        edits.delete(item.id);
        schedEditors.delete(item.id);
        if (view.task === item.id) view.task = null;
        D.render();
      } catch (_) {}
    }, "b danger"),
    prevSib && el("button", { class: "b", type: "button", text: T.moveUp, onclick: () => reorderCard(item.id, prevSib.id, false) }),
    nextSib && el("button", { class: "b", type: "button", text: T.moveDown, onclick: () => reorderCard(item.id, nextSib.id, true) }),
    el("span", { class: "tb-spacer" }),
    item.status !== "done" && el("button", { class: "b", type: "button", disabled: sending, text: T.markDone, onclick: async () => {
      try {
        await runTaskApi("done:" + item.id, () => api(bq(`/tasks/${encodeURIComponent(item.id)}/done`), { method: "POST", body: {} }), S.markedDone);
        const p = edits.get(item.id);
        if (p) { delete p.status; if (!Object.keys(p).length) edits.delete(item.id); }
        refreshListOnly();
        const fresh = itemById(item.id);
        if (fresh) { const cur = document.getElementById("tb-detail"); if (cur) cur.replaceWith(renderDetailPanel(fresh)); }
      } catch (_) {}
    } }),
    restart
      ? confirmBtn(T.restartSend, doSend, "b danger")
      : el("button", { class: "b primary", type: "button", disabled: !canSend, text: sending ? T.sending : dirty ? T.saveAndSend : T.send, onclick: doSend }));

  box.append(row);
  if (blocked) box.append(el("div", { class: "tb-hint err", text: errText(blocked) }));
  return roLock(box);
}

// ── 편집 저장 ──
async function saveEdit(itemId) {
  const item = itemById(itemId);
  const raw = edits.get(itemId);
  if (!item || !raw || !hasDraftChanges(item, raw)) return;
  const patch = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "assigneeAgentId") patch.assigneeAgentId = v || null;
    else if (k === "agent") patch.agent = v && v.cli ? v : null;
    else if (k === "dependsOn") patch.dependsOn = v && v.length ? v : null;
    else if (k === "maxFollowUps" || k === "permissionWaitMinutes") patch[k] = v == null || v === "" ? null : v;
    else patch[k] = v;
  }
  await runTaskApi("edit:" + itemId, () => api(bq(`/tasks/${encodeURIComponent(itemId)}/edit`), { method: "POST", body: patch }), S.saved);
  edits.delete(itemId);
  needRestart.delete(itemId);
}

// ── 상세/새 업무 패널 ──
// 이 업무의 세션이 지금 살아 있으면 그 캐릭터. 마지막 연결 세션이 그 캐릭터의 지금 세션이거나 캐릭터가 지금 이 업무를 하고 있을 때.
function sessionChar(item) {
  const c = item.assigneeAgentId ? D.charOf(item.assigneeAgentId) : null;
  if (!c || c.office || !c.session || (c.session.state !== "running" && c.session.state !== "starting")) return null;
  const ids = item.sessionIds || [];
  const last = ids[ids.length - 1];
  return (last && c.session.sessionId === last) || (c.work && c.work.id === item.id) ? c : null;
}

/** 진행 세션 카드: 초상·이름·상태 칩·답 대기·최근 출력. 누르면 그 캐릭터 화면(터미널·대화 로그)으로. */
function renderSessionCard(item) {
  const c = sessionChar(item);
  if (!c) return el("div", { id: "tb-session", "data-key": "" });
  const [cls] = phaseOf(c);
  const wait = cls === "human" ? waitingMessage(c) : null;
  const chipsEl = D.chips(c);
  const open = () => D.openAgent(c.agentId);
  return el("div", { id: "tb-session", "data-key": JSON.stringify([c.agentId, c.name, c.portrait || 0, chipsEl.textContent, wait, D.placeOf(c)]) },
    el("div", { class: "card clickable tb-session" + (wait ? " ask" : ""), role: "button", tabindex: "0", title: T.sessionOpen,
      onclick: open, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } } },
      el("div", { class: "row" }, avatar(c),
        el("div", { class: "grow" },
          el("div", { class: "name", text: c.name }),
          el("div", { class: "sub", title: cwdOf(c), text: [T.sessionSub, D.placeOf(c)].filter(Boolean).join(" · ") })),
        chipsEl, el("span", { class: "tb-session-go", "aria-hidden": "true", text: "›" })),
      wait && el("div", { class: "wait", text: wait }),
      D.previewSlot(c)));
}

function renderAttention(item) {
  const box = el("div", { id: "tb-att" });
  const waiting = itemNeedsHuman(item);
  const c = item.assigneeAgentId ? D.charOf(item.assigneeAgentId) : null;
  const msg = waiting && c ? waitingMessage(c) : null;
  // 진행 세션 카드가 있으면 답 대기도 그 카드가 보인다.
  const carded = !!sessionChar(item);
  box.dataset.key = JSON.stringify([waiting, c && c.agentId, msg, carded]);
  if (!waiting || !c || carded) return box;
  box.append(el("div", { class: "tb-att" },
    el("div", { class: "grow", text: "⚠ " + T.attentionBanner(c.name, msg) }),
    el("button", { class: "b warn-btn", type: "button", text: T.openChatAnswer, onclick: () => D.openAgent(c.agentId) })));
  return box;
}

function renderDetailHeadChips(item) {
  const c = item.assigneeAgentId ? D.charOf(item.assigneeAgentId) : null;
  const waiting = itemNeedsHuman(item);
  // 진행 세션 카드가 있으면 그 카드가 캐릭터 화면으로 가는 길이라 대화 로그 단추는 뺀다.
  const carded = !!sessionChar(item);
  const box = el("div", { id: "tb-head-chips", style: "display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap", "data-key": JSON.stringify([item.status, c && c.agentId, waiting, carded]) },
    el("span", { class: "tb-pill st-" + item.status, text: T.status[item.status] || item.status }),
    c && !carded && el("button", { class: "b" + (waiting ? " warn-btn" : ""), type: "button", style: "padding:3px 9px;font-size:12px", text: T.openChat, onclick: () => D.openAgent(c.agentId) }));
  return box;
}

function renderCreatePanel() {
  const panel = el("div", { class: "tb-detail", id: "tb-detail", "data-mode": "create" });
  if (!WIDE.matches) {
    panel.append(el("button", { class: "back", type: "button", text: S.back, onclick: () => { creating = false; D.render(); } }));
  }
  const d = boardDraft() || (createDraft = emptyCreateDraft());
  const dirty = hasWorkContent(d) || !!d.assigneeAgentId || !!d.repo || !!d.agent || (d.dependsOn && d.dependsOn.length > 0) || !!d.plan || d.status !== "todo";
  const local = newFlow();
  const card = el("div", { class: "card" },
    el("div", { class: "tb-panel-head" },
      el("h2", { text: T.newWorkTitle }),
      WIDE.matches && el("button", { class: "b", type: "button", text: "×", onclick: () => { creating = false; D.render(); } })),
    renderEditorForm({
      creating: true,
      value: d,
      dirty,
      onChange: (p, structural) => {
        createDraft = { ...createDraft, ...p };
        if (structural) { const cur = document.getElementById("tb-detail"); if (cur) cur.replaceWith(renderCreatePanel()); }
        else updateSaveBar(null, createDraft, true);
      },
      onSave: async () => {
        const body = {
          title: createDraft.title || "",
          body: createDraft.body || "",
          status: createDraft.status || "todo",
          ...(local ? { repo: createDraft.repo } : { assigneeAgentId: createDraft.assigneeAgentId || null }),
          agent: createDraft.agent && createDraft.agent.cli ? createDraft.agent : null,
          dependsOn: createDraft.dependsOn && createDraft.dependsOn.length ? createDraft.dependsOn : null,
          plan: !!createDraft.plan,
          maxFollowUps: createDraft.maxFollowUps != null ? createDraft.maxFollowUps : null,
          permissionWaitMinutes: createDraft.permissionWaitMinutes != null ? createDraft.permissionWaitMinutes : null,
          send: false,
        };
        try {
          const res = await runTaskApi("create", () => api(bq("/tasks"), { method: "POST", body }), S.saved);
          createDraft = null;
          creating = false;
          view.task = (res && res.itemId) || null;
          D.render();
        } catch (_) {}
      },
      onDiscard: () => { createDraft = null; creating = false; D.render(); },
    }));
  // 새 흐름 보드: 만들면서 바로 보낸다(시작 창에서 맡길 캐릭터를 고른다). 플랜 루트·선행이 있으면 보내지 않는다.
  if (local && !readOnly()) {
    const can = hasWorkContent(d) && validWorkLimits(d) && !!d.repo && !d.plan && !(d.dependsOn && d.dependsOn.length) && d.status !== "done";
    card.append(el("div", { class: "btns" }, el("span", { class: "tb-spacer" }),
      el("button", { class: "b", type: "button", id: "tb-create-send", disabled: !can || busyOps.has("create"), text: T.createSend, onclick: () => {
        const draft = createDraft;
        const entry = registryEntry(draft.repo);
        openStart({
          title: T.startSend(workItemTitle(draft)), ...(entry ? { repoId: entry.id } : {}), mode: "send",
          run: async (agentId, o) => {
            const body = { title: draft.title || "", body: draft.body || "", status: "todo", repo: draft.repo, agent: draft.agent && draft.agent.cli ? draft.agent : null,
              maxFollowUps: draft.maxFollowUps != null ? draft.maxFollowUps : null, permissionWaitMinutes: draft.permissionWaitMinutes != null ? draft.permissionWaitMinutes : null,
              send: true, restart: !!o.restart, ...(agentId ? { agentId } : {}) };
            const res = await runTaskApi("create", () => api(bq("/tasks"), { method: "POST", body }), S.done, true);
            createDraft = null; creating = false;
            view.task = (res && res.itemId) || null;
            D.render();
          },
        });
      } })));
  }
  panel.append(card);
  return panel;
}

function renderDetailPanel(item) {
  const panel = el("div", { class: "tb-detail", id: "tb-detail", "data-mode": "item", "data-id": item.id, "data-rev": String(item.updatedAt || 0) });
  if (!WIDE.matches) {
    panel.append(el("button", { class: "back", type: "button", text: S.back, onclick: () => { view.task = null; D.render(); } }));
  }
  const patch = edits.get(item.id) || {};
  const value = { ...item, ...patch };
  const dirty = hasDraftChanges(item, patch);
  const redraw = () => { const cur = document.getElementById("tb-detail"); if (cur) cur.replaceWith(renderDetailPanel(itemById(item.id) || item)); };

  const idBar = el("span", { class: "tb-idbar" },
    el("code", { text: item.id }),
    el("button", { class: "b", type: "button", title: T.copyId, text: "⧉", onclick: () => copyText(item.id) }));

  const lastErr = el("div", { id: "tb-lasterr", "data-key": item.lastError || "" },
    item.lastError && el("div", { class: "warn", role: "alert", text: "⚠ " + errText(item.lastError) }));

  const card = el("div", { class: "card" },
    renderAttention(item),
    el("div", { class: "tb-panel-head" },
      el("h2", { text: workItemTitle(item) }),
      idBar,
      renderDetailHeadChips(item),
      WIDE.matches && el("button", { class: "b", type: "button", text: "×", onclick: () => { view.task = null; D.render(); } })),
    renderSessionCard(item),
    !editing.has(item.id) && !dirty ? renderTaskView(item, () => { editing.add(item.id); redraw(); }) : renderEditorForm({
      itemId: item.id,
      value,
      creating: false,
      dirty,
      onChange: (p, structural) => {
        const next = { ...(edits.get(item.id) || {}), ...p };
        edits.set(item.id, next);
        const merged = { ...item, ...next };
        const isDirty = hasDraftChanges(item, next);
        if (structural) {
          const cur = document.getElementById("tb-detail");
          if (cur) cur.replaceWith(renderDetailPanel(item));
        } else {
          updateSaveBar(item.id, merged, isDirty);
          const sa = document.getElementById("tb-sendact");
          if (sa) sa.replaceWith(renderSendActions(item));
        }
      },
      onSave: async () => {
        try {
          await saveEdit(item.id);
          editing.delete(item.id);
          refreshListOnly();
          const fresh = itemById(item.id);
          if (fresh) { const cur = document.getElementById("tb-detail"); if (cur) cur.replaceWith(renderDetailPanel(fresh)); }
        } catch (_) {}
      },
      onDiscard: () => {
        edits.delete(item.id);
        editing.delete(item.id);
        const cur = document.getElementById("tb-detail");
        if (cur) cur.replaceWith(renderDetailPanel(item));
      },
    }),
    lastErr,
    renderAutoRunSection(item),
    item.plan && (item.dependsOn || []).length > 0 && renderPlanMdActions(item),
    renderQueueSection(item),
    renderScheduleSection(item),
    renderSendActions(item),
    renderHistorySection(item));

  panel.append(card);
  return panel;
}

// ── 진행 대화 로그 ──
// 이 업무를 진행한 세션들의 CLI 전사를 캐릭터 대화 로그와 같은 모양으로 보인다. 서버는 `task~<업무 id>`를
// 업무 대화 로그로 알아보므로(`webdash::task_log`) 캐릭터 로그를 그리고 받던 코드를 그대로 쓴다. 이 머신 보드만.
let historyOpen = null; // 펼친 업무 id
function historyKey(id) { return "task~" + id; }
function historyLog(id) {
  const box = D.renderLog(historyKey(id), "tb-history-log");
  const empty = box.querySelector(":scope > .empty");
  if (empty && empty.textContent === S.noLog) empty.textContent = T.historyNone;
  return box;
}
function renderHistorySection(item) {
  const box = el("section", { class: "tb-section tb-history", id: "tb-history" });
  const n = (item.sessionIds || []).length;
  const open = historyOpen === item.id;
  box.dataset.key = JSON.stringify([n, open, localBoard()]);
  if (!localBoard() || !n) { box.style.display = "none"; return box; }
  box.append(el("h3", {}, T.historyTitle + " ",
    el("button", { class: "b", type: "button", style: "padding:3px 9px;font-size:12px", "aria-expanded": String(open), "aria-controls": "tb-history-log",
      text: open ? T.historyHide : T.historyShow, onclick: () => toggleHistory(item) })));
  box.append(open ? historyLog(item.id) : el("div", { class: "tb-hint", text: T.historyHint(n) }));
  return box;
}
function toggleHistory(item) {
  historyOpen = historyOpen === item.id ? null : item.id;
  const cur = document.getElementById("tb-history");
  if (cur) cur.replaceWith(renderHistorySection(itemById(item.id) || item));
  if (historyOpen) D.refreshLog(historyKey(historyOpen), true).then(onHistory, (e) => console.warn("task log", e));
}
/** 폴링이 받은 업무 대화 로그를 그린다(`refreshLog`의 결과: same·append·reset). */
function onHistory(mode) {
  const box = document.getElementById("tb-history-log");
  if (!box || !historyOpen || box._agent !== historyKey(historyOpen)) return;
  if (mode === "reset") box.replaceWith(historyLog(historyOpen));
  else if (mode === "append") D.appendLog(box);
}

// ── 마크다운 플랜 (가져오기·고치기·내보내기) ──
// 검사·적용은 앱 렌더러가 지금 보드와 맞춰 한다(CLI·앱과 같은 규칙). 검사한 뒤 글이나 force를 바꾸면 다시 검사한다.
function startPlanMd(text, editing) {
  creating = false;
  view.task = null;
  planMd = { board: boardId(), text: text || "", force: false, checked: null, busy: false, editing: !!editing };
  D.render();
  if (!WIDE.matches) window.scrollTo(0, 0);
}
function closePlanMd() { planMd = null; D.render(); }
function planIssueText(issue) {
  const known = T.pmIssues[issue.code];
  const text = known ? known.replace(/\{\{value\}\}/g, issue.value || "") : issue.message;
  return issue.line ? T.pmAtLine(issue.line, text) : text;
}
async function fetchPlanMd(id) {
  try { return await api(bq(`/tasks/${encodeURIComponent(id)}/plan-md`)); }
  catch (e) { toast(e.message); return null; }
}
function renderPlanMdActions(item) {
  return el("section", { class: "tb-section tb-plan-md-actions" },
    el("h3", { text: T.pmLabel }),
    el("div", { class: "tb-actions" },
      el("button", { class: "b", type: "button", disabled: readOnly(), text: T.pmEdit, onclick: async () => { const r = await fetchPlanMd(item.id); if (r) startPlanMd(r.text, true); } }),
      el("button", { class: "b", type: "button", "data-ro-ok": "", text: T.pmDownload, onclick: async () => {
        const r = await fetchPlanMd(item.id);
        if (!r) return;
        const name = `${(r.title || "plan").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "plan"}.md`;
        const url = URL.createObjectURL(new Blob([r.text], { type: "text/markdown;charset=utf-8" }));
        const a = el("a", { href: url, download: name });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } }),
      el("button", { class: "b", type: "button", "data-ro-ok": "", text: T.pmCopy, onclick: async () => { const r = await fetchPlanMd(item.id); if (r) copyText(r.text); } })));
}
function renderPlanMdSummary(change) {
  const box = el("div", { class: "tb-plan-md-summary", role: "status" },
    el("p", null, el("strong", { text: change.createdPlan ? T.pmNewPlan(change.rootTitle) : T.pmUpdatePlan(change.rootTitle) }), " ",
      T.pmCounts(change.creates.length, change.updates.length, change.deletes.length, change.unchanged)));
  if (!change.creates.length && !change.updates.length && !change.deletes.length) box.append(el("p", { class: "tb-hint", text: T.pmNoop }));
  else {
    const ul = el("ul");
    for (const c of change.creates) ul.append(el("li", { class: "add", text: `+ ${c.title}${c.plan ? ` · ${T.pmRoot}` : ""}` }));
    for (const u of change.updates) ul.append(el("li", { class: "edit", text: `~ ${u.title} (${u.fields.map((f) => T.pmFields[f] || f).join(", ")})` }));
    for (const d of change.deletes) ul.append(el("li", { class: "del", text: `− ${d.title}` }));
    box.append(ul);
  }
  for (const w of change.warnings || []) box.append(el("div", { class: "tb-hint err", text: planIssueText(w) }));
  return box;
}
function renderPlanMdPanel() {
  const pm = planMd;
  const panel = el("div", { class: "tb-detail", id: "tb-detail", "data-mode": "plan-md" });
  if (!WIDE.matches) panel.append(el("button", { class: "back", type: "button", text: S.back, onclick: closePlanMd }));
  const result = el("div", { id: "tb-plan-md-result" });
  const paintResult = () => {
    const f = pm.checked && pm.checked.text === pm.text && pm.checked.force === pm.force ? pm.checked : null;
    result.replaceChildren();
    if (f && f.issues) {
      const ul = el("ul");
      for (const i of f.issues) ul.append(el("li", { text: planIssueText(i) }));
      result.append(el("div", { class: "tb-plan-md-issues", role: "alert" }, el("p", null, el("strong", { text: T.pmRejected(f.issues.length) })), ul));
    } else if (f && f.change) result.append(renderPlanMdSummary(f.change));
    const ready = !!(f && f.change && (f.change.creates.length || f.change.updates.length || f.change.deletes.length));
    applyBtn.disabled = pm.busy || !ready || readOnly();
    checkBtn.disabled = pm.busy || !pm.text.trim() || readOnly();
  };
  const run = async (dryRun) => {
    if (pm.busy) return;
    pm.busy = true; paintResult();
    const text = pm.text, force = pm.force;
    try {
      const r = await api(bq("/tasks/plan-import"), { method: "POST", body: { markdown: text, force, dryRun } });
      if (r && r.ok && !dryRun && r.applied) {
        toast(r.change.createdPlan ? T.pmCreated(r.change.rootTitle) : T.pmUpdated(r.change.rootTitle));
        planMd = null;
        view.task = r.change.rootId;
        D.invalidateChars();
        await D.refreshTasksNow(allDone).catch(() => {});
        D.render();
        return;
      }
      pm.checked = r && r.ok ? { text, force, change: r.change } : { text, force, issues: (r && r.issues) || [] };
    } catch (e) { toast(e.message); }
    finally { pm.busy = false; }
    if (planMd === pm) paintResult();
  };
  const area = el("textarea", { class: "tb-plan-md-text", spellcheck: "false", placeholder: T.pmPlaceholder, "aria-label": pm.editing ? T.pmEditTitle : T.pmTitle });
  area.value = pm.text;
  area.addEventListener("input", () => { pm.text = area.value; paintResult(); });
  const force = el("input", { type: "checkbox" });
  force.checked = pm.force;
  force.addEventListener("change", () => { pm.force = force.checked; paintResult(); });
  const file = el("input", { type: "file", accept: ".md,.markdown,.txt,text/markdown,text/plain", style: "display:none" });
  file.addEventListener("change", async () => {
    const f = file.files && file.files[0];
    if (!f) return;
    pm.text = await f.text(); area.value = pm.text; file.value = ""; paintResult();
  });
  const checkBtn = el("button", { class: "b", type: "button", text: T.pmCheck, onclick: () => run(true) });
  const applyBtn = el("button", { class: "b primary", type: "button", text: T.pmApply, onclick: () => run(false) });
  const card = el("div", { class: "card" },
    el("div", { class: "tb-panel-head" },
      el("h2", { text: pm.editing ? T.pmEditTitle : T.pmTitle }),
      WIDE.matches && el("button", { class: "b", type: "button", text: "×", onclick: closePlanMd })),
    el("div", { class: "tb-hint", text: T.pmHint }),
    el("div", { class: "tb-actions" },
      el("button", { class: "b", type: "button", text: T.pmTemplate, onclick: async () => {
        try { const r = await api(`/tasks/plan-template?lang=${encodeURIComponent(navigator.language || L)}`); pm.text = r.text; area.value = pm.text; paintResult(); }
        catch (e) { toast(e.message); }
      } }),
      el("button", { class: "b", type: "button", text: T.pmOpenFile, onclick: () => file.click() }), file),
    area,
    el("label", { class: "tb-plan-md-force" }, force, " ", T.pmForce),
    result,
    el("div", { class: "tb-actions" },
      el("button", { class: "b", type: "button", text: T.pmClose, onclick: closePlanMd }),
      el("span", { style: "flex:1" }), checkBtn, applyBtn));
  panel.append(roLock(card));
  paintResult();
  return panel;
}

// ── 보드 고르기 · 묶기 · 읽기 전용 띠 (업무 탭 맨 위) ──
// 보드 고르기는 머신 연동 호스트일 때만(`🏠 호스트 | 💻 머신 A | …`, 끊긴 머신은 흐림). 묶기(`담당자별 | 저장소별`)는
// 캐릭터 목록의 `머신별 | 저장소별`과 같은 값이다. 다른 머신 보드가 끊겼으면 읽기 전용 띠, 옛 앱이면 업데이트 안내.
function renderBoardBar(picker) {
  const td = D.getTasks();
  const machines = D.getMachines() || [];
  const cur = boardId();
  const synced = td && td.board ? td.syncedAt : null;
  const box = el("div", { class: "tb-boards", id: "tb-boards" });
  box.dataset.key = JSON.stringify([picker, cur, machines.map((m) => [m.id, m.name, m.online]), D.groupBy(), td && td.board, td && td.error, readOnly(), newFlow(), synced && agoText(synced)]);
  const bar = el("div", { class: "tb-boardbar" });
  if (picker && machines.length) {
    const seg = (id, label, online) => el("button", { type: "button", "data-ro-ok": "", class: online ? null : "off", "aria-pressed": String(cur === id), onclick: () => switchBoard(id) },
      id && el("span", { class: "machine-dot" + (online ? " on" : "") }), label);
    bar.append(el("div", { class: "seg tb-board-seg", role: "group", title: T.boardPick, "aria-label": T.boardPick },
      seg("", D.hostLabel(D.hostName()), true), ...machines.map((m) => seg(m.id, D.clientLabel(m.name), m.online))));
  }
  // 담당자별 | 저장소별 토글은 옛 앱 보드(담당 칸)만. 새 흐름 보드는 저장소별 묶음만 쓴다.
  if (picker && remoteBoard() && !newFlow()) {
    const g = (k, label) => el("button", { type: "button", "data-ro-ok": "", "aria-pressed": String(D.groupBy() === k), onclick: () => D.setGroupBy(k) }, label);
    bar.append(el("span", { class: "tb-spacer" }),
      el("div", { class: "seg", role: "group", title: T.groupHint, "aria-label": T.groupHint }, g("machine", T.groupAssignee), g("repo", T.groupRepo)));
  }
  if (bar.childNodes.length) box.append(bar);
  if (td && td.board) {
    const name = (td.machine && td.machine.name) || "";
    if (td.error) {
      box.append(el("div", { class: "tb-band " + (td.error === "link-board-unsupported" ? "old" : "bad"), role: "status",
        text: td.error === "link-board-unsupported" ? T.oldApp(name) : T.boardFailed(name, errText(td.error)) }));
    } else if (td.readOnly) {
      box.append(el("div", { class: "tb-band ro", role: "status" },
        el("strong", { text: "💻 " + name + " · " + T.roBand(synced ? T.copyAgo(agoText(synced)) : T.noCopy) }), " ", el("span", { text: T.roHint })));
    }
  }
  return box;
}

function renderTasks(main) {
  const td = D.getTasks();
  const chars = D.getChars();
  if (!td || !chars) {
    main.replaceChildren(el("div", { class: "empty", text: "…" }));
    return;
  }
  lastBoardKey = boardKey();
  let selected = view.task ? itemById(view.task) : null;
  if (view.task && !selected && (D.boardFetchedAt(boardId()) || 0) < selectAt) {
    main.replaceChildren(el("div", { class: "empty", text: "…" }));
    return;
  }
  // 배지에서 연 업무가 이 보드에 없으면(다른 머신 캐릭터가 호스트에서 받은 업무) 다른 보드에서 찾는다.
  if (view.task && !selected && fallback && fallback.id === view.task && !td.error) {
    const next = fallback.board;
    fallback = null;
    D.setTaskBoard(next);
    main.replaceChildren(el("div", { class: "empty", text: "…" }));
    D.refreshNow();
    return;
  }
  if (view.task && !selected) view.task = null;
  if (selected) fallback = null;
  selectAt = 0;

  if (planMd && planMd.board !== boardId()) planMd = null;
  if (!WIDE.matches) {
    if (planMd) { main.replaceChildren(renderBoardBar(false), renderPlanMdPanel()); return; }
    if (creating) { main.replaceChildren(renderBoardBar(false), renderCreatePanel()); return; }
    if (selected) { main.replaceChildren(renderBoardBar(false), renderDetailPanel(selected)); return; }
    main.replaceChildren(renderBoardBar(true), renderBoardList());
    lastListKey = listFingerprint();
    return;
  }

  const list = renderBoardList();
  lastListKey = listFingerprint();
  const detail = planMd
    ? renderPlanMdPanel()
    : creating
    ? renderCreatePanel()
    : selected
      ? renderDetailPanel(selected)
      : el("div", { class: "tb-detail", id: "tb-detail", "data-mode": "empty" },
          el("div", { class: "card tb-empty-detail", text: T.pickHint }));
  main.replaceChildren(renderBoardBar(true), el("div", { class: "tb-layout" }, list, detail));
}
/** 보드·읽기 전용·묶기가 바뀌면 탭 전체를 다시 그린다(입력 칸·단추가 함께 잠기거나 풀린다). */
function boardKey() { const td = D.getTasks(); return JSON.stringify([boardId(), !!td, td && td.error, readOnly(), D.groupBy(), newFlow()]); }

function onTick(stateChanged, tasksChanged) {
  if (boardKey() !== lastBoardKey) { D.render(); return; }
  const bar = document.getElementById("tb-boards");
  if (bar) { const next = renderBoardBar(bar.dataset.key ? JSON.parse(bar.dataset.key)[0] : true); if (next.dataset.key !== bar.dataset.key) bar.replaceWith(next); }
  const listEl = document.getElementById("tb-list");
  const detailEl = document.getElementById("tb-detail");
  if (!listEl && !detailEl) { D.render(); return; }
  if (!stateChanged && !tasksChanged) return;

  // 좌측 목록: 내용이 바뀐 경우에만 갱신
  if (listEl) {
    const nextKey = listFingerprint();
    if (nextKey !== lastListKey) refreshListOnly();
  }

  // 우측(또는 모바일) 상세: 입력 폼은 건드리지 않고 동적 섹션만 data-key로 부분 갱신
  if (detailEl && detailEl.dataset.mode === "item") {
    const id = detailEl.dataset.id;
    const item = itemById(id);
    if (!item) {
      view.task = null;
      D.render();
      return;
    }
    const focusedInside = detailEl.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    const hasEdits = hasDraftChanges(item, edits.get(id));
    if (!hasEdits && !focusedInside && !(schedEditors.get(id) && schedEditors.get(id).open) && detailEl.dataset.rev !== String(item.updatedAt || 0)) {
      detailEl.replaceWith(renderDetailPanel(item));
      return;
    }
    const swap = (elId, make) => {
      const cur = document.getElementById(elId);
      if (!cur) return;
      const next = make();
      if (next.dataset.key !== cur.dataset.key) cur.replaceWith(next);
    };
    swap("tb-att", () => renderAttention(item));
    swap("tb-session", () => renderSessionCard(item));
    swap("tb-head-chips", () => renderDetailHeadChips(item));
    swap("tb-lasterr", () => el("div", { id: "tb-lasterr", "data-key": item.lastError || "" },
      item.lastError && el("div", { class: "warn", role: "alert", text: "⚠ " + errText(item.lastError) })));
    swap("tb-autorun", () => renderAutoRunSection(item));
    swap("tb-queue", () => renderQueueSection(item));
    if (!(schedEditors.get(id) && schedEditors.get(id).open)) {
      swap("tb-sched", () => renderScheduleSection(item));
    }
    swap("tb-sendact", () => renderSendActions(item));
    swap("tb-history", () => renderHistorySection(item));
  }
}

D.tasks = {
  get allDone() { return allDone; },
  /** 펼친 진행 대화 로그의 수집기 이름(고른 업무일 때만). 폴링이 이 로그도 받아 `onHistory`로 넘긴다. */
  historyKey() { return historyOpen && historyOpen === view.task && localBoard() ? historyKey(historyOpen) : null; },
  onHistory,
  onSelect(id, fallbackBoard) { if (id !== view.task) editing.clear(); creating = false; planMd = null; view.task = id; selectAt = id ? Date.now() : 0; fallback = id && fallbackBoard != null ? { id, board: fallbackBoard } : null; },


  /** 저장소 탭 등에서: 이 머신 보드로 가서 그 저장소(등록부 key, 없으면 저장소 없음)를 고른 새 업무를 연다. */
  newInRepo(key) { D.openTask(null, ""); startCreateInRepo(key || HOME_KEY); },
  render: renderTasks,
  onTick,
};
})();
