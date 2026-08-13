import assert from "node:assert/strict";
import test from "node:test";
import { parseSoundtrackDecision } from "../src/decision";
import { ModelResponseError } from "../src/errors";
import {
  createCampaignProfile,
  createCrossfadeDecision,
  createMusicCatalog,
  createPlaybackState
} from "./fixtures";

test("接受目录内角色匹配且语义一致的转场", () => {
  const expected = createCrossfadeDecision();
  const actual = parseSoundtrackDecision(
    JSON.stringify(expected),
    createCampaignProfile(),
    createMusicCatalog(),
    createPlaybackState(),
    61_000
  );
  assert.deepEqual(actual, expected);
});

test("拒绝模型编造的音轨 id", () => {
  const invalid = { ...createCrossfadeDecision(), musicTrackId: "music-invented" };
  assert.throws(
    () =>
      parseSoundtrackDecision(
        JSON.stringify(invalid),
        createCampaignProfile(),
        createMusicCatalog(),
        createPlaybackState(),
        61_000
      ),
    (error: unknown) =>
      error instanceof ModelResponseError && error.details.includes("music-invented")
  );
});

test("拒绝用 keep 偷偷更换音乐", () => {
  const invalid = { ...createCrossfadeDecision(), transition: "keep" };
  assert.throws(
    () =>
      parseSoundtrackDecision(
        JSON.stringify(invalid),
        createCampaignProfile(),
        createMusicCatalog(),
        createPlaybackState(),
        61_000
      ),
    /keep 决策改变了/
  );
});

test("拒绝高对白场景超过战役音量上限", () => {
  const base = createCrossfadeDecision();
  const invalid = {
    ...base,
    scene: { ...base.scene, dialoguePriority: "high" },
    musicVolume: 0.8
  };
  assert.throws(
    () =>
      parseSoundtrackDecision(
        JSON.stringify(invalid),
        createCampaignProfile(),
        createMusicCatalog(),
        createPlaybackState(),
        61_000
      ),
    /音乐音量超过上限/
  );
});

test("拒绝 JSON 代码围栏，避免宽松提取掩盖模型错误", () => {
  const response = `\`\`\`json\n${JSON.stringify(createCrossfadeDecision())}\n\`\`\``;
  assert.throws(
    () =>
      parseSoundtrackDecision(
        response,
        createCampaignProfile(),
        createMusicCatalog(),
        createPlaybackState(),
        61_000
      ),
    /单个 JSON 对象/
  );
});

test("短时间、低变化、非明确转折时拒绝换主音乐", () => {
  const base = createCrossfadeDecision();
  const invalid = {
    ...base,
    scene: { ...base.scene, purpose: "social", tension: 0.5 }
  };
  assert.throws(
    () =>
      parseSoundtrackDecision(
        JSON.stringify(invalid),
        createCampaignProfile(),
        createMusicCatalog(),
        createPlaybackState(),
        61_000
      ),
    /过早更换了主音乐/
  );
});

test("拒绝选择战役明确避用的音轨风格", () => {
  const profile = createCampaignProfile();
  const invalidProfile = {
    ...profile,
    musicPolicy: { ...profile.musicPolicy, avoidedStyles: ["弦乐节奏"] }
  };
  assert.throws(
    () =>
      parseSoundtrackDecision(
        JSON.stringify(createCrossfadeDecision()),
        invalidProfile,
        createMusicCatalog(),
        createPlaybackState(),
        61_000
      ),
    /明确避用的风格/
  );
});
