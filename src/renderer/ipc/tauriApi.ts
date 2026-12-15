// src/renderer/ipc/tauriApi.ts
//
// `AgentOfficeApi` (frozen contract, see src/shared/types.ts) implemented
// thinly over `@tauri-apps/api`. Adapter only — no UI/store logic here
// (that belongs to Phase 4).
//
// One `Channel<OutputChunk>` per agentId, fanned out to a JS-side callback
// Set for `onData` (the frozen API allows multiple `onData` subscribers per
// agent); `wrapListen` wraps `listen()`'s async `UnlistenFn` to match
// `onData`'s synchronous unsubscribe contract. Test coverage (vitest) mocks
// invoke/Channel to exercise onData fanout/unsubscribe refcounting and
// wrapListen's pre-resolution unsubscribe path. Deviations from the
// original reference implementation:
// - Command/event names come from `@shared/ipc`'s `Commands`/`Events`
//   constants rather than being re-typed as literals (keeps this file and
//   the Rust backend from silently drifting on a typo).
// - `onData` fanout and `wrapListen` both guard against a throwing
//   subscriber: one bad callback must not stop delivery to the others, or
//   kill the channel/listener for future events.
// - `wrapListen`'s returned unsubscribe is idempotent (safe to call more
//   than once) to match `onData`'s unsubscribe contract.

import { invoke, Channel } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { Commands, Events } from "@shared/ipc";
import type {
  FileTransfer,
  LinkDiscussionSessionEvent,
  LinkTaskEvent,
  ActivityEvent,
  AgentOfficeApi,
  AppSettings,
  AwardRecord,
  AwardSpeech,
  DiaryEntry,
  NotificationClearedEvent,
  NotificationEvent,
  OutputChunk,
  PersistedState,
  SessionEventKind,
  SessionStateEvent,
  AgentCliEvent,
  SessionTurnRecord,
  TurnUsageEvent,
  WorkLogItem,
  RunRecipeUserInput,
  RunRecipeStartInput,
  UpdateDownloadProgress,
} from "@shared/types";

/** One Channel per agentId, fanned out to however many onData callbacks are registered. */
interface OutputSub {
  channel: Channel<OutputChunk>;
  cbs: Set<(data: string, bytes: number) => void>;
}
const outputSubs = new Map<string, OutputSub>();

/** Invokes a subscriber and swallows/logs exceptions so one bad callback can't break the rest. */
function safeInvoke<T>(cb: (payload: T) => void, payload: T): void {
  try {
    cb(payload);
  } catch (err) {
    console.error("tauriApi: subscriber callback threw", err);
  }
}

export const tauriApi: AgentOfficeApi = {
  async inspectWorkSendTarget(agentId, cwd) { return await invoke(Commands.inspectWorkSendTarget, { agentId, cwd: cwd ?? null }); },
  async sendWorkItem(request) { return await invoke(Commands.sendWorkItem, { request }); },
  async sendWorkFollowUp(request) { return await invoke(Commands.sendWorkFollowUp, { request }); },
  async deliverQueueReport(agentId, text) { return await invoke(Commands.deliverQueueReport, { agentId, text }); },
  async openTaskChat(request) { return await invoke(Commands.openTaskChat, { request }); },
  async openOfficeAgent(request, restart) { return await invoke(Commands.openOfficeAgent, { request, restart: restart ?? false }); },
  async openDiscussionSession(request) { return await invoke(Commands.openDiscussionSession, { request }); },
  async sendDiscussionTurn(request) { return await invoke(Commands.sendDiscussionTurn, { request }); },
  async collectDiscussionUtterance(request) { return await invoke(Commands.collectDiscussionUtterance, { request }); },
  async workLastReply(agentId, cli, cwd) { return await invoke(Commands.workLastReply, { agentId, cli, cwd }); },
  async autoRunReport(taskId, since) { return await invoke(Commands.autoRunReport, { taskId, since }); },
  async autoRunControlReply(requestId, error) { return await invoke(Commands.autoRunControlReply, { requestId, error: error ?? null }); },
  async discussionControlReply(requestId, error) { return await invoke(Commands.discussionControlReply, { requestId, error: error ?? null }); },
  async scanDiscussionInbox() { return await invoke(Commands.scanDiscussionInbox); },
  async autoRunJudge(request) { return await invoke(Commands.autoRunJudge, { request }); },
  async scanWorkInbox() { return await invoke(Commands.scanWorkInbox); },
  async ackWorkInbox(fileNames) { await invoke(Commands.ackWorkInbox, { fileNames }); },
  async rejectWorkInbox(rejections) { await invoke(Commands.rejectWorkInbox, { rejections }); },
  async warnWorkInbox(warnings) { await invoke(Commands.warnWorkInbox, { warnings }); },
  async loadRoles() { return await invoke(Commands.loadRoles); },
  async saveRoles(file) { await invoke(Commands.saveRoles, { file }); },
  async scanRoleInbox() { return await invoke(Commands.scanRoleInbox); },
  async loadDiscussions() { return await invoke(Commands.loadDiscussions); },
  async saveDiscussion(discussion) { await invoke(Commands.saveDiscussion, { discussion }); },
  async deleteDiscussion(id) { await invoke(Commands.deleteDiscussion, { id }); },
  async saveDiscussionMemo(id, markdown) { return await invoke(Commands.saveDiscussionMemo, { id, markdown }); },
  async loadDiscussionMemo(id) { return await invoke(Commands.loadDiscussionMemo, { id }); },
  async openDiscussionMemo(id) { await invoke(Commands.openDiscussionMemo, { id }); },
  async openDiscussionTranscript(id, markdown) { await invoke(Commands.openDiscussionTranscript, { id, markdown }); },
  async discussionImages(id) { return await invoke(Commands.discussionImages, { id }); },
  async discussionImage(id, index, n) { return await invoke(Commands.discussionImage, { id, index, n }); },
  async loadWorkItems() { return await invoke(Commands.loadWorkItems); },
  async saveWorkItems(items, expectedItems) { await invoke(Commands.saveWorkItems, { items, expectedItems }); },
  async loadSessionSummaries() { return await invoke(Commands.loadSessionSummaries); },
  async appendSessionSummaries(items) { await invoke(Commands.appendSessionSummaries, { items }); },
  async repositoryAuditList() {
    return await invoke(Commands.repositoryAuditList);
  },
  async repositoryAuditPush(path) {
    return await invoke(Commands.repositoryAuditPush, { path });
  },
  async createSession(agentId, opts) {
    // `autostartClaude` is a frozen backward-compat wire field, not part of
    // these frozen renderer options; omission defaults to false, and the
    // profile's startupCommand decides which CLI (if any) auto-launches.
    // Observation-enabled new terminals define both direct `claude`/`codex`
    // wrappers via Windows PowerShell/pwsh functions, a Git Bash rcfile, or the
    // supported zsh ZDOTDIR shim. WSL observer wrapping remains unsupported.
    return await invoke(Commands.createSession, { agentId, opts: opts ?? null });
  },

  async disposeSession(agentId, expected) {
    await invoke(Commands.disposeSession, { agentId, ...(expected ? { expectedSessionId: expected.sessionId, expectedHumanInputRevision: expected.humanInputRevision } : {}) });
  },

  writeInput(agentId, data, source = "human") {
    void invoke(Commands.writeInput, { agentId, data, source }); // fire-and-forget
  },

  resize(agentId, cols, rows) {
    void invoke(Commands.resize, { agentId, cols, rows });
  },

  clearNotifications(agentId, ids) {
    void invoke(Commands.clearNotifications, { agentId, ids: ids ?? null });
  },

  async listNotifications(agentId) {
    return await invoke(Commands.listNotifications, { agentId });
  },

  async loadState() {
    return await invoke(Commands.loadState);
  },

  async saveState(state: PersistedState) {
    await invoke(Commands.saveState, { state });
  },

  setBadgeCount(n) {
    void invoke(Commands.setBadgeCount, { count: n });
  },

  async savePortrait(agentId, pngBase64) {
    await invoke(Commands.savePortrait, { agentId, pngBase64 });
  },

  async loadPortrait(agentId) {
    return await invoke(Commands.loadPortrait, { agentId });
  },

  async deletePortrait(agentId) {
    await invoke(Commands.deletePortrait, { agentId });
  },

  async saveSprite(agentId, pngBase64) {
    await invoke(Commands.saveSprite, { agentId, pngBase64 });
  },

  async loadSprite(agentId) {
    return await invoke(Commands.loadSprite, { agentId });
  },

  async deleteSprite(agentId) {
    await invoke(Commands.deleteSprite, { agentId });
  },

  async saveMinimi(agentId, pngBase64) {
    await invoke(Commands.saveMinimi, { agentId, pngBase64 });
  },

  async loadMinimi(agentId) {
    return await invoke(Commands.loadMinimi, { agentId });
  },

  async deleteMinimi(agentId) {
    await invoke(Commands.deleteMinimi, { agentId });
  },

  async summarizeText(provider, instruction, text, purpose) {
    return await invoke(Commands.summarizeText, { provider, instruction, text, purpose });
  },

  async listProviderModels(provider) {
    return await invoke(Commands.listProviderModels, { provider });
  },

  async workAgentModels(cli: string) {
    return await invoke(Commands.workAgentModels, { cli });
  },

  async codexImageStatus() {
    return await invoke(Commands.codexImageStatus);
  },

  async generateCodexImage(prompt) {
    return await invoke(Commands.generateCodexImage, { prompt });
  },

  async checkAppUpdate() {
    return await invoke(Commands.checkAppUpdate);
  },

  async downloadAppUpdate(onProgress) {
    const channel = new Channel<UpdateDownloadProgress>();
    channel.onmessage = onProgress;
    return await invoke(Commands.downloadAppUpdate, { channel });
  },

  async getAppSettings() {
    return await invoke(Commands.getAppSettings);
  },

  async setAppSettings(patch: Partial<AppSettings>) {
    await invoke(Commands.setAppSettings, { patch });
  },

  async runRecipesRead(root) {
    return await invoke(Commands.runRecipesRead, { root });
  },

  async runRecipesUserSave(root, recipes: RunRecipeUserInput[]) {
    await invoke(Commands.runRecipesUserSave, { root, recipes });
  },

  async runRecipesAgentClear(root) {
    await invoke(Commands.runRecipesAgentClear, { root });
  },

  async runRecipesProbeTarget(root) {
    return await invoke(Commands.runRecipesProbeTarget, { root });
  },

  async runRecipeStart(input: RunRecipeStartInput) {
    return await invoke(Commands.runRecipeStart, { input });
  },

  async runRecipeStatus(agentId) {
    return await invoke(Commands.runRecipeStatus, { agentId });
  },

  async runRecipeStop(agentId) {
    await invoke(Commands.runRecipeStop, { agentId });
  },

  async setKeepAwake(active: boolean) {
    await invoke(Commands.setKeepAwake, { active });
  },

  async setMascotVisible(visible: boolean) {
    await invoke(Commands.setMascotVisible, { visible });
  },

  async mascotActivate(agentId: string) {
    await invoke(Commands.mascotActivate, { agentId });
  },

  async setMascotLayout(width: number, height: number, x: number, y: number) {
    await invoke(Commands.setMascotLayout, { width, height, x, y });
  },

  async apiKeyStatus() {
    return await invoke(Commands.apiKeyStatus);
  },

  async setApiKeys(anthropic?: string, openrouter?: string, opencode?: string) {
    return await invoke(Commands.setApiKeys, {
      // Rust는 Option<String> — 미전달(undefined)은 "기존 값 유지"다.
      anthropic: anthropic ?? null,
      openrouter: openrouter ?? null,
      opencode: opencode ?? null,
    });
  },

  async controlStatus() {
    return await invoke(Commands.controlStatus);
  },

  async controlApprove() {
    await invoke(Commands.controlApprove);
  },

  async controlRevoke() {
    await invoke(Commands.controlRevoke);
  },

  async chatViewTerminalScreen(agentId) { return await invoke(Commands.chatViewTerminalScreen, { agentId }); },
  async chatViewLog(agentId, after, epoch) { return await invoke(Commands.chatViewLog, { agentId, after: after ?? null, epoch: epoch ?? null }); },
  async chatViewImage(agentId, imageId) { return await invoke(Commands.chatViewImage, { agentId, imageId }); },
  async chatViewDownload(agentId, source) { return await invoke(Commands.chatViewDownload, { agentId, source }); },
  async chatViewAsks(agentId) { return await invoke(Commands.chatViewAsks, { agentId }); },
  async chatViewAnswer(askId, action, answers, message, agentId) { await invoke(Commands.chatViewAnswer, { askId, action, answers: answers ?? null, message: message ?? null, agentId: agentId ?? null }); },
  async chatViewSend(agentId, text, now) { return await invoke(Commands.chatViewSend, { agentId, text, now: now ?? false }); },
  async chatViewStatus(agentId) { return await invoke(Commands.chatViewStatus, { agentId }); },
  async chatViewCancelQueued(agentId, id) { await invoke(Commands.chatViewCancelQueued, { agentId, id }); },
  async chatViewRemoteOp(agentId, op) { await invoke(Commands.chatViewRemoteOp, { agentId, op }); },
  async webDashStatus() { return await invoke(Commands.webDashStatus); },
  async webDashConfigure(config) { return await invoke(Commands.webDashConfigure, { config }); },
  async webDashRotateToken() { return await invoke(Commands.webDashRotateToken); },
  async webDashPairApprove(requestId, level) { return await invoke(Commands.webDashPairApprove, { requestId, level }); },
  async webDashPairDeny(requestId) { return await invoke(Commands.webDashPairDeny, { requestId }); },
  async webDashDeviceLevel(deviceId, level) { return await invoke(Commands.webDashDeviceLevel, { deviceId, level }); },
  async webDashDeviceRename(deviceId, name) { return await invoke(Commands.webDashDeviceRename, { deviceId, name }); },
  async webDashDeviceRevoke(deviceId) { return await invoke(Commands.webDashDeviceRevoke, { deviceId }); },
  async webDashDeviceRevokeAll() { return await invoke(Commands.webDashDeviceRevokeAll); },
  async webDashAudit(limit) { return await invoke(Commands.webDashAudit, { limit: limit ?? null }); },
  async webDashPublishLabels(labels) { await invoke(Commands.webDashPublishLabels, { labels }); },
  async officeScenePublish(scene) { await invoke(Commands.officeScenePublish, { scene }); },
  async webDashControlReply(requestId, error, data) { return await invoke(Commands.webDashControlReply, { requestId, error: error ?? null, data: data ?? null }); },
  async linkStatus() { return await invoke(Commands.linkStatus); },
  async linkConfigure(config) { return await invoke(Commands.linkConfigure, { config }); },
  async linkStartPairing() { return await invoke(Commands.linkStartPairing); },
  async linkCancelPairing() { return await invoke(Commands.linkCancelPairing); },
  async linkRevokeDevice(deviceId) { return await invoke(Commands.linkRevokeDevice, { deviceId }); },
  async linkPair(address, code) { return await invoke(Commands.linkPair, { address, code }); },
  async linkForgetHost() { return await invoke(Commands.linkForgetHost); },
  async linkRemote() { return await invoke(Commands.linkRemote); },
  async linkWork(agentId, kind, data) { return await invoke(Commands.linkWork, { agentId, kind, data }); },
  async filesStatus() { return await invoke(Commands.filesStatus); },
  async filesConfigure(config) { return await invoke(Commands.filesConfigure, { config }); },
  async peerConfig() { return await invoke(Commands.peerConfig); },
  async peerConfigure(config) { return await invoke(Commands.peerConfigure, { config }); },
  async filesTargets() { return await invoke(Commands.filesTargets); },
  async filesList() { return await invoke(Commands.filesList); },
  async filesSend(request) { return await invoke(Commands.filesSend, { request }); },
  async filesCancel(id) { await invoke(Commands.filesCancel, { id }); },
  async filesResume(id) { await invoke(Commands.filesResume, { id }); },
  async filesForget(id) { await invoke(Commands.filesForget, { id }); },
  async filesPick(folders) { return await invoke(Commands.filesPick, { folders }); },
  async filesReveal(path) { await invoke(Commands.filesReveal, { path: path ?? null }); },
  async repoMemoOverview() { return await invoke(Commands.repoMemoOverview); },
  async repoMemoRepoOf(dir) { return await invoke(Commands.repoMemoRepoOf, { dir }); },
  async repoMemoRead(repo) { return await invoke(Commands.repoMemoRead, { repo }); },
  async repoMemoWrite(request) { return await invoke(Commands.repoMemoWrite, { request }); },
  async repoList() { return await invoke(Commands.repoList); },
  async repoAdd(path) { return await invoke(Commands.repoAdd, { path }); },
  async repoRename(id, name) { return await invoke(Commands.repoRename, { id, name }); },
  async repoSetWorktree(id, worktree) { return await invoke(Commands.repoSetWorktree, { id, worktree }); },
  async repoSetNote(id, note) { return await invoke(Commands.repoSetNote, { id, note }); },
  async repoSetDefaultCheckout(id) { return await invoke(Commands.repoSetDefaultCheckout, { id }); },
  async repoRemove(id) { return await invoke(Commands.repoRemove, { id }); },
  async repoReorder(ids) { return await invoke(Commands.repoReorder, { ids }); },
  async repoMigrationNotice() { return await invoke(Commands.repoMigrationNotice); },
  async repoPrepareWork(taskId, repo, label) { return await invoke(Commands.repoPrepareWork, { taskId, repo, label: label ?? null }); },
  async repoDetailExtra(id) { return await invoke(Commands.repoDetailExtra, { id }); },
  async repoWorktrees(id) { return await invoke(Commands.repoWorktrees, { id }); },
  async worktreeLeavingWork(paths, target) { return await invoke(Commands.worktreeLeavingWork, { paths, target: target ?? null }); },
  async repoWorktreesClean(id, options) { return await invoke(Commands.repoWorktreesClean, { id, only: options?.only ?? null, ids: options?.ids ?? null, byHand: options?.byHand ?? null }); },
  async repoScriptsForAgent(agentId) { return await invoke(Commands.repoScriptsForAgent, { agentId }); },
  async repoScriptsAdd(agentId, label, script, note, timeoutMin) { return await invoke(Commands.repoScriptsAdd, { agentId, label, script, note, timeoutMin: timeoutMin ?? null }); },
  async repoScriptsEdit(key, id, change) { return await invoke(Commands.repoScriptsEdit, { key, id, change }); },
  async repoScriptsDelete(key, id) { await invoke(Commands.repoScriptsDelete, { key, id }); },
  async repoScriptsReorder(key, ids) { await invoke(Commands.repoScriptsReorder, { key, ids }); },
  async repoScriptsSetEnabled(key, id, enabled) { await invoke(Commands.repoScriptsSetEnabled, { key, id, enabled }); },
  async repoScriptsRun(agentId, scriptId, force) { return await invoke(Commands.repoScriptsRun, { agentId, scriptId, force }); },
  async queueTriggersList() { return await invoke(Commands.queueTriggersList); },
  async queueTriggerSet(rootId, change) { return await invoke(Commands.queueTriggerSet, { rootId, change }); },
  async queueTriggerDelete(rootId) { await invoke(Commands.queueTriggerDelete, { rootId }); },
  async queueTriggerSetEnabled(rootId, enabled) { return await invoke(Commands.queueTriggerSetEnabled, { rootId, enabled }); },
  async queueTriggerTest(rootId) { return await invoke(Commands.queueTriggerTest, { rootId }); },
  async queueTriggerRunNow(rootId) { return await invoke(Commands.queueTriggerRunNow, { rootId }); },
  async queueTriggerStop(rootId) { await invoke(Commands.queueTriggerStop, { rootId }); },
  async queueTriggerResetSeen(rootId) { return await invoke(Commands.queueTriggerResetSeen, { rootId }); },
  async queueTriggerRuns(rootId) { return await invoke(Commands.queueTriggerRuns, { rootId }); },
  async repoScriptsStop(agentId, runId) { await invoke(Commands.repoScriptsStop, { agentId, runId }); },
  async repoScriptsExplain(agentId, runId, provider) { return await invoke(Commands.repoScriptsExplain, { agentId, runId, provider: provider || null }); },
  async repoScriptsHandoff(agentId, runId) { return await invoke(Commands.repoScriptsHandoff, { agentId, runId }); },
  async linkTaskReport(report) { await invoke(Commands.linkTaskReport, { report }); },
  async linkTaskStates() { return await invoke(Commands.linkTaskStates); },
  async linkBoardList(deviceId, allDone) { return await invoke(Commands.linkBoardList, { deviceId, allDone: allDone ?? null }); },
  async linkBoardOp(deviceId, op) { return await invoke(Commands.linkBoardOp, { deviceId, op }); },
  async shellAssistGetConfig() { return await invoke(Commands.shellAssistGetConfig); },
  async shellAssistSetConfig(config) { return await invoke(Commands.shellAssistSetConfig, { config }); },
  async shellAssistListModels(endpoint) { return await invoke(Commands.shellAssistListModels, { endpoint }); },
  async shellAssistSuggest(text) { return await invoke(Commands.shellAssistSuggest, { text }); },

  async listAvailableShells() {
    return await invoke(Commands.listAvailableShells);
  },

  async openInVscode(path) {
    await invoke(Commands.openInVscode, { path });
  },

  async openFolderInEditor(path, editor) {
    await invoke(Commands.openFolderInEditor, { path, editor });
  },

  async openInTerminal(path) {
    await invoke(Commands.openInTerminal, { path });
  },

  async openInFileManager(path) {
    await invoke(Commands.openInFileManager, { path });
  },

  async exportTerminalOutput(agentName, content) {
    return await invoke(Commands.exportTerminalOutput, { agentName, content });
  },

  async pickDirectory(initialDir) {
    return await invoke(Commands.pickDirectory, { initialDir: initialDir ?? null });
  },

  async exportCharacterFile(defaultName, content) {
    return await invoke(Commands.exportCharacterFile, { defaultName, content });
  },

  async importCharacterFile() {
    return await invoke(Commands.importCharacterFile);
  },

  async exportCharactersZip(defaultName, filterName, entries) {
    return await invoke(Commands.exportCharactersZip, { defaultName, filterName, entries });
  },

  async importCharactersZip(filterName) {
    return await invoke(Commands.importCharactersZip, { filterName });
  },

  async exportDiaryFile(defaultName, markdown, json) {
    return await invoke(Commands.exportDiaryFile, { defaultName, markdown, json });
  },

  async exportWorkItemsFile(defaultName, filterName, content) {
    return await invoke(Commands.exportWorkItemsFile, { defaultName, filterName, content });
  },

  async planMdResolve(request) { return await invoke(Commands.planMdResolve, { request }); },
  async planMdExport(rootId, items, repos) { return await invoke(Commands.planMdExport, { rootId, items, repos }); },
  async planMdTemplate(lang) { return await invoke(Commands.planMdTemplate, { lang }); },
  async savePlanMdFile(defaultName, filterName, content) { return await invoke(Commands.savePlanMdFile, { defaultName, filterName, content }); },
  async openPlanMdFile(filterName) { return await invoke(Commands.openPlanMdFile, { filterName }); },
  async importWorkItemsFile(filterName) {
    return await invoke(Commands.importWorkItemsFile, { filterName });
  },

  appendSessionTurn(record: SessionTurnRecord) {
    void invoke(Commands.appendSessionTurn, { record }); // fire-and-forget
  },

  async loadSessionTurns() {
    return await invoke(Commands.loadSessionTurns);
  },

  async appendDiaryEntry(agentId: string, entry: DiaryEntry) {
    await invoke(Commands.appendDiaryEntry, { agentId, entry });
  },

  async loadDiary(agentId: string) {
    return await invoke(Commands.loadDiary, { agentId });
  },

  async saveWorkLog(agentId: string, items: WorkLogItem[]) {
    await invoke(Commands.saveWorkLog, { agentId, items });
  },

  async loadWorkLogs() {
    return await invoke(Commands.loadWorkLogs);
  },

  async loadAwards() {
    return await invoke(Commands.loadAwards);
  },

  async finalizeAward(record: AwardRecord, portraitAgentId?: string) {
    return await invoke(Commands.finalizeAward, {
      record,
      portraitAgentId: portraitAgentId ?? null,
    });
  },

  async appendAwardSpeech(month: string, speech: AwardSpeech) {
    return await invoke(Commands.appendAwardSpeech, { month, speech });
  },

  async loadAwardPortrait(month: string) {
    return await invoke(Commands.loadAwardPortrait, { month });
  },

  async loadMemo(agentId: string) {
    return await invoke(Commands.loadMemo, { agentId });
  },

  async saveMemo(agentId: string, sheetId: string, content: string) {
    await invoke(Commands.saveMemo, { agentId, sheetId, content });
  },

  async archiveMemoSheet(agentId: string) {
    return await invoke(Commands.archiveMemoSheet, { agentId });
  },

  async listMemoArchive(agentId: string) {
    return await invoke(Commands.listMemoArchive, { agentId });
  },

  async readMemoSheet(agentId: string, sheetId: string) {
    return await invoke(Commands.readMemoSheet, { agentId, sheetId });
  },

  async deleteMemos(agentId: string) {
    await invoke(Commands.deleteMemos, { agentId });
  },

  async loadSessionEvents(fromAt: number, toAt: number, kinds?: SessionEventKind[]) {
    // Rust는 Option<Vec<SessionEventKind>> — 미전달(undefined)은 필터 없음(전체).
    return await invoke(Commands.loadSessionEvents, { fromAt, toAt, kinds: kinds ?? null });
  },

  async listSessionLogs(agentId: string, offset: number, limit: number) {
    return await invoke(Commands.listSessionLogs, { agentId, offset, limit });
  },

  async openSessionLog(path: string) {
    return await invoke(Commands.openSessionLog, { path });
  },

  async generateStudyMaterial(agentId: string, path: string) {
    return await invoke(Commands.generateStudyMaterial, { agentId, path });
  },

  async handoffSupported() {
    return await invoke(Commands.handoffSupported);
  },

  async handoffSessions(snapshots: Record<string, string>) {
    return await invoke(Commands.handoffSessions, { snapshots });
  },

  async adoptDetachedSessions() {
    return await invoke(Commands.adoptDetachedSessions);
  },

  async listClaudeResumeSessions() {
    return await invoke(Commands.listClaudeResumeSessions);
  },

  async loadUsageSnapshot(opts) {
    return await invoke(Commands.loadUsageSnapshot, {
      forceApiKeys: opts?.forceApiKeys ?? false,
    });
  },

  async markdownListFiles(root) {
    return await invoke(Commands.markdownListFiles, { root });
  },

  async markdownReadFile(root, relPath) {
    return await invoke(Commands.markdownReadFile, { root, relPath });
  },

  async markdownWriteFile(root, relPath, content, expectedVersion) {
    return await invoke(Commands.markdownWriteFile, { root, relPath, content, expectedVersion });
  },

  async markdownOpenLocalLink(root, relPath) {
    await invoke(Commands.markdownOpenLocalLink, { root, relPath });
  },

  async docViewOpen(root, relPath) {
    await invoke(Commands.docViewOpen, { root, relPath });
  },

  async workdirListFiles(root, includeIgnored) {
    return await invoke(Commands.workdirListFiles, { root, includeIgnored: !!includeIgnored });
  },

  async workdirSearchFiles(root, query, includeIgnored) {
    return await invoke(Commands.workdirSearchFiles, {
      root,
      query,
      includeIgnored: !!includeIgnored,
    });
  },

  async workdirGitStatus(root, opId) {
    return await invoke(Commands.workdirGitStatus, { root, opId });
  },

  async workdirGitBranch(root, withUpstream, withBase) {
    return await invoke(Commands.workdirGitBranch, { root, withUpstream: withUpstream ?? false, withBase: withBase ?? false });
  },

  async workdirDiffFile(root, relPath, mode, opId) {
    return await invoke(Commands.workdirDiffFile, { root, relPath, mode, opId });
  },

  async workdirFileHistory(root, relPath, limit, skip, opId) {
    return await invoke(Commands.workdirFileHistory, { root, relPath, limit, skip, opId });
  },

  async workdirDiffCommit(root, commit, relPath, opId) {
    return await invoke(Commands.workdirDiffCommit, { root, commit, relPath, opId });
  },

  async workdirCommitFiles(root, commit, limit, skip, opId) {
    return await invoke(Commands.workdirCommitFiles, { root, commit, limit, skip, opId });
  },

  async workdirRepoLog(root, limit, skip, allBranches, query, opId) {
    return await invoke(Commands.workdirRepoLog, { root, limit, skip, allBranches, query, opId });
  },

  async workdirGitCancel(opId) {
    return await invoke(Commands.workdirGitCancel, { opId });
  },

  async workdirDifftool(root, relPath, mode, commit) {
    return await invoke(Commands.workdirDifftool, { root, relPath, mode, commit });
  },

  onData(agentId, cb) {
    let sub = outputSubs.get(agentId);
    if (!sub) {
      const channel = new Channel<OutputChunk>();
      const created: OutputSub = { channel, cbs: new Set() };
      channel.onmessage = (chunk) => {
        // #49: pass the raw stream byte count alongside the text so the
        // renderer can accumulate it on write to derive snapshot offsets.
        for (const f of created.cbs) {
          try {
            f(chunk.data, chunk.bytes);
          } catch (err) {
            console.error("tauriApi: subscriber callback threw", err);
          }
        }
      };
      outputSubs.set(agentId, created);
      // Subscribe before/alongside createSession settling — any output that
      // arrives early is buffered by the backend's backlog.
      void invoke(Commands.subscribeOutput, { agentId, channel });
      sub = created;
    }
    sub.cbs.add(cb);

    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      const s = outputSubs.get(agentId);
      if (!s) return;
      s.cbs.delete(cb);
      if (s.cbs.size === 0) {
        outputSubs.delete(agentId);
        void invoke(Commands.unsubscribeOutput, { agentId });
      }
    };
  },

  onSessionState(cb) {
    return wrapListen<SessionStateEvent>(Events.sessionState, cb);
  },

  onAgentCli(cb) {
    return wrapListen<AgentCliEvent>(Events.agentCli, cb);
  },

  getAgentClis() {
    return invoke<AgentCliEvent[]>(Commands.getAgentClis);
  },

  onNotification(cb) {
    return wrapListen<NotificationEvent>(Events.notificationNew, cb);
  },

  onNotificationCleared(cb) {
    return wrapListen<NotificationClearedEvent>(Events.notificationCleared, cb);
  },

  onActivity(cb) {
    return wrapListen<ActivityEvent>(Events.activityEvent, cb);
  },

  onTurnUsage(cb) {
    return wrapListen<TurnUsageEvent>(Events.turnUsage, cb);
  },

  onLinkTask(cb) {
    return wrapListen<LinkTaskEvent>(Events.linkTask, cb);
  },

  onLinkDiscussionSession(cb) {
    return wrapListen<LinkDiscussionSessionEvent>(Events.linkDiscussionSession, cb);
  },

  onFileTransfers(cb) {
    return wrapListen<FileTransfer[]>(Events.fileTransfers, cb);
  },

  onFileReceived(cb) {
    return wrapListen<FileTransfer>(Events.fileReceived, cb);
  },

  onAppSettingsChanged(cb) {
    return wrapListen<AppSettings>(Events.appSettingsChanged, cb);
  },

  async characterProposalsList() {
    return await invoke(Commands.characterProposalsList);
  },

  async characterProposalImage(proposalId, kind) {
    return await invoke(Commands.characterProposalImage, { proposalId, kind });
  },

  async characterProposalResolve(id, status, fieldResults, createdAgentId) {
    return await invoke(Commands.characterProposalResolve, {
      id,
      status,
      fieldResults,
      createdAgentId: createdAgentId ?? null,
    });
  },

};


// `listen()` resolves asynchronously with an `UnlistenFn`, but the frozen API
// contract wants a synchronous unsubscribe. If the caller unsubscribes before
// the promise settles, tear the listener down as soon as it does (no leak).
function wrapListen<T>(event: string, cb: (payload: T) => void): () => void {
  let un: UnlistenFn | null = null;
  let disposed = false;
  listen<T>(event, (e) => safeInvoke(cb, e.payload)).then((f) => {
    if (disposed) f();
    else un = f;
  });
  return () => {
    if (disposed) return;
    disposed = true;
    if (un) {
      un();
      un = null;
    }
  };
}
