import type { MusicCatalog, MusicTrack } from "./domain";

export type EditableTagField = "moods" | "locations" | "styles";

export interface TagVocabularyEntry {
  readonly key: string;
  readonly label: string;
  readonly usageCount: number;
}

export function normalizeTag(value: string): string {
  return value.normalize("NFKC").trim().replaceAll(/\s+/g, " ");
}

export function tagKey(value: string): string {
  return normalizeTag(value).toLocaleLowerCase();
}

export function normalizeTags(values: readonly string[]): readonly string[] {
  const labels = new Map<string, string>();
  for (const value of values) {
    const label = normalizeTag(value);
    if (label.length === 0) {
      continue;
    }
    const key = tagKey(label);
    if (!labels.has(key)) {
      labels.set(key, label);
    }
  }
  return [...labels.values()];
}

export function buildTagVocabulary(
  catalog: MusicCatalog,
  field: EditableTagField
): readonly TagVocabularyEntry[] {
  const entries = new Map<string, { readonly label: string; count: number }>();
  for (const track of catalog.tracks) {
    for (const label of normalizeTags(track[field])) {
      const key = tagKey(label);
      const existing = entries.get(key);
      if (existing === undefined) {
        entries.set(key, { label, count: 1 });
      } else {
        existing.count += 1;
      }
    }
  }
  return [...entries.entries()]
    .map(([key, value]) => ({ key, label: value.label, usageCount: value.count }))
    .sort((left, right) => right.usageCount - left.usageCount || left.label.localeCompare(right.label));
}

export function addTagsToTracks(
  catalog: MusicCatalog,
  trackIds: readonly string[],
  field: EditableTagField,
  values: readonly string[]
): MusicCatalog {
  const selected = new Set(trackIds);
  const additions = normalizeTags(values);
  return updateTracks(catalog, selected, (track) => ({
    ...track,
    [field]: normalizeTags([...track[field], ...additions])
  }));
}

export function removeTagsFromTracks(
  catalog: MusicCatalog,
  trackIds: readonly string[],
  field: EditableTagField,
  values: readonly string[]
): MusicCatalog {
  const selected = new Set(trackIds);
  const removals = new Set(values.map(tagKey));
  return updateTracks(catalog, selected, (track) => ({
    ...track,
    [field]: track[field].filter((value) => !removals.has(tagKey(value)))
  }));
}

export function renameTag(
  catalog: MusicCatalog,
  field: EditableTagField,
  from: string,
  to: string
): MusicCatalog {
  const fromKey = tagKey(from);
  const replacement = normalizeTag(to);
  if (fromKey.length === 0 || replacement.length === 0) {
    throw new RangeError("标签重命名需要非空的原标签和新标签。");
  }
  return {
    ...catalog,
    tracks: catalog.tracks.map((track) => ({
      ...track,
      [field]: normalizeTags(
        track[field].map((value) => (tagKey(value) === fromKey ? replacement : value))
      )
    }))
  };
}

function updateTracks(
  catalog: MusicCatalog,
  selected: ReadonlySet<string>,
  update: (track: MusicTrack) => MusicTrack
): MusicCatalog {
  const known = new Set(catalog.tracks.map((track) => track.id));
  const missing = [...selected].filter((trackId) => !known.has(trackId));
  if (missing.length > 0) {
    throw new RangeError(`批量标签包含未知音轨：${missing.join(", ")}。`);
  }
  return {
    ...catalog,
    tracks: catalog.tracks.map((track) => (selected.has(track.id) ? update(track) : track))
  };
}
