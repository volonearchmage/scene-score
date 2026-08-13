import { SCHEMA_VERSION, type CampaignProfile, type MusicCatalog } from "./domain";

export const CAMPAIGN_TEMPLATE: CampaignProfile = {
  schemaVersion: SCHEMA_VERSION,
  campaignName: "请填写战役名称",
  gameSystem: "D&D 5e",
  usageContext: "private_session",
  partyGoal: "找到失落的星图，并阻止灰烬教团唤醒地下古龙。",
  storyBackground:
    "王国边境连续出现异常极光。玩家从被焚毁的观测站取得半张星图，发现灾难与百年前封印有关。",
  currentArc: "队伍正潜入被教团控制的港城，寻找另一半星图。",
  toneKeywords: ["克制奇幻", "潮湿港城", "缓慢积累的不安"],
  contentBoundaries: ["不描写针对儿童的暴力", "避免突发高频尖叫音效"],
  members: [
    {
      name: "艾琳",
      role: "圣武士，队伍前排与道德核心",
      traits: ["保护欲强", "不信任教团"],
      relationships: ["欠游荡者洛恩一次救命之恩"]
    },
    {
      name: "洛恩",
      role: "游荡者，侦查与地下关系",
      traits: ["谨慎", "用玩笑掩饰焦虑"],
      relationships: ["曾在港城走私集团工作"]
    }
  ],
  musicPolicy: {
    minMusicHoldSeconds: 120,
    meaningfulTensionDelta: 0.25,
    dialogueVolumeCeiling: 0.28,
    allowSilence: true,
    avoidVocalsDuringDialogue: true,
    preferredStyles: ["低调管弦", "暗色氛围", "原声器乐"],
    avoidedStyles: ["现代流行鼓点", "人声主唱"]
  }
};

export const EMPTY_CATALOG_TEMPLATE: MusicCatalog = {
  schemaVersion: SCHEMA_VERSION,
  tracks: []
};

export function serializeTemplate(value: CampaignProfile | MusicCatalog): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
}
