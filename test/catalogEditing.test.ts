import assert from "node:assert/strict";
import test from "node:test";
import { createImportedTracks } from "../src/catalogEditing";
import { createMusicCatalog } from "./fixtures";

test("导入音频生成稳定唯一 ID、默认许可和角色建议", () => {
  const imported = createImportedTracks(
    [
      { file: "audio/Ambience/Cave Rain.ogg", sourceLabel: "本地录音" },
      { file: "audio/SFX/Door.wav", sourceLabel: "自制音效" }
    ],
    createMusicCatalog()
  );
  assert.equal(imported.length, 2);
  assert.equal(imported[0]?.role, "ambience");
  assert.equal(imported[0]?.loop, true);
  assert.equal(imported[1]?.role, "stinger");
  assert.equal(imported[1]?.loop, false);
  assert.deepEqual(imported[0]?.license.allowedUses, ["private_session"]);
  assert.notEqual(imported[0]?.id, imported[1]?.id);
});

test("导入时跳过目录中已经登记的文件", () => {
  const imported = createImportedTracks(
    [{ file: "audio/music/harbor.ogg", sourceLabel: "重复" }],
    createMusicCatalog()
  );
  assert.deepEqual(imported, []);
});
