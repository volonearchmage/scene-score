import { randomUUID } from "node:crypto";
import * as vscode from "vscode";
import { parseSoundtrackDecision } from "./decision";
import type { DecisionEnvelope } from "./domain";
import { SceneScoreError } from "./errors";
import { SceneScoreLibraryPanel } from "./libraryPanel";
import { requestModelCompletion } from "./modelConnector";
import { extractNarrative } from "./narrative";
import { SceneScorePlayerPanel } from "./playerPanel";
import { buildMusicDirectorPrompt } from "./prompt";
import {
  getPreferredModelFamily,
  initializeWorkspace,
  loadWorkspaceData,
  resolveWorkspaceFolder
} from "./workspaceConfig";

interface ActiveAnalysis {
  readonly analysisRequestId: string;
  readonly cancellation: vscode.CancellationTokenSource;
  readonly progressCancellation: vscode.Disposable;
}

const activeAnalyses = new Map<string, ActiveAnalysis>();

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel("SceneScore", { log: true });
  const player = new SceneScorePlayerPanel(context.extensionUri, output);
  const library = new SceneScoreLibraryPanel(context.extensionUri, output);
  context.subscriptions.push(output, player, library);
  context.subscriptions.push(
    registerCommand("sceneScore.initializeWorkspace", output, () => runInitializeCommand(library)),
    registerCommand("sceneScore.validateWorkspace", output, () => runValidateCommand()),
    registerCommand("sceneScore.openPlayer", output, () => runOpenPlayerCommand(player)),
    registerCommand("sceneScore.openLibrary", output, () => runOpenLibraryCommand(library)),
    registerCommand("sceneScore.stopAll", output, () => runStopAllCommand(player)),
    registerCommand("sceneScore.scoreSelection", output, () => runScoreCommand(player, output))
  );
  output.info(JSON.stringify({ event: "extension_activated", version: "0.2.0" }));
}

export function deactivate(): void {
  for (const active of activeAnalyses.values()) {
    active.cancellation.cancel();
    active.progressCancellation.dispose();
    active.cancellation.dispose();
  }
  activeAnalyses.clear();
}

async function runInitializeCommand(library: SceneScoreLibraryPanel): Promise<void> {
  const root = resolveWorkspaceFolder();
  const result = await initializeWorkspace(root);
  const created = result.created.map((uri) => vscode.workspace.asRelativePath(uri)).join("、");
  const preserved = result.preserved.map((uri) => vscode.workspace.asRelativePath(uri)).join("、");
  const parts = [
    created.length > 0 ? `已创建：${created}` : "没有创建新文件",
    preserved.length > 0 ? `未覆盖已有文件：${preserved}` : ""
  ].filter((part) => part.length > 0);
  const choice = await vscode.window.showInformationMessage(
    `SceneScore 初始化完成。${parts.join("；")}。`,
    "打开音乐库"
  );

  const campaignUri = result.created.find((uri) => uri.path.endsWith("campaign.json"));
  if (campaignUri !== undefined) {
    const document = await vscode.workspace.openTextDocument(campaignUri);
    await vscode.window.showTextDocument(document, { preview: false });
  }
  if (choice === "打开音乐库") {
    await library.reveal(root);
  }
}

async function runValidateCommand(): Promise<void> {
  const root = resolveWorkspaceFolder();
  const data = await loadWorkspaceData(root);
  const excludedCount = data.catalog.tracks.length - data.eligibleCatalog.tracks.length;
  await vscode.window.showInformationMessage(
    `SceneScore 校验通过：${String(data.catalog.tracks.length)} 首音轨，` +
      `${String(data.eligibleCatalog.tracks.length)} 首可用于 ${data.campaign.usageContext}，` +
      `${String(excludedCount)} 首因许可范围排除。`
  );
}

async function runOpenPlayerCommand(player: SceneScorePlayerPanel): Promise<void> {
  const root = resolveWorkspaceFolder();
  await player.reveal(root);
}

async function runOpenLibraryCommand(library: SceneScoreLibraryPanel): Promise<void> {
  const root = resolveWorkspaceFolder();
  await library.reveal(root);
}

async function runStopAllCommand(player: SceneScorePlayerPanel): Promise<void> {
  const root = resolveWorkspaceFolder();
  await player.stopAll(root);
}

async function runScoreCommand(
  player: SceneScorePlayerPanel,
  output: vscode.LogOutputChannel
): Promise<void> {
  const root = resolveWorkspaceFolder();
  const analysisRequestId = randomUUID();
  try {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "SceneScore 正在理解剧情并选择本地音乐",
        cancellable: true
      },
      async (progress, cancellationToken) => {
        const analysis = beginAnalysis(root, analysisRequestId, cancellationToken);
        progress.report({ message: "读取战役设定与音乐目录" });
        const data = await loadWorkspaceData(root);
        if (data.eligibleCatalog.tracks.length === 0) {
          throw new SceneScoreError(
            "CONFIGURATION_INVALID",
            "当前使用场景没有可选音轨。",
            `请向音乐目录加入允许 ${data.campaign.usageContext} 的音轨，并确认本地文件存在。`
          );
        }
        const narrative = getEditorNarrative();
        const currentState = player.getPlaybackState();
        const requestTime = Date.now();
        const prompt = buildMusicDirectorPrompt(
          data.campaign,
          data.eligibleCatalog,
          currentState,
          narrative,
          requestTime
        );
        await player.setStatus(root, "analyzing", "正在用 VS Code GPT 分析剧情……");
        progress.report({ message: "请求 VS Code GPT/Copilot" });
        const completion = await requestModelCompletion(
          prompt,
          getPreferredModelFamily(root),
          analysis.cancellation.token,
          output
        );
        if (!isCurrentAnalysis(root, analysisRequestId)) {
          return;
        }
        progress.report({ message: "校验选择并生成淡入淡出计划" });
        const decision = parseSoundtrackDecision(
          completion.text,
          data.campaign,
          data.eligibleCatalog,
          currentState,
          Date.now()
        );
        const envelope: DecisionEnvelope = {
          decision,
          model: completion.model,
          narrative
        };
        output.info(
          JSON.stringify({
            event: "decision_validated",
            transition: decision.transition,
            musicTrackId: decision.musicTrackId,
            ambienceTrackIds: decision.ambienceTrackIds,
            stingerTrackId: decision.stingerTrackId,
            suggestionMode: "awaiting_dm_confirmation"
          })
        );
        await player.presentSuggestion(
          root,
          analysisRequestId,
          envelope,
          data.eligibleCatalog,
          data.campaign
        );
      }
    );
  } catch (error) {
    if (!isCurrentAnalysis(root, analysisRequestId)) {
      return;
    }
    if (error instanceof SceneScoreError) {
      await player.setStatus(root, "error", `${error.message} ${error.details}`);
    }
    throw error;
  } finally {
    finishAnalysis(root, analysisRequestId);
  }
}

function beginAnalysis(
  root: vscode.WorkspaceFolder,
  analysisRequestId: string,
  progressToken: vscode.CancellationToken
): ActiveAnalysis {
  const workspaceKey = root.uri.toString();
  const previous = activeAnalyses.get(workspaceKey);
  if (previous !== undefined) {
    previous.cancellation.cancel();
    previous.progressCancellation.dispose();
    previous.cancellation.dispose();
  }
  const cancellation = new vscode.CancellationTokenSource();
  const progressCancellation = progressToken.onCancellationRequested(() => cancellation.cancel());
  const active = { analysisRequestId, cancellation, progressCancellation };
  activeAnalyses.set(workspaceKey, active);
  return active;
}

function isCurrentAnalysis(
  root: vscode.WorkspaceFolder,
  analysisRequestId: string
): boolean {
  return activeAnalyses.get(root.uri.toString())?.analysisRequestId === analysisRequestId;
}

function finishAnalysis(root: vscode.WorkspaceFolder, analysisRequestId: string): void {
  const workspaceKey = root.uri.toString();
  const active = activeAnalyses.get(workspaceKey);
  if (active?.analysisRequestId !== analysisRequestId) {
    return;
  }
  active.progressCancellation.dispose();
  active.cancellation.dispose();
  activeAnalyses.delete(workspaceKey);
}

function getEditorNarrative(): string {
  const editor = vscode.window.activeTextEditor;
  if (editor === undefined) {
    throw new SceneScoreError(
      "NARRATIVE_MISSING",
      "没有可分析的剧情文本。",
      "请先打开一份跑团笔记，把光标放在剧情段落内或直接选中文本。"
    );
  }
  const documentText = editor.document.getText();
  const selectionStart = editor.document.offsetAt(editor.selection.start);
  const selectionEnd = editor.document.offsetAt(editor.selection.end);
  const cursorOffset = editor.document.offsetAt(editor.selection.active);
  const narrative = extractNarrative(
    documentText,
    selectionStart,
    selectionEnd,
    cursorOffset
  );
  if (narrative.length === 0) {
    throw new SceneScoreError(
      "NARRATIVE_MISSING",
      "当前段落没有可分析的剧情文本。",
      "请选择一段剧情，或把光标放在一个非空段落内。"
    );
  }
  return narrative;
}

function registerCommand(
  commandId: string,
  output: vscode.LogOutputChannel,
  action: () => Promise<void>
): vscode.Disposable {
  return vscode.commands.registerCommand(commandId, async () => {
    try {
      await action();
    } catch (error) {
      if (error instanceof SceneScoreError) {
        output.error(
          JSON.stringify({
            event: "command_failed",
            commandId,
            code: error.code,
            message: error.message,
            details: error.details
          })
        );
        const choice = await vscode.window.showErrorMessage(
          `SceneScore：${error.message} ${error.details}`,
          "查看日志"
        );
        if (choice === "查看日志") {
          output.show(true);
        }
        return;
      }
      output.error(
        JSON.stringify({
          event: "unexpected_command_failure",
          commandId,
          error: describeUnexpectedError(error)
        })
      );
      await vscode.window.showErrorMessage(
        `SceneScore 遇到未预期错误：${describeUnexpectedError(error)}`
      );
      throw error;
    }
  });
}

function describeUnexpectedError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
