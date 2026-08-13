import type {
  CampaignProfile,
  MusicCatalog,
  MusicTrack,
  PlaybackState,
  SoundtrackDecision
} from "./domain";

const MAX_OPTIONS = 3;

export function createSuggestionOptions(
  primary: SoundtrackDecision,
  catalog: MusicCatalog,
  profile: CampaignProfile,
  currentState: PlaybackState
): readonly SoundtrackDecision[] {
  const alternatives = createAlternatives(primary, catalog, profile, currentState);
  return [primary, ...alternatives].slice(0, MAX_OPTIONS);
}

function createAlternatives(
  primary: SoundtrackDecision,
  catalog: MusicCatalog,
  profile: CampaignProfile,
  currentState: PlaybackState
): readonly SoundtrackDecision[] {
  if (primary.transition === "crossfade" && primary.musicTrackId !== null) {
    const reference = requireTrack(catalog, primary.musicTrackId);
    return rankAlternatives(reference, "music", primary, catalog, profile)
      .filter((track) => track.id !== currentState.musicTrackId)
      .map((track) => ({ ...primary, musicTrackId: track.id }));
  }
  if (primary.stingerTrackId !== null) {
    const reference = requireTrack(catalog, primary.stingerTrackId);
    return rankAlternatives(reference, "stinger", primary, catalog, profile).map((track) => ({
      ...primary,
      stingerTrackId: track.id
    }));
  }
  const replacedAmbience = findReplaceableAmbience(primary, currentState);
  if (replacedAmbience === null) {
    return [];
  }
  const reference = requireTrack(catalog, replacedAmbience);
  return rankAlternatives(reference, "ambience", primary, catalog, profile).map((track) => ({
    ...primary,
    ambienceTrackIds: primary.ambienceTrackIds.map((trackId) =>
      trackId === replacedAmbience ? track.id : trackId
    )
  }));
}

function findReplaceableAmbience(
  decision: SoundtrackDecision,
  currentState: PlaybackState
): string | null {
  return (
    decision.ambienceTrackIds.find((trackId) => !currentState.ambienceTrackIds.includes(trackId)) ??
    null
  );
}

function rankAlternatives(
  reference: MusicTrack,
  role: MusicTrack["role"],
  decision: SoundtrackDecision,
  catalog: MusicCatalog,
  profile: CampaignProfile
): readonly MusicTrack[] {
  const avoidedStyles = new Set(profile.musicPolicy.avoidedStyles.map(normalizeComparable));
  return catalog.tracks
    .filter((track) => track.role === role && track.id !== reference.id)
    .filter((track) => !track.styles.some((style) => avoidedStyles.has(normalizeComparable(style))))
    .filter(
      (track) =>
        decision.scene.dialoguePriority !== "high" ||
        !profile.musicPolicy.avoidVocalsDuringDialogue ||
        !track.vocals
    )
    .map((track) => ({ track, score: scoreTrack(track, reference, decision) }))
    .sort((left, right) => right.score - left.score || left.track.id.localeCompare(right.track.id))
    .map(({ track }) => track);
}

function scoreTrack(
  track: MusicTrack,
  reference: MusicTrack,
  decision: SoundtrackDecision
): number {
  return (
    overlapScore(track.purposes, [decision.scene.purpose], 30) +
    overlapScore(track.moods, reference.moods, 20) +
    overlapScore(track.locations, reference.locations, 15) +
    overlapScore(track.styles, reference.styles, 10) +
    (1 - Math.abs(track.energy - reference.energy)) * 12 +
    (1 - Math.abs(track.tension - decision.scene.tension)) * 13
  );
}

function overlapScore(
  left: readonly string[],
  right: readonly string[],
  maximum: number
): number {
  const rightKeys = new Set(right.map(normalizeComparable));
  const matches = left.filter((value) => rightKeys.has(normalizeComparable(value))).length;
  return rightKeys.size === 0 ? 0 : (matches / rightKeys.size) * maximum;
}

function normalizeComparable(value: string): string {
  return value.normalize("NFKC").trim().toLocaleLowerCase();
}

function requireTrack(catalog: MusicCatalog, trackId: string): MusicTrack {
  const track = catalog.tracks.find((candidate) => candidate.id === trackId);
  if (track === undefined) {
    throw new RangeError(`无法为不存在的音轨 ${trackId} 生成备选。`);
  }
  return track;
}
