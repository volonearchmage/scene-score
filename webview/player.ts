import type {
  ApplyDecisionMessage,
  ExtensionToPlayerMessage,
  MixerSnapshot,
  PlaybackCommand,
  PlayerToExtensionMessage,
  PresentSuggestionMessage,
  SoundtrackSuggestion,
  TrackResource
} from "../src/domain";

interface VsCodeApi {
  postMessage(message: PlayerToExtensionMessage): void;
}

interface LoopState {
  readonly resource: TrackResource;
  readonly audio: HTMLAudioElement;
  volume: number;
  locked: boolean;
  readonly startedAtEpochMs: number;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();
const statusElement = requireElement("status");
const modelElement = requireElement("model");
const suggestionElement = requireElement("suggestion");
const sceneElement = requireElement("scene");
const transitionElement = requireElement("transition");
const tracksElement = requireElement("tracks");
const reasonElement = requireElement("reason");
const nowTracksElement = requireElement("now-tracks");
const lastStingerElement = requireElement("last-stinger");
const masterVolume = requireInput("master-volume");
const pauseAllButton = requireButton("pause-all");
const applyButton = requireButton("apply");
const alternateButton = requireButton("alternate");
const keepButton = requireButton("keep");
const stopButton = requireButton("stop");
let mixer: AudioMixer;
let pendingSuggestion: SoundtrackSuggestion | null = null;
let suggestionResources = new Map<string, TrackResource>();
let optionIndex = 0;
let operation: Promise<void> = Promise.resolve();
let operationEpoch = 0;

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  const message = parseExtensionMessage(event.data);
  if (message.type === "set_status") {
    setStatus(message.text);
    return;
  }
  if (message.type === "present_suggestion") {
    presentSuggestion(message);
    return;
  }
  if (message.type === "suggestion_expired") {
    if (pendingSuggestion?.suggestionId === message.suggestionId) {
      expireSuggestion("当前声音已经改变，这条建议已过期。请重新分析剧情。");
    }
    return;
  }
  if (message.type === "emergency_stop") {
    emergencyStop();
    return;
  }
  enqueue((epoch) => applyDecision(message, epoch));
});

applyButton.addEventListener("click", () => {
  if (pendingSuggestion === null) {
    setStatus("当前没有可以应用的 Agent 建议。");
    return;
  }
  setSuggestionActionsDisabled(true);
  vscode.postMessage({
    type: "apply_suggestion",
    suggestionId: pendingSuggestion.suggestionId,
    optionIndex,
    baseRevision: pendingSuggestion.baseRevision
  });
});

alternateButton.addEventListener("click", () => {
  if (pendingSuggestion === null || pendingSuggestion.options.length < 2) {
    setStatus("没有其他符合约束的本地备选音轨。");
    return;
  }
  optionIndex = (optionIndex + 1) % pendingSuggestion.options.length;
  renderSuggestion();
  setStatus(`正在查看备选 ${String(optionIndex + 1)} / ${String(pendingSuggestion.options.length)}。`);
});

keepButton.addEventListener("click", () => {
  if (pendingSuggestion === null) {
    return;
  }
  vscode.postMessage({ type: "dismiss_suggestion", suggestionId: pendingSuggestion.suggestionId });
  pendingSuggestion = null;
  suggestionElement.hidden = true;
  setStatus("已保持当前声音。");
});

stopButton.addEventListener("click", emergencyStop);

masterVolume.addEventListener("input", () => {
  mixer.setMasterVolume(Number(masterVolume.value));
  afterManualChange("主音量已调整。");
});

pauseAllButton.addEventListener("click", () => {
  enqueue(async (epoch) => {
    await mixer.togglePauseAll(epoch);
    afterManualChange(mixer.allPaused() ? "全部声音已暂停。" : "全部声音已继续。" );
  });
});

class AudioMixer {
  private music: LoopState | null = null;
  private readonly ambience = new Map<string, LoopState>();
  private readonly stingers = new Set<HTMLAudioElement>();
  private resources = new Map<string, TrackResource>();
  private revision = 0;
  private master = 1;
  private lastStingerTrackId: string | null = null;

  setResources(resources: readonly TrackResource[]): void {
    this.resources = new Map(resources.map((resource) => [resource.id, resource]));
  }

  async apply(
    commands: readonly PlaybackCommand[],
    resources: readonly TrackResource[],
    epoch: number
  ): Promise<void> {
    this.setResources(resources);
    this.preflight(commands);
    for (const command of commands) {
      assertEpoch(epoch);
      await this.execute(command, epoch);
    }
    this.revision += 1;
  }

  emergencyStop(): MixerSnapshot {
    for (const state of this.loopStates()) {
      releaseAudio(state.audio);
    }
    for (const audio of this.stingers) {
      releaseAudio(audio);
    }
    this.music = null;
    this.ambience.clear();
    this.stingers.clear();
    this.lastStingerTrackId = null;
    this.revision += 1;
    return this.snapshot();
  }

  setMasterVolume(value: number): void {
    this.master = clampVolume(value);
    for (const state of this.loopStates()) {
      applyActualVolume(state, this.master);
    }
    this.revision += 1;
  }

  setTrackVolume(trackId: string, value: number): void {
    const state = this.requireLoopState(trackId);
    state.volume = clampVolume(value);
    applyActualVolume(state, this.master);
    this.revision += 1;
  }

  toggleLock(trackId: string): void {
    const state = this.requireLoopState(trackId);
    state.locked = !state.locked;
    this.revision += 1;
  }

  async togglePause(trackId: string, epoch: number): Promise<void> {
    const state = this.requireLoopState(trackId);
    if (state.audio.paused) {
      assertEpoch(epoch);
      await state.audio.play();
    } else {
      state.audio.pause();
    }
    this.revision += 1;
  }

  async togglePauseAll(epoch: number): Promise<void> {
    const states = this.loopStates();
    if (states.length === 0) {
      return;
    }
    if (states.some((state) => !state.audio.paused)) {
      for (const state of states) {
        state.audio.pause();
      }
    } else {
      assertEpoch(epoch);
      await Promise.all(states.map((state) => state.audio.play()));
    }
    this.revision += 1;
  }

  stopTrack(trackId: string): void {
    if (this.music?.resource.id === trackId) {
      releaseAudio(this.music.audio);
      this.music = null;
      this.revision += 1;
      return;
    }
    const ambience = this.ambience.get(trackId);
    if (ambience === undefined) {
      throw new Error(`音轨 ${trackId} 当前没有播放。`);
    }
    releaseAudio(ambience.audio);
    this.ambience.delete(trackId);
    this.revision += 1;
  }

  allPaused(): boolean {
    const states = this.loopStates();
    return states.length > 0 && states.every((state) => state.audio.paused);
  }

  snapshot(): MixerSnapshot {
    return {
      revision: this.revision,
      music: this.music === null ? null : toPlayingState(this.music, "music"),
      ambience: [...this.ambience.values()]
        .map((state) => toPlayingState(state, "ambience"))
        .sort((left, right) => left.trackId.localeCompare(right.trackId)),
      masterVolume: this.master,
      lastStingerTrackId: this.lastStingerTrackId
    };
  }

  private preflight(commands: readonly PlaybackCommand[]): void {
    for (const command of commands) {
      if (command.type === "crossfade_music") {
        this.requireResource(command.toTrackId, "music");
      } else if (command.type === "start_ambience") {
        this.requireResource(command.trackId, "ambience");
      } else if (command.type === "play_stinger") {
        this.requireResource(command.trackId, "stinger");
      }
    }
  }

  private async execute(command: PlaybackCommand, epoch: number): Promise<void> {
    if (command.type === "crossfade_music") {
      await this.crossfadeMusic(command, epoch);
      return;
    }
    if (command.type === "stop_music") {
      if (this.music?.resource.id === command.trackId) {
        await fadeState(this.music, 0, command.fadeSeconds, this.master, epoch);
        releaseAudio(this.music.audio);
        this.music = null;
      }
      return;
    }
    if (command.type === "set_music_volume") {
      const state = this.music;
      if (state === null || state.resource.id !== command.trackId) {
        throw new Error(`音乐 ${command.trackId} 尚未加载，无法设置音量。`);
      }
      state.volume = clampVolume(command.targetVolume);
      applyActualVolume(state, this.master);
      return;
    }
    if (command.type === "start_ambience") {
      await this.startAmbience(command, epoch);
      return;
    }
    if (command.type === "stop_ambience") {
      const state = this.ambience.get(command.trackId);
      if (state !== undefined) {
        await fadeState(state, 0, command.fadeSeconds, this.master, epoch);
        releaseAudio(state.audio);
        this.ambience.delete(command.trackId);
      }
      return;
    }
    if (command.type === "set_ambience_volume") {
      const state = this.ambience.get(command.trackId);
      if (state === undefined) {
        throw new Error(`环境音 ${command.trackId} 尚未加载，无法设置音量。`);
      }
      state.volume = clampVolume(command.targetVolume);
      applyActualVolume(state, this.master);
      return;
    }
    await this.playStinger(command.trackId, command.targetVolume, epoch);
  }

  private async crossfadeMusic(
    command: Extract<PlaybackCommand, { readonly type: "crossfade_music" }>,
    epoch: number
  ): Promise<void> {
    const old = this.music;
    const target = old?.resource.id === command.toTrackId
      ? old
      : this.createLoopState(command.toTrackId, "music", 0);
    if (target.audio.paused) {
      await target.audio.play();
    }
    this.music = target;
    await Promise.all([
      fadeState(target, command.targetVolume, command.fadeSeconds, this.master, epoch),
      old !== null && old !== target
        ? fadeState(old, 0, command.fadeSeconds, this.master, epoch)
        : Promise.resolve()
    ]);
    if (old !== null && old !== target) {
      releaseAudio(old.audio);
    }
  }

  private async startAmbience(
    command: Extract<PlaybackCommand, { readonly type: "start_ambience" }>,
    epoch: number
  ): Promise<void> {
    const state = this.ambience.get(command.trackId) ??
      this.createLoopState(command.trackId, "ambience", 0);
    this.ambience.set(command.trackId, state);
    if (state.audio.paused) {
      await state.audio.play();
    }
    await fadeState(state, command.targetVolume, command.fadeSeconds, this.master, epoch);
  }

  private async playStinger(trackId: string, targetVolume: number, epoch: number): Promise<void> {
    const resource = this.requireResource(trackId, "stinger");
    const audio = createAudio(resource);
    audio.volume = clampVolume(targetVolume) * this.master;
    this.stingers.add(audio);
    audio.addEventListener("ended", () => {
      this.stingers.delete(audio);
      releaseAudio(audio);
    }, { once: true });
    assertEpoch(epoch);
    try {
      await audio.play();
      this.lastStingerTrackId = trackId;
    } catch (error) {
      this.stingers.delete(audio);
      releaseAudio(audio);
      throw error;
    }
  }

  private createLoopState(
    trackId: string,
    role: "music" | "ambience",
    volume: number
  ): LoopState {
    const resource = this.requireResource(trackId, role);
    const audio = createAudio(resource);
    const state: LoopState = {
      resource,
      audio,
      volume: clampVolume(volume),
      locked: false,
      startedAtEpochMs: Date.now()
    };
    applyActualVolume(state, this.master);
    return state;
  }

  private requireResource(trackId: string, role: TrackResource["role"]): TrackResource {
    const resource = this.resources.get(trackId);
    if (resource === undefined) {
      throw new Error(`音轨 ${trackId} 没有可访问的本地资源。`);
    }
    if (resource.role !== role) {
      throw new Error(`音轨 ${trackId} 的类型是 ${resource.role}，期望 ${role}。`);
    }
    return resource;
  }

  private requireLoopState(trackId: string): LoopState {
    if (this.music?.resource.id === trackId) {
      return this.music;
    }
    const state = this.ambience.get(trackId);
    if (state === undefined) {
      throw new Error(`音轨 ${trackId} 当前没有播放。`);
    }
    return state;
  }

  private loopStates(): readonly LoopState[] {
    return [...(this.music === null ? [] : [this.music]), ...this.ambience.values()];
  }
}

mixer = new AudioMixer();
vscode.postMessage({ type: "player_ready" });
renderNowPlaying();

async function applyDecision(message: ApplyDecisionMessage, epoch: number): Promise<void> {
  setStatus("正在应用配乐建议……");
  try {
    await mixer.apply(message.commands, message.resources, epoch);
    pendingSuggestion = null;
    suggestionElement.hidden = true;
    setStatus("配乐建议已应用。");
    renderNowPlaying();
    vscode.postMessage({
      type: "playback_applied",
      playbackRequestId: message.playbackRequestId,
      snapshot: mixer.snapshot()
    });
  } catch (error) {
    if (error instanceof OperationCancelledError) {
      return;
    }
    const detail = describeError(error);
    setSuggestionActionsDisabled(false);
    setStatus(`播放没有完成：${detail}`);
    renderNowPlaying();
    vscode.postMessage({
      type: "playback_failed",
      playbackRequestId: message.playbackRequestId,
      message: detail,
      snapshot: mixer.snapshot()
    });
  }
}

function presentSuggestion(message: PresentSuggestionMessage): void {
  pendingSuggestion = message.suggestion;
  suggestionResources = new Map(message.resources.map((resource) => [resource.id, resource]));
  mixer.setResources(message.resources);
  optionIndex = 0;
  suggestionElement.hidden = false;
  setSuggestionActionsDisabled(false);
  renderSuggestion();
  setStatus("Agent 建议已准备，等待 DM 确认。");
}

function renderSuggestion(): void {
  const suggestion = pendingSuggestion;
  const envelope = suggestion?.options[optionIndex];
  if (suggestion === null || envelope === undefined) {
    suggestionElement.hidden = true;
    return;
  }
  const decision = envelope.decision;
  modelElement.textContent = `${envelope.model.name} · ${envelope.model.family}`;
  sceneElement.textContent = `${decision.scene.location}｜${decision.scene.mood}｜${tensionLabel(decision.scene.tension)}`;
  transitionElement.textContent = `${transitionLabel(decision.transition)}，淡变 ${decision.fadeSeconds.toFixed(1)} 秒`;
  const ids = [decision.musicTrackId, ...decision.ambienceTrackIds, decision.stingerTrackId]
    .filter((trackId): trackId is string => trackId !== null);
  tracksElement.textContent = ids.length === 0
    ? "静音"
    : ids.map((trackId) => suggestionResources.get(trackId)?.title ?? trackId).join("、");
  reasonElement.textContent = decision.reason;
  alternateButton.hidden = suggestion.options.length < 2;
}

function renderNowPlaying(): void {
  const snapshot = mixer.snapshot();
  masterVolume.value = String(snapshot.masterVolume);
  nowTracksElement.replaceChildren();
  const tracks = [
    ...(snapshot.music === null ? [] : [snapshot.music]),
    ...snapshot.ambience
  ];
  if (tracks.length === 0) {
    const empty = document.createElement("span");
    empty.className = "muted";
    empty.textContent = "当前没有声音。";
    nowTracksElement.append(empty);
  } else {
    for (const track of tracks) {
      const resource = suggestionResources.get(track.trackId);
      const row = document.createElement("div");
      row.className = "track-row";
      const title = document.createElement("span");
      title.textContent = `${track.role === "music" ? "音乐" : "环境音"} · ${resource?.title ?? track.trackId}`;
      const pause = createControlButton(track.paused ? "继续" : "暂停", () => {
        enqueue(async (epoch) => {
          await mixer.togglePause(track.trackId, epoch);
          afterManualChange(track.paused ? "音轨已继续。" : "音轨已暂停。");
        });
      });
      const volume = document.createElement("input");
      volume.type = "range";
      volume.min = "0";
      volume.max = "1";
      volume.step = "0.01";
      volume.value = String(track.volume);
      volume.setAttribute("aria-label", `${title.textContent}音量`);
      volume.addEventListener("input", () => {
        mixer.setTrackVolume(track.trackId, Number(volume.value));
        afterManualChange("音轨音量已调整。");
      });
      const lock = createControlButton(track.locked ? "解锁" : "锁定", () => {
        mixer.toggleLock(track.trackId);
        afterManualChange(track.locked ? "音轨已解锁。" : "音轨已锁定，后续建议不会替换它。" );
      });
      const stop = createControlButton("停止", () => {
        mixer.stopTrack(track.trackId);
        afterManualChange("音轨已停止。");
      });
      pause.className = "secondary";
      lock.className = "secondary";
      stop.className = "secondary";
      row.append(title, pause, volume, lock, stop);
      nowTracksElement.append(row);
    }
  }
  pauseAllButton.textContent = mixer.allPaused() ? "全部继续" : "全部暂停";
  lastStingerElement.textContent = snapshot.lastStingerTrackId === null
    ? ""
    : `最近音效：${suggestionResources.get(snapshot.lastStingerTrackId)?.title ?? snapshot.lastStingerTrackId}`;
}

function afterManualChange(message: string): void {
  renderNowPlaying();
  expireSuggestion(message);
  vscode.postMessage({ type: "mixer_snapshot", cause: "manual", snapshot: mixer.snapshot() });
}

function expireSuggestion(message: string): void {
  if (pendingSuggestion !== null) {
    setSuggestionActionsDisabled(true);
  }
  setStatus(message);
}

function emergencyStop(): void {
  operationEpoch += 1;
  operation = Promise.resolve();
  const snapshot = mixer.emergencyStop();
  pendingSuggestion = null;
  suggestionElement.hidden = true;
  renderNowPlaying();
  setStatus("全部声音已停止。");
  vscode.postMessage({ type: "mixer_snapshot", cause: "emergency_stop", snapshot });
}

function enqueue(task: (epoch: number) => Promise<void>): void {
  const epoch = operationEpoch;
  operation = operation.then(() => task(epoch)).catch((error: unknown) => {
    if (error instanceof OperationCancelledError) {
      return;
    }
    setStatus(`操作失败：${describeError(error)}`);
  });
}

function parseExtensionMessage(value: unknown): ExtensionToPlayerMessage {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("扩展发送的播放器消息必须是对象。");
  }
  const record = value as Record<string, unknown>;
  if (
    record.type === "emergency_stop" ||
    record.type === "suggestion_expired" ||
    record.type === "set_status" ||
    record.type === "present_suggestion" ||
    record.type === "apply_decision"
  ) {
    return value as ExtensionToPlayerMessage;
  }
  throw new Error("扩展发送了未知的播放器消息。");
}

function createAudio(resource: TrackResource): HTMLAudioElement {
  const audio = new Audio(resource.uri);
  audio.loop = resource.loop;
  audio.preload = "auto";
  return audio;
}

function releaseAudio(audio: HTMLAudioElement): void {
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

function applyActualVolume(state: LoopState, master: number): void {
  state.audio.volume = clampVolume(state.volume * master);
}

function toPlayingState(state: LoopState, role: "music" | "ambience") {
  return {
    trackId: state.resource.id,
    role,
    volume: state.volume,
    paused: state.audio.paused,
    locked: state.locked,
    startedAtEpochMs: state.startedAtEpochMs
  };
}

function fadeState(
  state: LoopState,
  targetVolume: number,
  seconds: number,
  master: number,
  epoch: number
): Promise<void> {
  const target = clampVolume(targetVolume);
  if (seconds <= 0) {
    assertEpoch(epoch);
    state.volume = target;
    applyActualVolume(state, master);
    return Promise.resolve();
  }
  const startVolume = state.volume;
  const startTime = performance.now();
  const durationMs = seconds * 1000;
  return new Promise((resolve, reject) => {
    const step = (now: number): void => {
      try {
        assertEpoch(epoch);
      } catch (error) {
        reject(error);
        return;
      }
      const progress = Math.min(1, (now - startTime) / durationMs);
      state.volume = startVolume + (target - startVolume) * progress;
      applyActualVolume(state, master);
      if (progress >= 1) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function assertEpoch(epoch: number): void {
  if (epoch !== operationEpoch) {
    throw new OperationCancelledError();
  }
}

class OperationCancelledError extends Error {
  constructor() {
    super("播放器操作已被紧急静音取消。");
    this.name = "OperationCancelledError";
  }
}

function transitionLabel(value: string): string {
  if (value === "keep") return "保持当前";
  if (value === "crossfade") return "更换主音乐";
  if (value === "layer") return "调整声音层";
  return "进入静音";
}

function tensionLabel(value: number): string {
  if (value < 0.25) return "低紧张";
  if (value < 0.6) return "中等紧张";
  if (value < 0.85) return "高紧张";
  return "极高紧张";
}

function setSuggestionActionsDisabled(disabled: boolean): void {
  applyButton.disabled = disabled;
  alternateButton.disabled = disabled;
  keepButton.disabled = disabled;
}

function setStatus(text: string): void {
  statusElement.textContent = text;
}

function createControlButton(text: string, action: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.addEventListener("click", action);
  return button;
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`音量必须是有限数值，实际为 ${String(value)}。`);
  }
  return Math.max(0, Math.min(1, value));
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`播放器页面缺少 #${id} 元素。`);
  }
  return element;
}

function requireButton(id: string): HTMLButtonElement {
  const element = requireElement(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`#${id} 必须是 button。`);
  }
  return element;
}

function requireInput(id: string): HTMLInputElement {
  const element = requireElement(id);
  if (!(element instanceof HTMLInputElement)) {
    throw new Error(`#${id} 必须是 input。`);
  }
  return element;
}
