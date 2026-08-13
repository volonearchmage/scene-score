import * as vscode from "vscode";
import type { ModelIdentity } from "./domain";
import { SceneScoreError } from "./errors";

const MAX_ATTEMPTS = 2;
const MAX_RESPONSE_CHARACTERS = 30_000;

export interface ModelCompletion {
  readonly text: string;
  readonly model: ModelIdentity;
}

export async function requestModelCompletion(
  prompt: string,
  preferredFamily: string | null,
  cancellationToken: vscode.CancellationToken,
  output: vscode.LogOutputChannel
): Promise<ModelCompletion> {
  const model = await selectModel(preferredFamily);
  const modelIdentity = toModelIdentity(model);

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    if (cancellationToken.isCancellationRequested) {
      throw new SceneScoreError(
        "REQUEST_CANCELLED",
        "配乐分析已取消。",
        `模型：${model.id}`
      );
    }
    try {
      const text = await streamCompletion(model, prompt, cancellationToken);
      output.info(
        JSON.stringify({
          event: "model_request_succeeded",
          modelId: model.id,
          attempt,
          responseCharacters: text.length
        })
      );
      return { text, model: modelIdentity };
    } catch (error) {
      if (cancellationToken.isCancellationRequested) {
        throw new SceneScoreError(
          "REQUEST_CANCELLED",
          "配乐分析已取消。",
          `模型：${model.id}`
        );
      }
      if (!(error instanceof vscode.LanguageModelError)) {
        throw error;
      }
      output.warn(
        JSON.stringify({
          event: "model_request_failed",
          modelId: model.id,
          attempt,
          code: error.code,
          message: error.message
        })
      );
      if (attempt === MAX_ATTEMPTS) {
        throw new SceneScoreError(
          "MODEL_REQUEST_FAILED",
          "VS Code 模型请求失败。",
          `模型：${model.id}；错误码：${error.code}；${error.message}`
        );
      }
    }
  }

  throw new SceneScoreError(
    "MODEL_REQUEST_FAILED",
    "VS Code 模型请求没有完成。",
    `模型：${model.id}`
  );
}

async function selectModel(preferredFamily: string | null): Promise<vscode.LanguageModelChat> {
  const selector: vscode.LanguageModelChatSelector =
    preferredFamily === null
      ? { vendor: "copilot" }
      : { vendor: "copilot", family: preferredFamily };
  const models = await vscode.lm.selectChatModels(selector);
  if (models.length === 0) {
    const detail =
      preferredFamily === null
        ? "没有可用的 Copilot Chat 模型。"
        : `没有 family=${preferredFamily} 的 Copilot Chat 模型。`;
    throw new SceneScoreError(
      "MODEL_UNAVAILABLE",
      "VS Code 中没有可供 SceneScore 使用的 GPT/Copilot 模型。",
      `${detail} 请确认已登录 GitHub Copilot，并在 VS Code 中启用聊天模型访问。`
    );
  }
  return [...models].sort(compareModels)[0] as vscode.LanguageModelChat;
}

function compareModels(left: vscode.LanguageModelChat, right: vscode.LanguageModelChat): number {
  const leftGpt = left.family.toLowerCase().includes("gpt") ? 1 : 0;
  const rightGpt = right.family.toLowerCase().includes("gpt") ? 1 : 0;
  if (leftGpt !== rightGpt) {
    return rightGpt - leftGpt;
  }
  return right.maxInputTokens - left.maxInputTokens;
}

async function streamCompletion(
  model: vscode.LanguageModelChat,
  prompt: string,
  cancellationToken: vscode.CancellationToken
): Promise<string> {
  const messages = [vscode.LanguageModelChatMessage.User(prompt)];
  const response = await model.sendRequest(messages, {}, cancellationToken);
  let result = "";
  for await (const fragment of response.text) {
    result += fragment;
    if (result.length > MAX_RESPONSE_CHARACTERS) {
      throw new SceneScoreError(
        "MODEL_RESPONSE_INVALID",
        "VS Code 模型响应过长。",
        `上限 ${String(MAX_RESPONSE_CHARACTERS)} 字符，模型：${model.id}。`
      );
    }
  }
  if (result.trim().length === 0) {
    throw new SceneScoreError(
      "MODEL_RESPONSE_INVALID",
      "VS Code 模型返回了空响应。",
      `模型：${model.id}`
    );
  }
  return result;
}

function toModelIdentity(model: vscode.LanguageModelChat): ModelIdentity {
  return {
    id: model.id,
    family: model.family,
    name: model.name,
    vendor: model.vendor
  };
}
