export type SceneScoreErrorCode =
  | "CONFIGURATION_INVALID"
  | "CONFIGURATION_MISSING"
  | "MUSIC_FILE_MISSING"
  | "MODEL_UNAVAILABLE"
  | "MODEL_REQUEST_FAILED"
  | "MODEL_RESPONSE_INVALID"
  | "NARRATIVE_MISSING"
  | "REQUEST_CANCELLED"
  | "WORKSPACE_MISSING"
  | "WEBVIEW_MESSAGE_INVALID";

export class SceneScoreError extends Error {
  readonly code: SceneScoreErrorCode;
  readonly details: string;

  constructor(code: SceneScoreErrorCode, message: string, details: string) {
    super(message);
    this.name = "SceneScoreError";
    this.code = code;
    this.details = details;
  }
}

export class ConfigurationError extends SceneScoreError {
  constructor(message: string, details: string) {
    super("CONFIGURATION_INVALID", message, details);
    this.name = "ConfigurationError";
  }
}

export class ModelResponseError extends SceneScoreError {
  constructor(message: string, details: string) {
    super("MODEL_RESPONSE_INVALID", message, details);
    this.name = "ModelResponseError";
  }
}
