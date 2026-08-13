import { createHash } from "node:crypto";
import * as path from "node:path";
import * as vscode from "vscode";
import { AUDIO_EXTENSIONS } from "./configValidation";
import type { ImportedAudioFile } from "./catalogEditing";
import { SceneScoreError } from "./errors";

const MAX_SCANNED_FILES = 500;

export async function chooseAudioFiles(root: vscode.WorkspaceFolder): Promise<readonly ImportedAudioFile[]> {
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: true,
    defaultUri: root.uri,
    filters: { 音频: [...AUDIO_EXTENSIONS] },
    openLabel: "添加到 SceneScore"
  });
  if (selected === undefined) {
    return [];
  }
  return Promise.all(selected.map((uri) => importAudioUri(root, uri)));
}

export async function chooseAndScanAudioFolder(
  root: vscode.WorkspaceFolder
): Promise<readonly ImportedAudioFile[]> {
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    defaultUri: root.uri,
    openLabel: "扫描音频文件夹"
  });
  const folder = selected?.[0];
  if (folder === undefined) {
    return [];
  }
  const audioUris = await scanAudioFolder(folder);
  if (audioUris.length > MAX_SCANNED_FILES) {
    throw new SceneScoreError(
      "CONFIGURATION_INVALID",
      "选择的文件夹包含过多音频。",
      `本次上限 ${String(MAX_SCANNED_FILES)} 首，实际发现 ${String(audioUris.length)} 首。请缩小扫描范围。`
    );
  }
  return Promise.all(audioUris.map((uri) => importAudioUri(root, uri)));
}

async function scanAudioFolder(folder: vscode.Uri): Promise<readonly vscode.Uri[]> {
  const entries = await vscode.workspace.fs.readDirectory(folder);
  const nested = await Promise.all(
    entries.map(async ([name, type]) => {
      const uri = vscode.Uri.joinPath(folder, name);
      // 不跟随符号链接，避免循环目录或意外扫描到用户未选择的路径。
      if ((type & vscode.FileType.SymbolicLink) === vscode.FileType.SymbolicLink) {
        return [];
      }
      if ((type & vscode.FileType.Directory) === vscode.FileType.Directory) {
        return scanAudioFolder(uri);
      }
      return (type & vscode.FileType.File) === vscode.FileType.File && isSupportedAudio(name)
        ? [uri]
        : [];
    })
  );
  return nested.flat();
}

async function importAudioUri(
  root: vscode.WorkspaceFolder,
  source: vscode.Uri
): Promise<ImportedAudioFile> {
  if (source.scheme !== "file" || root.uri.scheme !== "file") {
    throw new SceneScoreError(
      "CONFIGURATION_INVALID",
      "当前只支持本地文件系统中的音频。",
      `工作区 scheme=${root.uri.scheme}，音频 scheme=${source.scheme}。`
    );
  }
  const relative = path.relative(root.uri.fsPath, source.fsPath);
  if (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)) {
    return {
      file: relative.split(path.sep).join("/"),
      sourceLabel: `本地文件：${relative.split(path.sep).join("/")}`
    };
  }
  const imported = await copyIntoWorkspace(root, source);
  return {
    file: imported.relativeFile,
    sourceLabel: `用户导入：${path.basename(source.fsPath)}`
  };
}

async function copyIntoWorkspace(
  root: vscode.WorkspaceFolder,
  source: vscode.Uri
): Promise<{ readonly relativeFile: string }> {
  const extension = path.extname(source.fsPath).toLocaleLowerCase();
  const stem = sanitizeFileStem(path.basename(source.fsPath, extension));
  const digest = createHash("sha256").update(source.fsPath).digest("hex").slice(0, 8);
  const fileName = `${stem}-${digest}${extension}`;
  const targetFolder = vscode.Uri.joinPath(root.uri, ".scene-score", "audio", "imported");
  const target = vscode.Uri.joinPath(targetFolder, fileName);
  await vscode.workspace.fs.createDirectory(targetFolder);
  if (!(await resourceExists(target))) {
    await vscode.workspace.fs.copy(source, target, { overwrite: false });
  }
  return { relativeFile: `.scene-score/audio/imported/${fileName}` };
}

function sanitizeFileStem(value: string): string {
  const sanitized = value
    .normalize("NFKC")
    .replaceAll(/[^\p{Letter}\p{Number}._-]+/gu, "-")
    .replaceAll(/^-+|-+$/g, "");
  return sanitized.length === 0 ? "audio" : sanitized;
}

function isSupportedAudio(fileName: string): boolean {
  const extension = path.extname(fileName).slice(1).toLocaleLowerCase();
  return AUDIO_EXTENSIONS.includes(extension);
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
