import assert from "node:assert/strict";
import test from "node:test";
import type { MixerSnapshot } from "../src/domain";
import {
  applyMixerLocks,
  isSuggestionApplicable,
  playbackStateFromSnapshot
} from "../src/playbackSession";
import { createCrossfadeDecision, createPlaybackState } from "./fixtures";

function createSnapshot(): MixerSnapshot {
  return {
    revision: 4,
    music: {
      trackId: "music-harbor",
      role: "music",
      volume: 0.3,
      paused: false,
      locked: true,
      startedAtEpochMs: 12_000
    },
    ambience: [
      {
        trackId: "ambience-rain",
        role: "ambience",
        volume: 0.2,
        paused: false,
        locked: true,
        startedAtEpochMs: 12_000
      }
    ],
    masterVolume: 0.8,
    lastStingerTrackId: null
  };
}

test("锁定的音乐和环境音覆盖 Agent 的替换建议", () => {
  const decision = { ...createCrossfadeDecision(), ambienceTrackIds: [] };
  const resolved = applyMixerLocks(decision, createSnapshot(), createPlaybackState());
  assert.equal(resolved.musicTrackId, "music-harbor");
  assert.deepEqual(resolved.ambienceTrackIds, ["ambience-rain"]);
  assert.equal(resolved.transition, "keep");
});

test("扩展播放状态以 mixer 真实快照为准而不是预测目标", () => {
  const snapshot = createSnapshot();
  const next = playbackStateFromSnapshot(snapshot, createPlaybackState(), createCrossfadeDecision());
  assert.equal(next.musicTrackId, "music-harbor");
  assert.equal(next.musicStartedAtEpochMs, 12_000);
  assert.deepEqual(next.ambienceTrackIds, ["ambience-rain"]);
  assert.equal(next.lastTension, 0.85);
});

test("建议 ID、基准版本和当前版本必须同时匹配", () => {
  assert.equal(isSuggestionApplicable("s-1", 4, "s-1", 4, 4), true);
  assert.equal(isSuggestionApplicable("s-1", 4, "s-2", 4, 4), false);
  assert.equal(isSuggestionApplicable("s-1", 4, "s-1", 3, 4), false);
  assert.equal(isSuggestionApplicable("s-1", 4, "s-1", 4, 5), false);
});
