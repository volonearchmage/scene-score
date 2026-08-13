import assert from "node:assert/strict";
import test from "node:test";
import { extractNarrative } from "../src/narrative";

test("有选区时只返回选中的剧情", () => {
  const text = "前文。\n\n仓库门缓缓打开。\n\n后文。";
  const start = text.indexOf("仓库");
  const end = start + "仓库门缓缓打开。".length;
  assert.equal(extractNarrative(text, start, end, end), "仓库门缓缓打开。");
});

test("无选区时返回光标所在 Markdown 段落", () => {
  const text = "前文。\n\n雨水沿着仓库铁门流下。\n玩家听见里面传来脚步。\n\n后文。";
  const cursor = text.indexOf("铁门");
  assert.equal(
    extractNarrative(text, cursor, cursor, cursor),
    "雨水沿着仓库铁门流下。\n玩家听见里面传来脚步。"
  );
});
