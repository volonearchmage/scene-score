import assert from "node:assert/strict";
import test from "node:test";
import {
  filterEligibleTracks,
  validateCampaignProfile,
  validateMusicCatalog
} from "../src/configValidation";
import type { JsonObject, JsonValue } from "../src/domain";
import { ConfigurationError } from "../src/errors";
import { createCampaignProfile, createMusicCatalog } from "./fixtures";

test("配置经过运行时校验后保留强类型字段", () => {
  const campaign = validateCampaignProfile(toJsonValue(createCampaignProfile()));
  const catalog = validateMusicCatalog(toJsonValue(createMusicCatalog()));
  assert.equal(campaign.members[0]?.name, "艾琳");
  assert.equal(catalog.tracks.length, 4);
});

test("目录会按当前使用场景排除没有授权的音轨", () => {
  const catalog = createMusicCatalog();
  const eligible = filterEligibleTracks(catalog, "noncommercial_stream");
  assert.deepEqual(
    eligible.tracks.map((track) => track.id),
    ["music-harbor", "ambience-rain"]
  );
});

test("需要署名却没有署名文本时明确拒绝目录", () => {
  const catalog = requireTestObject(toJsonValue(createMusicCatalog()), "测试目录");
  const tracks = requireTestArray(catalog.tracks, "测试音轨");
  const firstTrack = requireTestObject(tracks[0], "第一首测试音轨");
  const license = requireTestObject(firstTrack.license, "测试许可");
  const invalid = {
    ...catalog,
    tracks: [
      {
        ...firstTrack,
        license: { ...license, attributionRequired: true, attributionText: null }
      },
      ...tracks.slice(1)
    ]
  };
  assert.throws(() => validateMusicCatalog(invalid), ConfigurationError);
});

test("循环规则与音轨角色矛盾时拒绝目录", () => {
  const catalog = requireTestObject(toJsonValue(createMusicCatalog()), "测试目录");
  const tracks = requireTestArray(catalog.tracks, "测试音轨");
  const stinger = requireTestObject(tracks[3], "一次性音效测试音轨");
  const invalid = {
    ...catalog,
    tracks: [...tracks.slice(0, 3), { ...stinger, loop: true }]
  };
  assert.throws(() => validateMusicCatalog(invalid), /loop 与 role 不一致/);
});

function toJsonValue(value: object): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function requireTestObject(value: JsonValue | undefined, label: string): JsonObject {
  if (value === undefined || value === null || Array.isArray(value) || typeof value !== "object") {
    throw new TypeError(`${label}必须是对象。`);
  }
  return value as JsonObject;
}

function requireTestArray(value: JsonValue | undefined, label: string): readonly JsonValue[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(`${label}必须是非空数组。`);
  }
  return value;
}
