import { createHash } from "node:crypto";
import type { MusicCatalog, MusicTrack, TrackRole } from "./domain";

export interface ImportedAudioFile {
  readonly file: string;
  readonly sourceLabel: string;
}

export function createImportedTracks(
  files: readonly ImportedAudioFile[],
  catalog: MusicCatalog
): readonly MusicTrack[] {
  const usedIds = new Set(catalog.tracks.map((track) => track.id));
  const knownFiles = new Set(catalog.tracks.map((track) => track.file));
  return files
    .filter((file) => !knownFiles.has(file.file))
    .map((file) => createImportedTrack(file, usedIds));
}

function createImportedTrack(
  imported: ImportedAudioFile,
  usedIds: Set<string>
): MusicTrack {
  const title = fileStem(imported.file);
  const role = inferRole(imported.file);
  const id = createUniqueId(title, imported.file, usedIds);
  usedIds.add(id);
  return {
    id,
    title,
    file: imported.file,
    role,
    moods: [],
    locations: [],
    purposes: ["other"],
    styles: [],
    energy: 0.5,
    tension: 0.5,
    vocals: false,
    loop: role !== "stinger",
    notes: "用户导入，等待补充说明。",
    license: {
      source: imported.sourceLabel,
      allowedUses: ["private_session"],
      attributionRequired: false,
      attributionText: null
    }
  };
}

function inferRole(file: string): TrackRole {
  const key = file.normalize("NFKC").toLocaleLowerCase();
  if (/\b(ambience|ambient)\b|环境/.test(key)) {
    return "ambience";
  }
  if (/\b(stinger|sfx|effect|effects)\b|音效/.test(key)) {
    return "stinger";
  }
  return "music";
}

function createUniqueId(title: string, file: string, usedIds: ReadonlySet<string>): string {
  const slug = title
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replaceAll(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replaceAll(/^-+|-+$/g, "") || "audio";
  const digest = createHash("sha256").update(file).digest("hex").slice(0, 8);
  const base = `${slug}-${digest}`;
  if (!usedIds.has(base)) {
    return base;
  }
  let suffix = 2;
  while (usedIds.has(`${base}-${String(suffix)}`)) {
    suffix += 1;
  }
  return `${base}-${String(suffix)}`;
}

function fileStem(file: string): string {
  const name = file.split("/").at(-1) ?? file;
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).trim() || "未命名音频";
}
