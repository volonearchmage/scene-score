import { randomUUID } from "node:crypto";
import * as vscode from "vscode";
import {
  filterEligibleTracks,
  validateCampaignProfile,
  validateMusicCatalog
} from "./configValidation";
import type { CampaignProfile, MusicCatalog } from "./domain";
import { SceneScoreError } from "./errors";
import { parseJsonText } from "./jsonValidation";
import {
  CAMPAIGN_TEMPLATE,
  EMPTY_CATALOG_TEMPLATE,
  serializeTemplate
} from "./templates";

export interface WorkspaceData {
  readonly root: vscode.WorkspaceFolder;
  readonly campaign: CampaignProfile;
  readonly catalog: MusicCatalog;
  readonly eligibleCatalog: MusicCatalog;
}

export interface InitializationResult {
  readonly created: readonly vscode.Uri[];
  readonly preserved: readonly vscode.Uri[];
}

interface ConfigurationLocations {
  readonly campaignUri: vscode.Uri;
  readonly catalogUri: vscode.Uri;
}

export function resolveWorkspaceFolder(): vscode.WorkspaceFolder {
  const activeUri = vscode.window.activeTextEditor?.document.uri;
  const activeFolder =
    activeUri === undefined ? undefined : vscode.workspace.getWorkspaceFolder(activeUri);
  const folder = activeFolder ?? vscode.workspace.workspaceFolders?.[0];
  if (folder === undefined) {
    throw new SceneScoreError(
      "WORKSPACE_MISSING",
      "SceneScore 需要一个已打开的工作区。",
      "请先在 VS Code 中打开包含跑团笔记和音频文件的文件夹。"
    );
  }
  return folder;
}

export async function loadWorkspaceData(root: vscode.WorkspaceFolder): Promise<WorkspaceData> {
  const locations = resolveConfigurationLocations(root);
  const [campaignText, catalogText] = await Promise.all([
    readTextFile(locations.campaignUri, "战役配置"),
    readTextFile(locations.catalogUri, "音乐目录")
  ]);
  const campaign = validateCampaignProfile(parseJsonText(campaignText, locations.campaignUri.fsPath));
  const catalog = validateMusicCatalog(parseJsonText(catalogText, locations.catalogUri.fsPath));
  await assertMusicFilesExist(root, catalog);
  return {
    root,
    campaign,
    catalog,
    eligibleCatalog: filterEligibleTracks(catalog, campaign.usageContext)
  };
}

export async function loadMusicCatalog(root: vscode.WorkspaceFolder): Promise<MusicCatalog> {
  const catalogUri = resolveConfigurationLocations(root).catalogUri;
  const catalogText = await readTextFile(catalogUri, "音乐目录");
  return validateMusicCatalog(parseJsonText(catalogText, catalogUri.fsPath));
}

export async function saveMusicCatalog(
  root: vscode.WorkspaceFolder,
  catalog: MusicCatalog
): Promise<MusicCatalog> {
  const validated = validateMusicCatalog(
    parseJsonText(JSON.stringify(catalog), "播放器提交的音乐目录")
  );
  const catalogUri = resolveConfigurationLocations(root).catalogUri;
  const temporaryUri = vscode.Uri.joinPath(
    catalogUri,
    "..",
    `.music-catalog-${randomUUID()}.tmp`
  );
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(catalogUri, ".."));
  await vscode.workspace.fs.writeFile(temporaryUri, serializeTemplate(validated));
  await vscode.workspace.fs.rename(temporaryUri, catalogUri, { overwrite: true });
  return validated;
}

export async function initializeWorkspace(
  root: vscode.WorkspaceFolder
): Promise<InitializationResult> {
  const locations = resolveConfigurationLocations(root);
  const campaignResult = await writeTemplateIfMissing(
    locations.campaignUri,
    serializeTemplate(CAMPAIGN_TEMPLATE)
  );
  const catalogResult = await writeTemplateIfMissing(
    locations.catalogUri,
    serializeTemplate(EMPTY_CATALOG_TEMPLATE)
  );
  return {
    created: [campaignResult, catalogResult]
      .filter((result) => result.created)
      .map((result) => result.uri),
    preserved: [campaignResult, catalogResult]
      .filter((result) => !result.created)
      .map((result) => result.uri)
  };
}

export function getPreferredModelFamily(root: vscode.WorkspaceFolder): string | null {
  const value = vscode.workspace
    .getConfiguration("sceneScore", root.uri)
    .get<string>("preferredModelFamily");
  if (value === undefined || value.trim().length === 0) {
    return null;
  }
  return value.trim();
}

export function resolveAudioUri(root: vscode.WorkspaceFolder, relativeFile: string): vscode.Uri {
  return vscode.Uri.joinPath(root.uri, ...relativeFile.split("/"));
}

async function assertMusicFilesExist(
  root: vscode.WorkspaceFolder,
  catalog: MusicCatalog
): Promise<void> {
  const inspections = await Promise.all(
    catalog.tracks.map(async (track) => {
      const uri = resolveAudioUri(root, track.file);
      try {
        const stat = await vscode.workspace.fs.stat(uri);
        const isFile = (stat.type & vscode.FileType.File) === vscode.FileType.File;
        return isFile ? null : `${track.id}: ${track.file}（不是文件）`;
      } catch (error) {
        if (error instanceof vscode.FileSystemError) {
          return `${track.id}: ${track.file}（${error.message}）`;
        }
        throw error;
      }
    })
  );
  const failures = inspections.filter((item): item is string => item !== null);
  if (failures.length > 0) {
    throw new SceneScoreError(
      "MUSIC_FILE_MISSING",
      "音乐目录中有无法读取的本地音频。",
      failures.join("；")
    );
  }
}

function resolveConfigurationLocations(root: vscode.WorkspaceFolder): ConfigurationLocations {
  const configuration = vscode.workspace.getConfiguration("sceneScore", root.uri);
  const campaignPath = requireSetting(
    configuration.get<string>("campaignProfilePath"),
    "sceneScore.campaignProfilePath"
  );
  const catalogPath = requireSetting(
    configuration.get<string>("musicCatalogPath"),
    "sceneScore.musicCatalogPath"
  );
  return {
    campaignUri: resolveRelativeJsonUri(root.uri, campaignPath, "sceneScore.campaignProfilePath"),
    catalogUri: resolveRelativeJsonUri(root.uri, catalogPath, "sceneScore.musicCatalogPath")
  };
}

function requireSetting(value: string | undefined, settingName: string): string {
  if (value === undefined || value.trim().length === 0) {
    throw new SceneScoreError(
      "CONFIGURATION_MISSING",
      `${settingName} 未设置。`,
      "请在 VS Code 设置中填写工作区相对 JSON 路径。"
    );
  }
  return value.trim();
}

function resolveRelativeJsonUri(
  rootUri: vscode.Uri,
  relativePath: string,
  settingName: string
): vscode.Uri {
  const normalized = relativePath.replaceAll("\\", "/");
  const segments = normalized.split("/");
  if (
    normalized.startsWith("/") ||
    /^[A-Za-z]:\//.test(normalized) ||
    segments.some((segment) => segment.length === 0 || segment === "..") ||
    !normalized.toLowerCase().endsWith(".json")
  ) {
    throw new SceneScoreError(
      "CONFIGURATION_INVALID",
      `${settingName} 必须是安全的工作区相对 JSON 路径。`,
      `实际值：${relativePath}`
    );
  }
  return vscode.Uri.joinPath(rootUri, ...segments);
}

async function readTextFile(uri: vscode.Uri, label: string): Promise<string> {
  let bytes: Uint8Array;
  try {
    bytes = await vscode.workspace.fs.readFile(uri);
  } catch (error) {
    if (error instanceof vscode.FileSystemError) {
      throw new SceneScoreError(
        "CONFIGURATION_MISSING",
        `无法读取${label}。`,
        `${uri.fsPath}：${error.message}。可先运行“SceneScore: 初始化战役配置”。`
      );
    }
    throw error;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new SceneScoreError(
        "CONFIGURATION_INVALID",
        `${label}不是有效的 UTF-8 文本。`,
        uri.fsPath
      );
    }
    throw error;
  }
}

async function writeTemplateIfMissing(
  uri: vscode.Uri,
  content: Uint8Array
): Promise<{ readonly created: boolean; readonly uri: vscode.Uri }> {
  if (await resourceExists(uri)) {
    return { created: false, uri };
  }
  const parent = vscode.Uri.joinPath(uri, "..");
  await vscode.workspace.fs.createDirectory(parent);
  await vscode.workspace.fs.writeFile(uri, content);
  return { created: true, uri };
}

async function resourceExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === "FileNotFound") {
      return false;
    }
    throw error;
  }
}
