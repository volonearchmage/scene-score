import {
  SCHEMA_VERSION,
  type CampaignProfile,
  type JsonObject,
  type JsonValue,
  type MusicCatalog,
  type MusicTrack,
  type PlaybackState,
  type SceneAnalysis,
  type ScenePace,
  type SoundtrackDecision,
  type TransitionKind
} from "./domain";
import { ConfigurationError, ModelResponseError } from "./errors";
import {
  requireArray,
  requireInteger,
  requireLiteral,
  requireNullableString,
  requireNumberInRange,
  requireObject,
  requireString
} from "./jsonValidation";

const SCENE_PURPOSES = [
  "exploration",
  "social",
  "stealth",
  "chase",
  "combat",
  "reveal",
  "aftermath",
  "travel",
  "rest",
  "other"
] as const;
const SCENE_PACES: readonly ScenePace[] = ["still", "slow", "steady", "fast"];
const DIALOGUE_PRIORITIES = ["low", "medium", "high"] as const;
const TRANSITIONS: readonly TransitionKind[] = ["keep", "crossfade", "layer", "silence"];

export function parseSoundtrackDecision(
  responseText: string,
  profile: CampaignProfile,
  eligibleCatalog: MusicCatalog,
  currentState: PlaybackState,
  nowEpochMs: number
): SoundtrackDecision {
  const trimmed = responseText.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    throw new ModelResponseError(
      "VS Code 模型没有返回单个 JSON 对象。",
      `响应必须从 { 开始并以 } 结束；收到：${previewText(trimmed)}`
    );
  }

  let value: JsonValue;
  try {
    value = JSON.parse(trimmed) as JsonValue;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ModelResponseError("VS Code 模型返回了无效 JSON。", error.message);
    }
    throw error;
  }

  try {
    const decision = validateDecisionShape(value);
    validateTrackReferences(decision, eligibleCatalog);
    validateTransition(decision, currentState);
    validateMusicPolicy(decision, profile, eligibleCatalog, currentState, nowEpochMs);
    return decision;
  } catch (error) {
    if (error instanceof ModelResponseError) {
      throw error;
    }
    if (error instanceof ConfigurationError) {
      throw new ModelResponseError(
        "VS Code 模型返回的数据不符合配乐协议。",
        `${error.message} ${error.details}`
      );
    }
    throw error;
  }
}

function validateDecisionShape(value: JsonValue): SoundtrackDecision {
  const object = requireObject(value, "decision");
  const schemaVersion = requireInteger(object, "schemaVersion", "decision");
  if (schemaVersion !== SCHEMA_VERSION) {
    throw new ModelResponseError(
      "VS Code 模型返回了不支持的协议版本。",
      `期望 ${String(SCHEMA_VERSION)}，实际 ${String(schemaVersion)}。`
    );
  }

  const ambienceTrackIds = validateUniqueIds(
    requireArray(object.ambienceTrackIds, "decision.ambienceTrackIds"),
    "decision.ambienceTrackIds"
  );

  return {
    schemaVersion: SCHEMA_VERSION,
    scene: validateScene(object.scene),
    transition: requireLiteral(object.transition, TRANSITIONS, "decision.transition"),
    musicTrackId: requireNullableString(object, "musicTrackId", "decision"),
    ambienceTrackIds,
    stingerTrackId: requireNullableString(object, "stingerTrackId", "decision"),
    fadeSeconds: requireNumberInRange(object, "fadeSeconds", "decision", 0, 30),
    musicVolume: requireNumberInRange(object, "musicVolume", "decision", 0, 1),
    ambienceVolume: requireNumberInRange(object, "ambienceVolume", "decision", 0, 1),
    stingerVolume: requireNumberInRange(object, "stingerVolume", "decision", 0, 1),
    reason: requireString(object, "reason", "decision")
  };
}

function validateScene(value: JsonValue | undefined): SceneAnalysis {
  if (value === undefined) {
    throw new ModelResponseError("VS Code 模型遗漏了 scene。", "scene 是必填对象。");
  }
  const object = requireObject(value, "decision.scene");
  return {
    location: requireString(object, "location", "decision.scene"),
    mood: requireString(object, "mood", "decision.scene"),
    purpose: requireLiteral(object.purpose, SCENE_PURPOSES, "decision.scene.purpose"),
    tension: requireNumberInRange(object, "tension", "decision.scene", 0, 1),
    pace: requireLiteral(object.pace, SCENE_PACES, "decision.scene.pace"),
    dialoguePriority: requireLiteral(
      object.dialoguePriority,
      DIALOGUE_PRIORITIES,
      "decision.scene.dialoguePriority"
    )
  };
}

function validateUniqueIds(values: readonly JsonValue[], path: string): readonly string[] {
  const ids = values.map((value, index) => {
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new ModelResponseError(
        `${path}[${String(index)}] 必须是非空字符串。`,
        `实际值：${JSON.stringify(value)}`
      );
    }
    return value.trim();
  });
  if (new Set(ids).size !== ids.length) {
    throw new ModelResponseError(`${path} 包含重复音轨。`, ids.join(", "));
  }
  return ids;
}

function validateTrackReferences(
  decision: SoundtrackDecision,
  eligibleCatalog: MusicCatalog
): void {
  const tracksById = new Map(eligibleCatalog.tracks.map((track) => [track.id, track]));
  validateRole(decision.musicTrackId, "music", "musicTrackId", tracksById);
  for (const trackId of decision.ambienceTrackIds) {
    validateRole(trackId, "ambience", "ambienceTrackIds", tracksById);
  }
  validateRole(decision.stingerTrackId, "stinger", "stingerTrackId", tracksById);
}

function validateRole(
  trackId: string | null,
  expectedRole: MusicTrack["role"],
  field: string,
  tracksById: ReadonlyMap<string, MusicTrack>
): void {
  if (trackId === null) {
    return;
  }
  const track = tracksById.get(trackId);
  if (track === undefined) {
    throw new ModelResponseError(
      `模型在 ${field} 中选择了不存在或未获授权的音轨。`,
      `音轨 id：${trackId}`
    );
  }
  if (track.role !== expectedRole) {
    throw new ModelResponseError(
      `模型在 ${field} 中选择了错误类型的音轨。`,
      `音轨 ${trackId} 的 role 是 ${track.role}，期望 ${expectedRole}。`
    );
  }
}

function validateTransition(decision: SoundtrackDecision, currentState: PlaybackState): void {
  const sameMusic = decision.musicTrackId === currentState.musicTrackId;
  const sameAmbience = equalSets(decision.ambienceTrackIds, currentState.ambienceTrackIds);

  if (decision.transition === "silence") {
    if (
      decision.musicTrackId !== null ||
      decision.ambienceTrackIds.length > 0 ||
      decision.stingerTrackId !== null
    ) {
      throw new ModelResponseError(
        "silence 决策不能同时选择音轨。",
        "musicTrackId 与 stingerTrackId 必须为 null，ambienceTrackIds 必须为空。"
      );
    }
    return;
  }

  if (decision.transition === "keep") {
    if (!sameMusic || !sameAmbience || decision.stingerTrackId !== null) {
      throw new ModelResponseError(
        "keep 决策改变了正在播放的声音。",
        "keep 必须保持音乐与环境音完全不变，并且不能播放 stinger。"
      );
    }
    return;
  }

  if (decision.transition === "crossfade") {
    if (decision.musicTrackId === null || sameMusic) {
      throw new ModelResponseError(
        "crossfade 决策没有选择一首不同的新音乐。",
        `当前音乐：${currentState.musicTrackId ?? "无"}；目标音乐：${decision.musicTrackId ?? "无"}。`
      );
    }
    return;
  }

  if (!sameMusic) {
    throw new ModelResponseError(
      "layer 决策不能替换主音乐。",
      "若要更换音乐，请使用 crossfade；layer 只能增减环境音或播放一次性音效。"
    );
  }
  if (sameAmbience && decision.stingerTrackId === null) {
    throw new ModelResponseError(
      "layer 决策没有产生任何声音变化。",
      "请改变 ambienceTrackIds 或选择 stingerTrackId；完全不变应使用 keep。"
    );
  }
}

function validateMusicPolicy(
  decision: SoundtrackDecision,
  profile: CampaignProfile,
  catalog: MusicCatalog,
  currentState: PlaybackState,
  nowEpochMs: number
): void {
  const resultingSilence =
    decision.musicTrackId === null &&
    decision.ambienceTrackIds.length === 0 &&
    decision.stingerTrackId === null;
  if (resultingSilence && !profile.musicPolicy.allowSilence) {
    throw new ModelResponseError("当前战役策略不允许主动静音。", "musicPolicy.allowSilence 为 false。");
  }
  if (
    decision.scene.dialoguePriority === "high" &&
    decision.musicVolume > profile.musicPolicy.dialogueVolumeCeiling
  ) {
    throw new ModelResponseError(
      "高对白场景的音乐音量超过上限。",
      `允许最大值：${String(profile.musicPolicy.dialogueVolumeCeiling)}；实际值：${String(decision.musicVolume)}。`
    );
  }
  if (
    decision.scene.dialoguePriority === "high" &&
    profile.musicPolicy.avoidVocalsDuringDialogue &&
    decision.musicTrackId !== null
  ) {
    const track = catalog.tracks.find((candidate) => candidate.id === decision.musicTrackId);
    if (track === undefined) {
      throw new ModelResponseError(
        "音乐策略校验找不到已验证的音轨。",
        `音轨 id：${decision.musicTrackId}`
      );
    }
    if (track.vocals) {
      throw new ModelResponseError(
        "高对白场景选择了含人声音乐。",
        `音轨 ${track.id} 与 avoidVocalsDuringDialogue 策略冲突。`
      );
    }
  }
  validateAvoidedStyles(decision, profile, catalog);
  validateMinimumHold(decision, profile, currentState, nowEpochMs);
}

function validateAvoidedStyles(
  decision: SoundtrackDecision,
  profile: CampaignProfile,
  catalog: MusicCatalog
): void {
  const avoided = new Set(profile.musicPolicy.avoidedStyles.map((style) => style.toLocaleLowerCase()));
  const selectedIds = [
    decision.musicTrackId,
    ...decision.ambienceTrackIds,
    decision.stingerTrackId
  ].filter((trackId): trackId is string => trackId !== null);
  for (const trackId of selectedIds) {
    const track = catalog.tracks.find((candidate) => candidate.id === trackId);
    if (track === undefined) {
      throw new ModelResponseError("风格校验找不到已验证的音轨。", `音轨 id：${trackId}`);
    }
    const conflict = track.styles.find((style) => avoided.has(style.toLocaleLowerCase()));
    if (conflict !== undefined) {
      throw new ModelResponseError(
        "模型选择了战役明确避用的风格。",
        `音轨 ${trackId} 包含风格“${conflict}”。`
      );
    }
  }
}

function validateMinimumHold(
  decision: SoundtrackDecision,
  profile: CampaignProfile,
  currentState: PlaybackState,
  nowEpochMs: number
): void {
  if (
    decision.transition !== "crossfade" ||
    currentState.musicTrackId === null ||
    currentState.musicStartedAtEpochMs === null ||
    currentState.lastTension === null
  ) {
    return;
  }
  const elapsedSeconds = Math.max(
    0,
    (nowEpochMs - currentState.musicStartedAtEpochMs) / 1000
  );
  const tensionDelta = Math.abs(decision.scene.tension - currentState.lastTension);
  const explicitTurn = ["chase", "combat", "reveal"].includes(decision.scene.purpose);
  if (
    elapsedSeconds < profile.musicPolicy.minMusicHoldSeconds &&
    tensionDelta < profile.musicPolicy.meaningfulTensionDelta &&
    !explicitTurn
  ) {
    throw new ModelResponseError(
      "模型过早更换了主音乐。",
      `已播放 ${elapsedSeconds.toFixed(1)} 秒，紧张度变化 ${tensionDelta.toFixed(2)}；` +
        `要求至少 ${String(profile.musicPolicy.minMusicHoldSeconds)} 秒或变化达到 ` +
        `${String(profile.musicPolicy.meaningfulTensionDelta)}。`
    );
  }
}

function equalSets(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}

function previewText(value: string): string {
  const maximumLength = 300;
  return value.length <= maximumLength ? value : `${value.slice(0, maximumLength)}…`;
}
