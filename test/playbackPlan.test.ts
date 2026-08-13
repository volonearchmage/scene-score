import assert from "node:assert/strict";
import test from "node:test";
import { createPlaybackPlan, derivePlaybackState } from "../src/playbackPlan";
import { createCrossfadeDecision, createPlaybackState } from "./fixtures";

test("转场计划保留雨声、切换音乐并更新环境音音量", () => {
  const commands = createPlaybackPlan(createPlaybackState(), createCrossfadeDecision());
  assert.deepEqual(commands, [
    {
      type: "crossfade_music",
      fromTrackId: "music-harbor",
      toTrackId: "music-chase",
      fadeSeconds: 3,
      targetVolume: 0.72
    },
    {
      type: "set_ambience_volume",
      trackId: "ambience-rain",
      targetVolume: 0.25
    }
  ]);
});

test("新音乐开始时重置播放计时并复制数组", () => {
  const decision = createCrossfadeDecision();
  const next = derivePlaybackState(createPlaybackState(), decision, 9_000);
  assert.equal(next.musicStartedAtEpochMs, 9_000);
  assert.equal(next.lastTension, 0.85);
  assert.notEqual(next.ambienceTrackIds, decision.ambienceTrackIds);
});

test("一次性音效使用模型决定的安全音量而不是固定满音量", () => {
  const base = createCrossfadeDecision();
  const decision = {
    ...base,
    transition: "layer" as const,
    musicTrackId: "music-harbor",
    stingerTrackId: "stinger-door",
    stingerVolume: 0.42
  };
  const commands = createPlaybackPlan(createPlaybackState(), decision);
  assert.deepEqual(commands.at(-1), {
    type: "play_stinger",
    trackId: "stinger-door",
    targetVolume: 0.42
  });
});
