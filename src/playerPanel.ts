import { randomBytes, randomUUID } from "node:crypto";
import * as vscode from "vscode";
import {
  EMPTY_MIXER_SNAPSHOT,
  EMPTY_PLAYBACK_STATE,
  type ApplyDecisionMessage,
  type DecisionEnvelope,
  type ExtensionToPlayerMessage,
  type MixerSnapshot,
  type MusicCatalog,
  type PlaybackState,
  type PlayerStatusMessage,
  type PlayerToExtensionMessage,
  type SoundtrackDecision,
  type SoundtrackSuggestion,
  type TrackResource
} from "./domain";
import { SceneScoreError } from "./errors";
import { createPlaybackPlan } from "./playbackPlan";
import {
  applyMixerLocks,
  isSuggestionApplicable,
  playbackStateFromSnapshot
} from "./playbackSession";
import { createSuggestionOptions } from "./suggestion";
import { resolveAudioUri } from "./workspaceConfig";

interface PendingSuggestion {
  readonly root: vscode.WorkspaceFolder;
  readonly suggestion: SoundtrackSuggestion;
  readonly catalog: MusicCatalog;
}

interface PendingPlayback {
  readonly playbackRequestId: string;
  readonly suggestionId: string;
  readonly decision: SoundtrackDecision;
}

export class SceneScorePlayerPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private panelWorkspaceUri: string | undefined;
  private playbackState: PlaybackState = clonePlaybackState(EMPTY_PLAYBACK_STATE);
  private mixerSnapshot: MixerSnapshot = cloneMixerSnapshot(EMPTY_MIXER_SNAPSHOT);
  private pendingSuggestion: PendingSuggestion | undefined;
  private pendingPlayback: PendingPlayback | undefined;
  private readonly extensionUri: vscode.Uri;
  private readonly output: vscode.LogOutputChannel;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(extensionUri: vscode.Uri, output: vscode.LogOutputChannel) {
    this.extensionUri = extensionUri;
    this.output = output;
  }

  getPlaybackState(): PlaybackState {
    return clonePlaybackState(this.playbackState);
  }

  async reveal(root: vscode.WorkspaceFolder): Promise<void> {
    const panel = this.ensurePanel(root);
    panel.reveal(vscode.ViewColumn.Beside, true);
  }

  async setStatus(
    root: vscode.WorkspaceFolder,
    status: PlayerStatusMessage["status"],
    text: string
  ): Promise<void> {
    const panel = this.ensurePanel(root);
    await this.postMessage(panel, { type: "set_status", status, text });
  }

  async presentSuggestion(
    root: vscode.WorkspaceFolder,
    analysisRequestId: string,
    envelope: DecisionEnvelope,
    catalog: MusicCatalog,
    profile: Parameters<typeof createSuggestionOptions>[2]
  ): Promise<void> {
    const panel = this.ensurePanel(root);
    const options = createSuggestionOptions(
      envelope.decision,
      catalog,
      profile,
      this.playbackState
    ).map((decision) => ({ ...envelope, decision }));
    const suggestion: SoundtrackSuggestion = {
      analysisRequestId,
      suggestionId: randomUUID(),
      baseRevision: this.mixerSnapshot.revision,
      options
    };
    this.pendingSuggestion = { root, suggestion, catalog };
    await this.postMessage(panel, {
      type: "present_suggestion",
      suggestion,
      resources: createTrackResources(panel.webview, root, catalog)
    });
  }

  async stopAll(root: vscode.WorkspaceFolder): Promise<void> {
    const panel = this.ensurePanel(root);
    this.pendingSuggestion = undefined;
    this.pendingPlayback = undefined;
    await this.postMessage(panel, { type: "emergency_stop" });
  }

  dispose(): void {
    this.panel?.dispose();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
    this.resetState();
  }

  private ensurePanel(root: vscode.WorkspaceFolder): vscode.WebviewPanel {
    const workspaceUri = root.uri.toString();
    if (this.panel !== undefined && this.panelWorkspaceUri !== workspaceUri) {
      this.panel.dispose();
      this.panel = undefined;
    }
    if (this.panel !== undefined) {
      return this.panel;
    }
    const panel = vscode.window.createWebviewPanel(
      "sceneScore.player",
      "SceneScore 配乐台",
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.extensionUri, root.uri]
      }
    );
    panel.webview.html = createPlayerHtml(panel.webview, this.extensionUri);
    panel.onDidDispose(
      () => {
        this.panel = undefined;
        this.panelWorkspaceUri = undefined;
        this.resetState();
      },
      undefined,
      this.disposables
    );
    panel.webview.onDidReceiveMessage(
      (value: unknown) => {
        void this.handlePlayerMessage(panel, value).catch((error: unknown) => {
          const detail = describePlayerError(error);
          this.output.error(JSON.stringify({ event: "webview_message_rejected", detail }));
          void vscode.window.showErrorMessage(`SceneScore 播放器消息无效：${detail}`);
        });
      },
      undefined,
      this.disposables
    );
    this.panel = panel;
    this.panelWorkspaceUri = workspaceUri;
    return panel;
  }

  private async handlePlayerMessage(
    panel: vscode.WebviewPanel,
    value: unknown
  ): Promise<void> {
    const message = parsePlayerMessage(value);
    if (message.type === "player_ready") {
      return;
    }
    if (message.type === "apply_suggestion") {
      await this.applySuggestion(panel, message);
      return;
    }
    if (message.type === "dismiss_suggestion") {
      if (this.pendingSuggestion?.suggestion.suggestionId === message.suggestionId) {
        this.pendingSuggestion = undefined;
        await this.postMessage(panel, {
          type: "set_status",
          status: "ready",
          text: "已保持当前声音。"
        });
      }
      return;
    }
    if (message.type === "mixer_snapshot") {
      if (message.cause === "emergency_stop") {
        this.pendingPlayback = undefined;
      }
      this.acceptSnapshot(message.snapshot, null);
      await this.expireSuggestionWhenNeeded(panel);
      return;
    }
    if (message.type === "playback_applied") {
      const pending = this.requirePendingPlayback(message.playbackRequestId);
      this.acceptSnapshot(message.snapshot, pending.decision);
      this.pendingPlayback = undefined;
      if (this.pendingSuggestion?.suggestion.suggestionId === pending.suggestionId) {
        this.pendingSuggestion = undefined;
      } else {
        await this.expireSuggestionWhenNeeded(panel);
      }
      return;
    }
    const pending = this.requirePendingPlayback(message.playbackRequestId);
    this.acceptSnapshot(message.snapshot, null);
    this.pendingPlayback = undefined;
    await this.expireSuggestionWhenNeeded(panel);
    this.output.error(
      JSON.stringify({
        event: "webview_playback_failed",
        playbackRequestId: pending.playbackRequestId,
        suggestionId: pending.suggestionId,
        message: message.message
      })
    );
    void vscode.window.showErrorMessage(`SceneScore 播放失败：${message.message}`);
  }

  private async applySuggestion(
    panel: vscode.WebviewPanel,
    message: Extract<PlayerToExtensionMessage, { readonly type: "apply_suggestion" }>
  ): Promise<void> {
    const pending = this.pendingSuggestion;
    if (pending === undefined || pending.suggestion.suggestionId !== message.suggestionId) {
      throw new SceneScoreError(
        "WEBVIEW_MESSAGE_INVALID",
        "播放器尝试应用不存在或已经过期的建议。",
        `suggestionId=${message.suggestionId}`
      );
    }
    if (!isSuggestionApplicable(
      pending.suggestion.suggestionId,
      pending.suggestion.baseRevision,
      message.suggestionId,
      message.baseRevision,
      this.mixerSnapshot.revision
    )) {
      await this.expireSuggestion(panel, pending.suggestion.suggestionId);
      return;
    }
    const selected = pending.suggestion.options[message.optionIndex];
    if (selected === undefined) {
      throw new SceneScoreError(
        "WEBVIEW_MESSAGE_INVALID",
        "播放器选择了不存在的建议备选。",
        `optionIndex=${String(message.optionIndex)}`
      );
    }
    const decision = applyMixerLocks(selected.decision, this.mixerSnapshot, this.playbackState);
    const playbackRequestId = randomUUID();
    const applyMessage: ApplyDecisionMessage = {
      type: "apply_decision",
      playbackRequestId,
      suggestionId: pending.suggestion.suggestionId,
      baseRevision: pending.suggestion.baseRevision,
      envelope: { ...selected, decision },
      commands: createPlaybackPlan(this.playbackState, decision),
      resources: createTrackResources(panel.webview, pending.root, pending.catalog)
    };
    this.pendingPlayback = {
      playbackRequestId,
      suggestionId: pending.suggestion.suggestionId,
      decision
    };
    await this.postMessage(panel, applyMessage);
  }

  private acceptSnapshot(
    snapshot: MixerSnapshot,
    appliedDecision: SoundtrackDecision | null
  ): void {
    if (snapshot.revision < this.mixerSnapshot.revision) {
      throw new SceneScoreError(
        "WEBVIEW_MESSAGE_INVALID",
        "播放器返回了旧版本状态。",
        `当前 revision=${String(this.mixerSnapshot.revision)}，收到 ${String(snapshot.revision)}。`
      );
    }
    this.mixerSnapshot = cloneMixerSnapshot(snapshot);
    this.playbackState = playbackStateFromSnapshot(
      snapshot,
      this.playbackState,
      appliedDecision
    );
  }

  private requirePendingPlayback(playbackRequestId: string): PendingPlayback {
    const pending = this.pendingPlayback;
    if (pending === undefined || pending.playbackRequestId !== playbackRequestId) {
      throw new SceneScoreError(
        "WEBVIEW_MESSAGE_INVALID",
        "播放器回报了没有对应请求的播放结果。",
        `playbackRequestId=${playbackRequestId}`
      );
    }
    return pending;
  }

  private async expireSuggestionWhenNeeded(panel: vscode.WebviewPanel): Promise<void> {
    const pending = this.pendingSuggestion;
    if (
      pending !== undefined &&
      pending.suggestion.baseRevision !== this.mixerSnapshot.revision &&
      this.pendingPlayback === undefined
    ) {
      await this.expireSuggestion(panel, pending.suggestion.suggestionId);
    }
  }

  private async expireSuggestion(panel: vscode.WebviewPanel, suggestionId: string): Promise<void> {
    this.pendingSuggestion = undefined;
    await this.postMessage(panel, { type: "suggestion_expired", suggestionId });
  }

  private async postMessage(
    panel: vscode.WebviewPanel,
    message: ExtensionToPlayerMessage
  ): Promise<void> {
    const accepted = await panel.webview.postMessage(message);
    if (!accepted) {
      throw new SceneScoreError(
        "WEBVIEW_MESSAGE_INVALID",
        "SceneScore 播放器未接收消息。",
        "播放器面板可能已经关闭，请重新运行命令。"
      );
    }
  }

  private resetState(): void {
    this.playbackState = clonePlaybackState(EMPTY_PLAYBACK_STATE);
    this.mixerSnapshot = cloneMixerSnapshot(EMPTY_MIXER_SNAPSHOT);
    this.pendingSuggestion = undefined;
    this.pendingPlayback = undefined;
  }
}

function createTrackResources(
  webview: vscode.Webview,
  root: vscode.WorkspaceFolder,
  catalog: MusicCatalog
): readonly TrackResource[] {
  return catalog.tracks.map((track) => ({
    id: track.id,
    title: track.title,
    role: track.role,
    loop: track.loop,
    uri: webview.asWebviewUri(resolveAudioUri(root, track.file)).toString()
  }));
}

function parsePlayerMessage(value: unknown): PlayerToExtensionMessage {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw invalidMessage(`实际类型：${value === null ? "null" : typeof value}`);
  }
  const record = value as Record<string, unknown>;
  if (record.type === "player_ready") {
    return { type: "player_ready" };
  }
  if (
    record.type === "apply_suggestion" &&
    typeof record.suggestionId === "string" &&
    Number.isInteger(record.optionIndex) &&
    typeof record.baseRevision === "number" &&
    Number.isInteger(record.baseRevision)
  ) {
    return {
      type: "apply_suggestion",
      suggestionId: record.suggestionId,
      optionIndex: record.optionIndex as number,
      baseRevision: record.baseRevision
    };
  }
  if (record.type === "dismiss_suggestion" && typeof record.suggestionId === "string") {
    return { type: "dismiss_suggestion", suggestionId: record.suggestionId };
  }
  if (record.type === "mixer_snapshot") {
    if (record.cause === "manual" || record.cause === "emergency_stop") {
      return {
        type: "mixer_snapshot",
        cause: record.cause,
        snapshot: validateMixerSnapshot(record.snapshot)
      };
    }
    throw invalidMessage("mixerSnapshot 缺少有效的 cause。" );
  }
  if (
    (record.type === "playback_applied" || record.type === "playback_failed") &&
    typeof record.playbackRequestId === "string"
  ) {
    const snapshot = validateMixerSnapshot(record.snapshot);
    if (record.type === "playback_applied") {
      return { type: "playback_applied", playbackRequestId: record.playbackRequestId, snapshot };
    }
    if (typeof record.message === "string") {
      return {
        type: "playback_failed",
        playbackRequestId: record.playbackRequestId,
        message: record.message,
        snapshot
      };
    }
  }
  throw invalidMessage(`消息：${safeStringify(value)}`);
}

function validateMixerSnapshot(value: unknown): MixerSnapshot {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw invalidMessage("mixerSnapshot 必须是对象。");
  }
  const snapshot = value as Record<string, unknown>;
  if (
    !Number.isInteger(snapshot.revision) ||
    typeof snapshot.masterVolume !== "number" ||
    snapshot.masterVolume < 0 ||
    snapshot.masterVolume > 1 ||
    !Array.isArray(snapshot.ambience) ||
    !(snapshot.lastStingerTrackId === null || typeof snapshot.lastStingerTrackId === "string")
  ) {
    throw invalidMessage("mixerSnapshot 字段不完整。");
  }
  const music = snapshot.music === null ? null : validatePlayingTrack(snapshot.music, "music");
  const ambience = snapshot.ambience.map((track) => validatePlayingTrack(track, "ambience"));
  return {
    revision: snapshot.revision as number,
    music,
    ambience,
    masterVolume: snapshot.masterVolume,
    lastStingerTrackId: snapshot.lastStingerTrackId as string | null
  };
}

function validatePlayingTrack(value: unknown, expectedRole: "music" | "ambience") {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw invalidMessage(`播放中的 ${expectedRole} 必须是对象。`);
  }
  const track = value as Record<string, unknown>;
  if (
    typeof track.trackId !== "string" ||
    track.role !== expectedRole ||
    typeof track.volume !== "number" ||
    track.volume < 0 ||
    track.volume > 1 ||
    typeof track.paused !== "boolean" ||
    typeof track.locked !== "boolean" ||
    typeof track.startedAtEpochMs !== "number" ||
    !Number.isFinite(track.startedAtEpochMs)
  ) {
    throw invalidMessage(`播放中的 ${expectedRole} 字段不完整。`);
  }
  return {
    trackId: track.trackId,
    role: expectedRole,
    volume: track.volume,
    paused: track.paused,
    locked: track.locked,
    startedAtEpochMs: track.startedAtEpochMs
  };
}

function invalidMessage(details: string): SceneScoreError {
  return new SceneScoreError(
    "WEBVIEW_MESSAGE_INVALID",
    "播放器发送了无效消息。",
    details
  );
}

function clonePlaybackState(state: PlaybackState): PlaybackState {
  return { ...state, ambienceTrackIds: [...state.ambienceTrackIds] };
}

function cloneMixerSnapshot(snapshot: MixerSnapshot): MixerSnapshot {
  return {
    ...snapshot,
    music: snapshot.music === null ? null : { ...snapshot.music },
    ambience: snapshot.ambience.map((track) => ({ ...track }))
  };
}

function describePlayerError(error: unknown): string {
  if (error instanceof SceneScoreError) {
    return `${error.message} ${error.details}`;
  }
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch (error) {
    if (error instanceof TypeError) {
      return `[无法序列化：${error.message}]`;
    }
    throw error;
  }
}

function createPlayerHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = randomBytes(18).toString("base64");
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "dist", "player.js"));
  const csp = [
    "default-src 'none'",
    `media-src ${webview.cspSource}`,
    `style-src ${webview.cspSource} 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`
  ].join("; ");
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <title>SceneScore 配乐台</title>
  <style nonce="${nonce}">
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 20px; color: var(--vscode-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); }
    main { max-width: 820px; margin: 0 auto; }
    header, .row, .actions { display: flex; align-items: center; gap: 10px; }
    header { justify-content: space-between; }
    h1 { margin: 0; font-size: 24px; }
    h2 { margin: 0 0 10px; font-size: 13px; letter-spacing: .06em; color: var(--vscode-descriptionForeground); }
    .status { margin: 14px 0; padding: 11px 13px; border-left: 3px solid var(--vscode-progressBar-background); background: var(--vscode-sideBar-background); }
    .card { margin-top: 12px; padding: 14px; border: 1px solid var(--vscode-panel-border); border-radius: 7px; background: var(--vscode-editorWidget-background); }
    .now-playing { position: sticky; top: 0; z-index: 2; background: var(--vscode-editor-background); padding-top: 4px; }
    .track-row { display: grid; grid-template-columns: minmax(130px, 1fr) auto minmax(100px, 180px) auto auto; gap: 8px; align-items: center; padding: 7px 0; border-top: 1px solid var(--vscode-panel-border); }
    .track-row:first-child { border-top: 0; }
    .suggestion-grid { display: grid; grid-template-columns: repeat(3, minmax(150px, 1fr)); gap: 10px; }
    .value { line-height: 1.5; }
    .muted { color: var(--vscode-descriptionForeground); }
    .actions { flex-wrap: wrap; margin-top: 12px; }
    button { min-height: 40px; padding: 7px 12px; border: 1px solid var(--vscode-button-border, transparent); color: var(--vscode-button-foreground); background: var(--vscode-button-background); cursor: pointer; }
    button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
    button.danger { min-height: 44px; color: var(--vscode-errorForeground); background: var(--vscode-inputValidation-errorBackground); border-color: var(--vscode-inputValidation-errorBorder); }
    button:focus-visible, input:focus-visible { outline: 2px solid var(--vscode-focusBorder); outline-offset: 2px; }
    input[type="range"] { width: 100%; }
    button[hidden], section[hidden] { display: none; }
    @media (max-width: 600px) { body { padding: 12px; } .suggestion-grid { grid-template-columns: 1fr; } .track-row { grid-template-columns: 1fr auto; } .track-row input[type="range"] { grid-column: 1 / -1; } }
  </style>
</head>
<body>
  <main>
    <header><h1>SceneScore</h1><span id="model" class="muted">等待模型</span></header>
    <div id="status" class="status" role="status" aria-live="polite">选择剧情并运行配乐命令。</div>
    <section class="card now-playing" aria-labelledby="now-title">
      <h2 id="now-title">正在播放</h2>
      <div class="row"><label for="master-volume">主音量</label><input id="master-volume" type="range" min="0" max="1" step="0.01" value="1"><button id="pause-all" class="secondary" type="button">全部暂停</button><button id="stop" class="danger" type="button">紧急静音</button></div>
      <div id="now-tracks"><span class="muted">当前没有声音。</span></div>
      <div id="last-stinger" class="muted"></div>
    </section>
    <section id="suggestion" class="card" hidden aria-labelledby="suggestion-title">
      <h2 id="suggestion-title">Agent 建议</h2>
      <div class="suggestion-grid">
        <div><strong>场景</strong><div id="scene" class="value"></div></div>
        <div><strong>转场</strong><div id="transition" class="value"></div></div>
        <div><strong>建议声音</strong><div id="tracks" class="value"></div></div>
      </div>
      <p id="reason"></p>
      <div class="actions"><button id="apply" type="button">应用建议</button><button id="alternate" class="secondary" type="button">换一首</button><button id="keep" class="secondary" type="button">保持当前</button></div>
    </section>
  </main>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
