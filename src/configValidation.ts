import {
  SCHEMA_VERSION,
  type CampaignProfile,
  type JsonValue,
  type MusicCatalog,
  type MusicPolicy,
  type MusicTrack,
  type PartyMember,
  type ScenePurpose,
  type TrackLicense,
  type TrackRole,
  type UsageContext
} from "./domain";
import { ConfigurationError } from "./errors";
import {
  requireArray,
  requireBoolean,
  requireInteger,
  requireLiteral,
  requireNullableString,
  requireNumberInRange,
  requireObject,
  requireString,
  requireStringArray
} from "./jsonValidation";
import { normalizeTags } from "./tagging";

const USAGE_CONTEXTS: readonly UsageContext[] = [
  "private_session",
  "noncommercial_stream",
  "commercial_stream"
];
const TRACK_ROLES: readonly TrackRole[] = ["music", "ambience", "stinger"];
const SCENE_PURPOSES: readonly ScenePurpose[] = [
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
];
export const AUDIO_EXTENSIONS: readonly string[] = ["mp3", "wav", "ogg", "m4a", "aac", "flac"];

export function validateCampaignProfile(value: JsonValue): CampaignProfile {
  const object = requireObject(value, "campaign");
  requireSchemaVersion(object.schemaVersion, "campaign.schemaVersion");

  const members = requireArray(object.members, "campaign.members").map((member, index) =>
    validatePartyMember(member, `campaign.members[${String(index)}]`)
  );
  if (members.length === 0) {
    throw new ConfigurationError("campaign.members 至少需要一名成员。", "请填写本团成员及角色定位。");
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    campaignName: requireString(object, "campaignName", "campaign"),
    gameSystem: requireString(object, "gameSystem", "campaign"),
    usageContext: requireLiteral(object.usageContext, USAGE_CONTEXTS, "campaign.usageContext"),
    partyGoal: requireString(object, "partyGoal", "campaign"),
    storyBackground: requireString(object, "storyBackground", "campaign"),
    currentArc: requireString(object, "currentArc", "campaign"),
    toneKeywords: requireStringArray(object, "toneKeywords", "campaign"),
    contentBoundaries: requireStringArray(object, "contentBoundaries", "campaign"),
    members,
    musicPolicy: validateMusicPolicy(object.musicPolicy, "campaign.musicPolicy")
  };
}

export function validateMusicCatalog(value: JsonValue): MusicCatalog {
  const object = requireObject(value, "catalog");
  requireSchemaVersion(object.schemaVersion, "catalog.schemaVersion");
  const tracks = requireArray(object.tracks, "catalog.tracks").map((track, index) =>
    validateMusicTrack(track, `catalog.tracks[${String(index)}]`)
  );
  assertUniqueTrackIds(tracks);
  return { schemaVersion: SCHEMA_VERSION, tracks };
}

export function filterEligibleTracks(
  catalog: MusicCatalog,
  usageContext: UsageContext
): MusicCatalog {
  return {
    schemaVersion: SCHEMA_VERSION,
    tracks: catalog.tracks.filter((track) => track.license.allowedUses.includes(usageContext))
  };
}

function validatePartyMember(value: JsonValue, path: string): PartyMember {
  const object = requireObject(value, path);
  return {
    name: requireString(object, "name", path),
    role: requireString(object, "role", path),
    traits: requireStringArray(object, "traits", path),
    relationships: requireStringArray(object, "relationships", path)
  };
}

function validateMusicPolicy(value: JsonValue | undefined, path: string): MusicPolicy {
  if (value === undefined) {
    throw new ConfigurationError(`${path} 缺失。`, "需要明确连续性、音量与静音规则。");
  }
  const object = requireObject(value, path);
  return {
    minMusicHoldSeconds: requireNumberInRange(object, "minMusicHoldSeconds", path, 0, 3600),
    meaningfulTensionDelta: requireNumberInRange(object, "meaningfulTensionDelta", path, 0, 1),
    dialogueVolumeCeiling: requireNumberInRange(object, "dialogueVolumeCeiling", path, 0, 1),
    allowSilence: requireBoolean(object, "allowSilence", path),
    avoidVocalsDuringDialogue: requireBoolean(object, "avoidVocalsDuringDialogue", path),
    preferredStyles: requireStringArray(object, "preferredStyles", path),
    avoidedStyles: requireStringArray(object, "avoidedStyles", path)
  };
}

function validateMusicTrack(value: JsonValue, path: string): MusicTrack {
  const object = requireObject(value, path);
  const file = validateRelativeAudioPath(requireString(object, "file", path), `${path}.file`);
  const role = requireLiteral(object.role, TRACK_ROLES, `${path}.role`);
  const loop = requireBoolean(object, "loop", path);
  if (role === "stinger" && loop) {
    throw new ConfigurationError(
      `${path}.loop 与 role 不一致。`,
      "一次性音效 stinger 必须 loop=false。"
    );
  }
  const purposes = requireArray(object.purposes, `${path}.purposes`).map((purpose, index) =>
    requireLiteral(purpose, SCENE_PURPOSES, `${path}.purposes[${String(index)}]`)
  );
  return {
    id: requireString(object, "id", path),
    title: requireString(object, "title", path),
    file,
    role,
    moods: normalizeTags(requireStringArray(object, "moods", path)),
    locations: normalizeTags(requireStringArray(object, "locations", path)),
    purposes: [...new Set(purposes)],
    styles: normalizeTags(requireStringArray(object, "styles", path)),
    energy: requireNumberInRange(object, "energy", path, 0, 1),
    tension: requireNumberInRange(object, "tension", path, 0, 1),
    vocals: requireBoolean(object, "vocals", path),
    loop,
    notes: requireString(object, "notes", path),
    license: validateTrackLicense(object.license, `${path}.license`)
  };
}

function validateTrackLicense(value: JsonValue | undefined, path: string): TrackLicense {
  if (value === undefined) {
    throw new ConfigurationError(`${path} 缺失。`, "每首音轨必须声明来源和允许使用范围。");
  }
  const object = requireObject(value, path);
  const allowedUses = requireArray(object.allowedUses, `${path}.allowedUses`).map((usage, index) =>
    requireLiteral(usage, USAGE_CONTEXTS, `${path}.allowedUses[${String(index)}]`)
  );
  if (allowedUses.length === 0) {
    throw new ConfigurationError(`${path}.allowedUses 不能为空。`, "至少声明 private_session。" );
  }
  const attributionRequired = requireBoolean(object, "attributionRequired", path);
  const attributionText = requireNullableString(object, "attributionText", path);
  if (attributionRequired && attributionText === null) {
    throw new ConfigurationError(
      `${path}.attributionText 在需要署名时不能为 null。`,
      "填写发布或直播时应展示的署名文本。"
    );
  }
  return {
    source: requireString(object, "source", path),
    allowedUses: [...new Set(allowedUses)],
    attributionRequired,
    attributionText
  };
}

function requireSchemaVersion(value: JsonValue | undefined, path: string): void {
  const object = { schemaVersion: value ?? null };
  const version = requireInteger(object, "schemaVersion", path.replace(/\.schemaVersion$/, ""));
  if (version !== SCHEMA_VERSION) {
    throw new ConfigurationError(`${path} 不受支持。`, `期望 ${String(SCHEMA_VERSION)}，实际 ${String(version)}。`);
  }
}

function validateRelativeAudioPath(file: string, path: string): string {
  if (file.startsWith("/") || /^[A-Za-z]:[\\/]/.test(file)) {
    throw new ConfigurationError(`${path} 必须是工作区相对路径。`, `实际值：${file}`);
  }
  const segments = file.replaceAll("\\", "/").split("/");
  if (segments.some((segment) => segment === ".." || segment.length === 0)) {
    throw new ConfigurationError(`${path} 不能包含空目录或 ..。`, `实际值：${file}`);
  }
  const extension = segments.at(-1)?.split(".").at(-1)?.toLowerCase();
  if (extension === undefined || !AUDIO_EXTENSIONS.includes(extension)) {
    throw new ConfigurationError(
      `${path} 的音频格式不受支持。`,
      `允许：${AUDIO_EXTENSIONS.join(", ")}；实际值：${file}`
    );
  }
  return segments.join("/");
}

function assertUniqueTrackIds(tracks: readonly MusicTrack[]): void {
  const seen = new Set<string>();
  for (const track of tracks) {
    if (seen.has(track.id)) {
      throw new ConfigurationError("catalog.tracks 包含重复 id。", `重复 id：${track.id}`);
    }
    seen.add(track.id);
  }
}
