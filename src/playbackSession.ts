import type {
  MixerSnapshot,
  PlaybackState,
  SoundtrackDecision
} from "./domain";

export function applyMixerLocks(
  decision: SoundtrackDecision,
  snapshot: MixerSnapshot,
  currentState: PlaybackState
): SoundtrackDecision {
  const musicTrackId = snapshot.music?.locked === true ? snapshot.music.trackId : decision.musicTrackId;
  const lockedAmbienceIds = snapshot.ambience
    .filter((track) => track.locked)
    .map((track) => track.trackId);
  const ambienceTrackIds = [
    ...lockedAmbienceIds,
    ...decision.ambienceTrackIds.filter((trackId) => !lockedAmbienceIds.includes(trackId))
  ];
  const sameMusic = musicTrackId === currentState.musicTrackId;
  const sameAmbience = equalSets(ambienceTrackIds, currentState.ambienceTrackIds);
  const transition =
    musicTrackId === null && ambienceTrackIds.length === 0 && decision.stingerTrackId === null
      ? "silence"
      : !sameMusic
        ? "crossfade"
        : !sameAmbience || decision.stingerTrackId !== null
          ? "layer"
          : "keep";
  return { ...decision, musicTrackId, ambienceTrackIds, transition };
}

export function playbackStateFromSnapshot(
  snapshot: MixerSnapshot,
  previous: PlaybackState,
  decision: SoundtrackDecision | null
): PlaybackState {
  return {
    musicTrackId: snapshot.music?.trackId ?? null,
    ambienceTrackIds: snapshot.ambience.map((track) => track.trackId),
    musicStartedAtEpochMs: snapshot.music?.startedAtEpochMs ?? null,
    lastTension: decision?.scene.tension ?? previous.lastTension,
    lastSceneSummary:
      decision === null
        ? previous.lastSceneSummary
        : `${decision.scene.location}｜${decision.scene.mood}｜${decision.scene.purpose}`
  };
}

export function isSuggestionApplicable(
  expectedSuggestionId: string,
  expectedBaseRevision: number,
  receivedSuggestionId: string,
  receivedBaseRevision: number,
  currentRevision: number
): boolean {
  return (
    expectedSuggestionId === receivedSuggestionId &&
    expectedBaseRevision === receivedBaseRevision &&
    expectedBaseRevision === currentRevision
  );
}

function equalSets(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}
