import assert from "node:assert/strict";
import test from "node:test";
import {
  addTagsToTracks,
  buildTagVocabulary,
  normalizeTags,
  removeTagsFromTracks,
  renameTag
} from "../src/tagging";
import { createMusicCatalog } from "./fixtures";

test("标签按 NFKC、空白和大小写归一并稳定去重", () => {
  assert.deepEqual(normalizeTags([" Dungeon ", "dungeon", "Ｄｕｎｇｅｏｎ", "港  城"]), [
    "Dungeon",
    "港 城"
  ]);
});

test("批量标签只更新返回目录中的目标音轨", () => {
  const catalog = createMusicCatalog();
  const next = addTagsToTracks(catalog, ["music-harbor", "music-chase"], "locations", [" 地牢 "]);
  assert.equal(catalog.tracks[0]?.locations.includes("地牢"), false);
  assert.equal(next.tracks[0]?.locations.includes("地牢"), true);
  assert.equal(next.tracks[1]?.locations.includes("地牢"), true);
  const removed = removeTagsFromTracks(next, ["music-harbor"], "locations", ["地牢"]);
  assert.equal(removed.tracks[0]?.locations.includes("地牢"), false);
  assert.equal(removed.tracks[1]?.locations.includes("地牢"), true);
});

test("共享标签词汇统计使用次数并支持合并式重命名", () => {
  const catalog = addTagsToTracks(
    createMusicCatalog(),
    ["music-harbor", "music-chase"],
    "styles",
    ["Dungeon"]
  );
  const vocabulary = buildTagVocabulary(catalog, "styles");
  assert.equal(vocabulary.find((entry) => entry.key === "dungeon")?.usageCount, 2);
  const renamed = renameTag(catalog, "styles", "dungeon", "地牢氛围");
  assert.equal(renamed.tracks[0]?.styles.includes("地牢氛围"), true);
  assert.equal(renamed.tracks[1]?.styles.includes("地牢氛围"), true);
});
