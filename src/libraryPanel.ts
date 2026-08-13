import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { chooseAndScanAudioFolder, chooseAudioFiles } from "./audioFiles";
import { createImportedTracks } from "./catalogEditing";
import { SCHEMA_VERSION, type JsonValue, type MusicCatalog, type MusicTrack } from "./domain";
import { SceneScoreError } from "./errors";
import type {
  ExtensionToLibraryMessage,
  LibraryToExtensionMessage,
  LibraryTrackItem
} from "./libraryProtocol";
import { loadMusicCatalog, resolveAudioUri, saveMusicCatalog } from "./workspaceConfig";

export class SceneScoreLibraryPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private root: vscode.WorkspaceFolder | undefined;
  private draftCatalog: MusicCatalog = { schemaVersion: SCHEMA_VERSION, tracks: [] };
  private readonly extensionUri: vscode.Uri;
  private readonly output: vscode.LogOutputChannel;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(extensionUri: vscode.Uri, output: vscode.LogOutputChannel) {
    this.extensionUri = extensionUri;
    this.output = output;
  }

  async reveal(root: vscode.WorkspaceFolder): Promise<void> {
    const panel = this.ensurePanel(root);
    panel.reveal(vscode.ViewColumn.Beside, true);
    this.draftCatalog = await loadMusicCatalog(root);
    await this.sendLibraryState(panel, root, "音乐库已加载。");
  }

  dispose(): void {
    this.panel?.dispose();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
  }

  private ensurePanel(root: vscode.WorkspaceFolder): vscode.WebviewPanel {
    if (this.panel !== undefined && this.root?.uri.toString() !== root.uri.toString()) {
      this.panel.dispose();
      this.panel = undefined;
    }
    if (this.panel !== undefined) {
      return this.panel;
    }
    const panel = vscode.window.createWebviewPanel(
      "sceneScore.library",
      "SceneScore 音乐库",
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.extensionUri, root.uri]
      }
    );
    panel.webview.html = createLibraryHtml(panel.webview, this.extensionUri);
    panel.webview.onDidReceiveMessage(
      (value: unknown) => {
        void this.handleMessage(panel, root, value);
      },
      undefined,
      this.disposables
    );
    panel.onDidDispose(
      () => {
        this.panel = undefined;
        this.root = undefined;
      },
      undefined,
      this.disposables
    );
    this.panel = panel;
    this.root = root;
    return panel;
  }

  private async handleMessage(
    panel: vscode.WebviewPanel,
    root: vscode.WorkspaceFolder,
    value: unknown
  ): Promise<void> {
    try {
      const message = parseLibraryMessage(value);
      if (message.type === "library_ready") {
        this.draftCatalog = await loadMusicCatalog(root);
        await this.sendLibraryState(panel, root, "音乐库已加载。");
        return;
      }
      if (message.type === "choose_files") {
        const imported = await chooseAudioFiles(root);
        await this.appendImported(panel, root, imported, "已添加音频草稿，请试听并保存音乐库。");
        return;
      }
      if (message.type === "choose_folder") {
        const imported = await chooseAndScanAudioFolder(root);
        await this.appendImported(panel, root, imported, "文件夹扫描完成，请检查标签并保存音乐库。");
        return;
      }
      this.draftCatalog = await saveMusicCatalog(root, message.catalog);
      await this.sendLibraryState(panel, root, "音乐库已保存并通过校验。");
    } catch (error) {
      const detail = describeLibraryError(error);
      this.output.error(JSON.stringify({ event: "library_operation_failed", detail }));
      await postLibraryMessage(panel, { type: "library_error", message: detail });
    }
  }

  private async appendImported(
    panel: vscode.WebviewPanel,
    root: vscode.WorkspaceFolder,
    imported: readonly { readonly file: string; readonly sourceLabel: string }[],
    message: string
  ): Promise<void> {
    if (imported.length === 0) {
      await postLibraryMessage(panel, { type: "library_error", message: "没有选择新的音频文件。" });
      return;
    }
    const tracks = createImportedTracks(imported, this.draftCatalog);
    if (tracks.length === 0) {
      await postLibraryMessage(panel, { type: "library_error", message: "所选音频已经在音乐库中。" });
      return;
    }
    this.draftCatalog = {
      ...this.draftCatalog,
      tracks: [...this.draftCatalog.tracks, ...tracks]
    };
    await postLibraryMessage(panel, {
      type: "append_tracks",
      items: createLibraryItems(panel.webview, root, tracks),
      message: `${message} 新增 ${String(tracks.length)} 首。`
    });
  }

  private async sendLibraryState(
    panel: vscode.WebviewPanel,
    root: vscode.WorkspaceFolder,
    message: string
  ): Promise<void> {
    await postLibraryMessage(panel, {
      type: "library_state",
      catalog: this.draftCatalog,
      items: createLibraryItems(panel.webview, root, this.draftCatalog.tracks),
      message
    });
  }
}

function createLibraryItems(
  webview: vscode.Webview,
  root: vscode.WorkspaceFolder,
  tracks: readonly MusicTrack[]
): readonly LibraryTrackItem[] {
  return tracks.map((track) => ({
    track,
    previewUri: webview.asWebviewUri(resolveAudioUri(root, track.file)).toString()
  }));
}

function parseLibraryMessage(value: unknown): LibraryToExtensionMessage {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new SceneScoreError(
      "WEBVIEW_MESSAGE_INVALID",
      "音乐库发送了无效消息。",
      `实际类型：${value === null ? "null" : typeof value}`
    );
  }
  const record = value as { readonly type?: unknown; readonly catalog?: unknown };
  if (
    record.type === "library_ready" ||
    record.type === "choose_files" ||
    record.type === "choose_folder"
  ) {
    return { type: record.type };
  }
  if (record.type === "save_catalog") {
    if (record.catalog === null || typeof record.catalog !== "object" || Array.isArray(record.catalog)) {
      throw new SceneScoreError(
        "WEBVIEW_MESSAGE_INVALID",
        "音乐库保存消息缺少目录对象。",
        JSON.stringify(value as JsonValue)
      );
    }
    return { type: "save_catalog", catalog: record.catalog as MusicCatalog };
  }
  throw new SceneScoreError(
    "WEBVIEW_MESSAGE_INVALID",
    "音乐库发送了未知消息。",
    JSON.stringify(value as JsonValue)
  );
}

async function postLibraryMessage(
  panel: vscode.WebviewPanel,
  message: ExtensionToLibraryMessage
): Promise<void> {
  const accepted = await panel.webview.postMessage(message);
  if (!accepted) {
    throw new SceneScoreError(
      "WEBVIEW_MESSAGE_INVALID",
      "音乐库面板未接收消息。",
      "请重新打开 SceneScore 音乐库。"
    );
  }
}

function describeLibraryError(error: unknown): string {
  if (error instanceof SceneScoreError) {
    return `${error.message} ${error.details}`;
  }
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function createLibraryHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = randomBytes(18).toString("base64");
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "dist", "library.js"));
  const csp = [
    "default-src 'none'",
    `media-src ${webview.cspSource}`,
    `style-src ${webview.cspSource} 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`
  ].join("; ");
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <title>SceneScore 音乐库</title>
  <style nonce="${nonce}">
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 20px; color: var(--vscode-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); }
    main { max-width: 1100px; margin: 0 auto; }
    h1 { margin: 0; font-size: 24px; }
    .toolbar, .batch, .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .toolbar { position: sticky; top: 0; z-index: 3; padding: 12px 0; background: var(--vscode-editor-background); }
    .status { margin: 8px 0 14px; padding: 10px 12px; border-left: 3px solid var(--vscode-progressBar-background); background: var(--vscode-sideBar-background); }
    .batch { margin-bottom: 14px; padding: 10px; border: 1px solid var(--vscode-panel-border); }
    #tracks { display: grid; gap: 10px; }
    .track-card { padding: 12px; border: 1px solid var(--vscode-panel-border); border-radius: 6px; background: var(--vscode-editorWidget-background); }
    .track-summary { display: grid; grid-template-columns: auto minmax(140px, 1fr) minmax(110px, 160px) auto auto; gap: 8px; align-items: center; }
    .form-grid { display: grid; grid-template-columns: repeat(2, minmax(180px, 1fr)); gap: 10px; margin-top: 12px; }
    label { display: grid; gap: 4px; color: var(--vscode-descriptionForeground); }
    .wide { grid-column: 1 / -1; }
    input, select, textarea { width: 100%; min-height: 36px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border); padding: 6px 8px; }
    input[type="checkbox"] { width: auto; min-height: auto; }
    input[type="range"] { padding: 0; }
    button { min-height: 40px; padding: 7px 12px; border: 1px solid var(--vscode-button-border, transparent); color: var(--vscode-button-foreground); background: var(--vscode-button-background); cursor: pointer; }
    button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
    button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 2px solid var(--vscode-focusBorder); outline-offset: 2px; }
    details > summary { cursor: pointer; margin-top: 8px; }
    .empty { padding: 32px; text-align: center; border: 1px dashed var(--vscode-panel-border); color: var(--vscode-descriptionForeground); }
    @media (max-width: 640px) { body { padding: 12px; } .track-summary, .form-grid { grid-template-columns: 1fr; } .wide { grid-column: auto; } }
  </style>
</head>
<body>
  <main>
    <h1>音乐库</h1>
    <div class="toolbar">
      <button id="add-files" data-testid="add-files" type="button">添加音频</button>
      <button id="scan-folder" data-testid="scan-folder" class="secondary" type="button">扫描文件夹</button>
      <input id="search" data-testid="library-search" type="search" placeholder="搜索标题、路径或标签" aria-label="搜索音乐库">
      <select id="role-filter" aria-label="按类型筛选"><option value="">全部类型</option><option value="music">音乐</option><option value="ambience">环境音</option><option value="stinger">一次性音效</option></select>
      <button id="save" data-testid="save-library" type="button">保存音乐库</button>
    </div>
    <div id="status" class="status" role="status" aria-live="polite">正在读取音乐库……</div>
    <section class="batch" aria-label="批量标签">
      <strong>批量标签</strong>
      <select id="batch-field" aria-label="标签类型"><option value="moods">情绪</option><option value="locations">地点</option><option value="styles">风格</option></select>
      <input id="batch-value" list="tag-suggestions" placeholder="多个标签用逗号分隔" aria-label="批量标签值">
      <button id="batch-add" class="secondary" type="button">添加</button>
      <button id="batch-remove" class="secondary" type="button">移除</button>
      <datalist id="tag-suggestions"></datalist>
    </section>
    <div id="tracks"></div>
  </main>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
