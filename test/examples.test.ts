import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { validateCampaignProfile, validateMusicCatalog } from "../src/configValidation";
import { parseJsonText } from "../src/jsonValidation";

test("随项目提供的两个示例符合当前配置协议", () => {
  const campaignText = readFileSync("examples/campaign.json", "utf8");
  const catalogText = readFileSync("examples/music-catalog.json", "utf8");
  const campaign = validateCampaignProfile(parseJsonText(campaignText, "examples/campaign.json"));
  const catalog = validateMusicCatalog(parseJsonText(catalogText, "examples/music-catalog.json"));
  assert.equal(campaign.campaignName, "灰烬星图");
  assert.equal(catalog.tracks.length, 4);
});
