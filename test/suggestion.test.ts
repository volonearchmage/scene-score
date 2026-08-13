import assert from "node:assert/strict";
import test from "node:test";
import { createSuggestionOptions } from "../src/suggestion";
import {
  createCampaignProfile,
  createCrossfadeDecision,
  createMusicCatalog,
  createPlaybackState
} from "./fixtures";

test("Agent 首选之外生成确定性本地备选且保留合法转场", () => {
  const catalog = createMusicCatalog();
  const extra = {
    ...catalog.tracks[1]!,
    id: "music-chase-second",
    title: "第二追逐主题",
    file: "audio/music/chase-second.ogg"
  };
  const options = createSuggestionOptions(
    createCrossfadeDecision(),
    { ...catalog, tracks: [...catalog.tracks, extra] },
    createCampaignProfile(),
    createPlaybackState()
  );
  assert.equal(options[0]?.musicTrackId, "music-chase");
  assert.equal(options[1]?.musicTrackId, "music-chase-second");
  assert.equal(options[1]?.transition, "crossfade");
});

test("保持当前的建议不虚构换曲备选", () => {
  const decision = {
    ...createCrossfadeDecision(),
    transition: "keep" as const,
    musicTrackId: "music-harbor",
    ambienceTrackIds: ["ambience-rain"],
    stingerTrackId: null
  };
  const options = createSuggestionOptions(
    decision,
    createMusicCatalog(),
    createCampaignProfile(),
    createPlaybackState()
  );
  assert.deepEqual(options, [decision]);
});
