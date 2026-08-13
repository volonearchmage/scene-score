import { ConfigurationError } from "./errors";
import type { JsonObject, JsonValue } from "./domain";

export function parseJsonText(text: string, sourceLabel: string): JsonValue {
  try {
    return JSON.parse(text) as JsonValue;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ConfigurationError(
        `无法解析 ${sourceLabel}。`,
        `JSON 语法错误：${error.message}`
      );
    }
    throw error;
  }
}

export function requireObject(value: JsonValue, path: string): JsonObject {
  if (value === null || Array.isArray(value) || typeof value !== "object") {
    throw new ConfigurationError(`${path} 必须是对象。`, `实际类型：${describeJsonType(value)}`);
  }
  // Array 已在上方排除；此处的断言补足 TypeScript 对 readonly 数组的窄化限制。
  return value as JsonObject;
}

export function requireArray(value: JsonValue | undefined, path: string): readonly JsonValue[] {
  if (!Array.isArray(value)) {
    throw new ConfigurationError(`${path} 必须是数组。`, `实际类型：${describeJsonType(value)}`);
  }
  return value;
}

export function requireString(object: JsonObject, key: string, path: string): string {
  const value = object[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ConfigurationError(`${path}.${key} 必须是非空字符串。`, `实际值：${describeValue(value)}`);
  }
  return value.trim();
}

export function requireNullableString(object: JsonObject, key: string, path: string): string | null {
  const value = object[key];
  if (value === null) {
    return null;
  }
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ConfigurationError(`${path}.${key} 必须是非空字符串或 null。`, `实际值：${describeValue(value)}`);
  }
  return value.trim();
}

export function requireBoolean(object: JsonObject, key: string, path: string): boolean {
  const value = object[key];
  if (typeof value !== "boolean") {
    throw new ConfigurationError(`${path}.${key} 必须是布尔值。`, `实际值：${describeValue(value)}`);
  }
  return value;
}

export function requireFiniteNumber(object: JsonObject, key: string, path: string): number {
  const value = object[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ConfigurationError(`${path}.${key} 必须是有限数值。`, `实际值：${describeValue(value)}`);
  }
  return value;
}

export function requireInteger(object: JsonObject, key: string, path: string): number {
  const value = requireFiniteNumber(object, key, path);
  if (!Number.isInteger(value)) {
    throw new ConfigurationError(`${path}.${key} 必须是整数。`, `实际值：${String(value)}`);
  }
  return value;
}

export function requireStringArray(object: JsonObject, key: string, path: string): readonly string[] {
  const values = requireArray(object[key], `${path}.${key}`);
  return values.map((value, index) => {
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new ConfigurationError(
        `${path}.${key}[${String(index)}] 必须是非空字符串。`,
        `实际值：${describeValue(value)}`
      );
    }
    return value.trim();
  });
}

export function requireNumberInRange(
  object: JsonObject,
  key: string,
  path: string,
  minimum: number,
  maximum: number
): number {
  const value = requireFiniteNumber(object, key, path);
  if (value < minimum || value > maximum) {
    throw new ConfigurationError(
      `${path}.${key} 必须位于 ${String(minimum)} 到 ${String(maximum)} 之间。`,
      `实际值：${String(value)}`
    );
  }
  return value;
}

export function requireLiteral<T extends string>(
  value: JsonValue | undefined,
  allowed: readonly T[],
  path: string
): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ConfigurationError(
      `${path} 必须是以下值之一：${allowed.join(", ")}。`,
      `实际值：${describeValue(value)}`
    );
  }
  return value as T;
}

function describeJsonType(value: JsonValue | undefined): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  return typeof value;
}

function describeValue(value: JsonValue | undefined): string {
  if (value === undefined) {
    return "缺失";
  }
  return JSON.stringify(value);
}
