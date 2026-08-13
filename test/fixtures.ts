import {
  SCHEMA_VERSION,
  type CampaignProfile,
  type MusicCatalog,
  type PlaybackState,
  type SoundtrackDecision
} from "../src/domain";

export function createCampaignProfile(): CampaignProfile {
  return {
    schemaVersion: SCHEMA_VERSION,
    campaignName: "灰烬星图",
    gameSystem: "D&D 5e",
    usageContext: "private_session",
    partyGoal: "阻止灰烬教团唤醒古龙",
    storyBackground: "队伍在极光下寻找失落星图。",
    currentArc: "潜入港城仓库。",
    toneKeywords: ["克制", "潮湿"],
    contentBoundaries: ["避免尖叫"],
    members: [
      {
        name: "艾琳",
        role: "圣武士",
        traits: ["保护欲强"],
        relationships: ["信任洛恩"]
      }
    ],
    musicPolicy: {
      minMusicHoldSeconds: 120,
      meaningfulTensionDelta: 0.25,
      dialogueVolumeCeiling: 0.3,
      allowSilence: true,
      avoidVocalsDuringDialogue: true,
      preferredStyles: ["低调管弦"],
      avoidedStyles: ["流行人声"]
    }
  };
}

export function createMusicCatalog(): MusicCatalog {
  return {
    schemaVersion: SCHEMA_VERSION,
    tracks: [
      {
        id: "music-harbor",
        title: "雾港",
        file: "audio/music/harbor.ogg",
        role: "music",
        moods: ["不安"],
        locations: ["港城"],
        purposes: ["exploration", "social"],
        styles: ["暗色氛围"],
        energy: 0.3,
        tension: 0.4,
        vocals: false,
        loop: true,
        notes: "适合低对白探索",
        license: {
          source: "self-created",
          allowedUses: ["private_session", "noncommercial_stream"],
          attributionRequired: false,
          attributionText: null
        }
      },
      {
        id: "music-chase",
        title: "屋脊追逐",
        file: "audio/music/chase.ogg",
        role: "music",
        moods: ["紧张"],
        locations: ["城市"],
        purposes: ["chase", "combat"],
        styles: ["弦乐节奏"],
        energy: 0.9,
        tension: 0.85,
        vocals: false,
        loop: true,
        notes: "明确追逐时使用",
        license: {
          source: "self-created",
          allowedUses: ["private_session"],
          attributionRequired: false,
          attributionText: null
        }
      },
      {
        id: "ambience-rain",
        title: "港城雨声",
        file: "audio/ambience/rain.ogg",
        role: "ambience",
        moods: ["潮湿"],
        locations: ["港城"],
        purposes: ["exploration", "social", "chase"],
        styles: ["自然环境"],
        energy: 0.1,
        tension: 0.2,
        vocals: false,
        loop: true,
        notes: "可跨场景保留",
        license: {
          source: "CC0 library",
          allowedUses: ["private_session", "noncommercial_stream", "commercial_stream"],
          attributionRequired: false,
          attributionText: null
        }
      },
      {
        id: "stinger-door",
        title: "铁门开启",
        file: "audio/stinger/door.wav",
        role: "stinger",
        moods: ["揭示"],
        locations: ["地牢"],
        purposes: ["reveal"],
        styles: ["音效"],
        energy: 0.5,
        tension: 0.6,
        vocals: false,
        loop: false,
        notes: "一次性转折音效",
        license: {
          source: "self-recorded",
          allowedUses: ["private_session"],
          attributionRequired: false,
          attributionText: null
        }
      }
    ]
  };
}

export function createPlaybackState(): PlaybackState {
  return {
    musicTrackId: "music-harbor",
    ambienceTrackIds: ["ambience-rain"],
    musicStartedAtEpochMs: 1_000,
    lastTension: 0.4,
    lastSceneSummary: "港城｜不安｜exploration"
  };
}

export function createCrossfadeDecision(): SoundtrackDecision {
  return {
    schemaVersion: SCHEMA_VERSION,
    scene: {
      location: "港城屋顶",
      mood: "紧张",
      purpose: "chase",
      tension: 0.85,
      pace: "fast",
      dialoguePriority: "low"
    },
    transition: "crossfade",
    musicTrackId: "music-chase",
    ambienceTrackIds: ["ambience-rain"],
    stingerTrackId: null,
    fadeSeconds: 3,
    musicVolume: 0.72,
    ambienceVolume: 0.25,
    stingerVolume: 0.6,
    reason: "追逐已经开始，保留雨声并切入更高能量的音乐。"
  };
}
