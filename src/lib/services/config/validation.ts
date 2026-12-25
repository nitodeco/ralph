import {
  AGENT_TYPE_BY_LEGACY_AGENT_NAME,
  T3_PROVIDER_QUALIFIED_MODEL_PATTERN,
  VALID_AGENTS,
} from "./constants.ts";
import type {
  AgentType,
  ConfigValidationError,
  ConfigValidationResult,
  LegacyAgentName,
  MemoryConfig,
  NotificationConfig,
  RalphConfig,
} from "./types.ts";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isLegacyAgentName(value: unknown): value is LegacyAgentName {
  return isString(value) && Object.hasOwn(AGENT_TYPE_BY_LEGACY_AGENT_NAME, value);
}

function isAgentType(value: unknown): value is AgentType {
  return VALID_AGENTS.some((agentType) => agentType === value);
}

export function getConfigWithMigratedAgent(config: unknown): unknown {
  if (!isObject(config) || !isLegacyAgentName(config.agent)) {
    return config;
  }

  return { ...config, agent: AGENT_TYPE_BY_LEGACY_AGENT_NAME[config.agent] };
}

export function isPartialRalphConfig(value: unknown): value is Partial<RalphConfig> {
  if (!isObject(value)) {
    return false;
  }

  const { agent, model } = value;

  if (agent !== undefined && !isAgentType(agent)) {
    return false;
  }

  if (model !== undefined && !isString(model)) {
    return false;
  }

  return true;
}

function validatePositiveInteger(
  value: unknown,
  fieldName: string,
  errors: ConfigValidationError[],
  allowZero = false,
): void {
  if (value === undefined || value === null) {
    return;
  }

  if (typeof value !== "number") {
    errors.push({
      field: fieldName,
      message: `must be a number`,
      value,
    });

    return;
  }

  if (!Number.isInteger(value)) {
    errors.push({
      field: fieldName,
      message: `must be an integer`,
      value,
    });

    return;
  }

  if (allowZero ? value < 0 : value <= 0) {
    errors.push({
      field: fieldName,
      message: allowZero ? `must be a non-negative integer` : `must be a positive integer`,
      value,
    });
  }
}

function validateString(
  value: unknown,
  fieldName: string,
  errors: ConfigValidationError[],
  allowedValues?: readonly string[],
): void {
  if (value === undefined || value === null) {
    return;
  }

  if (typeof value !== "string") {
    errors.push({
      field: fieldName,
      message: `must be a string`,
      value,
    });

    return;
  }

  if (allowedValues && !allowedValues.includes(value)) {
    errors.push({
      field: fieldName,
      message: `must be one of: ${allowedValues.join(", ")}`,
      value,
    });
  }
}

function validateBoolean(value: unknown, fieldName: string, errors: ConfigValidationError[]): void {
  if (value === undefined || value === null) {
    return;
  }

  if (typeof value !== "boolean") {
    errors.push({
      field: fieldName,
      message: `must be a boolean`,
      value,
    });
  }
}

function validateWebhookUrl(
  value: unknown,
  fieldName: string,
  errors: ConfigValidationError[],
): void {
  if (value === undefined || value === null || value === "") {
    return;
  }

  if (typeof value !== "string") {
    errors.push({
      field: fieldName,
      message: `must be a string`,
    });

    return;
  }

  try {
    const url = new URL(value);

    if (!["http:", "https:"].includes(url.protocol)) {
      errors.push({
        field: fieldName,
        message: `must be a valid HTTP or HTTPS URL`,
      });
    }
  } catch {
    errors.push({
      field: fieldName,
      message: `must be a valid URL`,
    });
  }
}

function validateNotificationConfig(config: unknown, errors: ConfigValidationError[]): void {
  if (config === undefined || config === null) {
    return;
  }

  if (typeof config !== "object") {
    errors.push({
      field: "notifications",
      message: "must be an object",
      value: config,
    });

    return;
  }

  const notificationConfig = config as NotificationConfig;

  validateBoolean(
    notificationConfig.systemNotification,
    "notifications.systemNotification",
    errors,
  );
  validateWebhookUrl(notificationConfig.webhookUrl, "notifications.webhookUrl", errors);
  validateString(notificationConfig.markerFilePath, "notifications.markerFilePath", errors);
}

function validateMemoryConfig(config: unknown, errors: ConfigValidationError[]): void {
  if (config === undefined || config === null) {
    return;
  }

  if (typeof config !== "object") {
    errors.push({
      field: "memory",
      message: "must be an object",
      value: config,
    });

    return;
  }

  const memoryConfig = config as MemoryConfig;

  validatePositiveInteger(memoryConfig.memoryThresholdMb, "memory.memoryThresholdMb", errors);
  validatePositiveInteger(memoryConfig.maxOutputBufferBytes, "memory.maxOutputBufferBytes", errors);
  validatePositiveInteger(
    memoryConfig.memoryWarningThresholdMb,
    "memory.memoryWarningThresholdMb",
    errors,
    true,
  );
  validateBoolean(
    memoryConfig.enableGarbageCollectionHints,
    "memory.enableGarbageCollectionHints",
    errors,
  );
}

export function validateConfig(config: unknown): ConfigValidationResult {
  const errors: ConfigValidationError[] = [];
  const warnings: ConfigValidationError[] = [];

  if (config === undefined || config === null) {
    return {
      errors: [{ field: "config", message: "Configuration is required" }],
      valid: false,
      warnings: [],
    };
  }

  if (typeof config !== "object") {
    return {
      errors: [{ field: "config", message: "Configuration must be an object", value: config }],
      valid: false,
      warnings: [],
    };
  }

  const ralphConfig = config as RalphConfig;

  if (ralphConfig.agent === undefined) {
    errors.push({
      field: "agent",
      message: `is required. Choose one of: ${VALID_AGENTS.join(", ")}`,
    });
  } else if (isLegacyAgentName(ralphConfig.agent)) {
    warnings.push({
      field: "agent",
      message: `'${ralphConfig.agent}' is deprecated, use '${AGENT_TYPE_BY_LEGACY_AGENT_NAME[ralphConfig.agent]}' instead`,
      value: ralphConfig.agent,
    });
  } else {
    validateString(ralphConfig.agent, "agent", errors, VALID_AGENTS);
  }

  validateString(ralphConfig.model, "model", errors);

  if (
    ralphConfig.agent === "t3" &&
    isString(ralphConfig.model) &&
    !T3_PROVIDER_QUALIFIED_MODEL_PATTERN.test(ralphConfig.model)
  ) {
    errors.push({
      field: "model",
      message:
        "must be '<provider>/<model>' for T3 Code, for example 'claudeAgent/claude-sonnet-4-5'",
      value: ralphConfig.model,
    });
  }

  validatePositiveInteger(ralphConfig.maxRetries, "maxRetries", errors, true);
  validatePositiveInteger(ralphConfig.retryDelayMs, "retryDelayMs", errors);
  validateString(ralphConfig.logFilePath, "logFilePath", errors);
  validatePositiveInteger(ralphConfig.agentTimeoutMs, "agentTimeoutMs", errors, true);
  validatePositiveInteger(ralphConfig.stuckThresholdMs, "stuckThresholdMs", errors, true);
  validatePositiveInteger(ralphConfig.lastUpdateCheck, "lastUpdateCheck", errors, true);
  validateString(ralphConfig.skipVersion, "skipVersion", errors);
  validatePositiveInteger(ralphConfig.maxOutputHistoryBytes, "maxOutputHistoryBytes", errors);
  validatePositiveInteger(ralphConfig.maxRuntimeMs, "maxRuntimeMs", errors);
  validateNotificationConfig(ralphConfig.notifications, errors);
  validateMemoryConfig(ralphConfig.memory, errors);

  if (
    ralphConfig.stuckThresholdMs !== undefined &&
    ralphConfig.agentTimeoutMs !== undefined &&
    typeof ralphConfig.stuckThresholdMs === "number" &&
    typeof ralphConfig.agentTimeoutMs === "number" &&
    ralphConfig.stuckThresholdMs > 0 &&
    ralphConfig.agentTimeoutMs > 0 &&
    ralphConfig.stuckThresholdMs >= ralphConfig.agentTimeoutMs
  ) {
    warnings.push({
      field: "stuckThresholdMs",
      message: "is greater than or equal to agentTimeoutMs - stuck detection will never trigger",
      value: {
        agentTimeoutMs: ralphConfig.agentTimeoutMs,
        stuckThresholdMs: ralphConfig.stuckThresholdMs,
      },
    });
  }

  if (
    ralphConfig.maxRetries !== undefined &&
    typeof ralphConfig.maxRetries === "number" &&
    ralphConfig.maxRetries > 10
  ) {
    warnings.push({
      field: "maxRetries",
      message: "is very high (>10) - this may lead to long recovery times for persistent failures",
      value: ralphConfig.maxRetries,
    });
  }

  if (
    ralphConfig.retryDelayMs !== undefined &&
    typeof ralphConfig.retryDelayMs === "number" &&
    ralphConfig.retryDelayMs < 1000
  ) {
    warnings.push({
      field: "retryDelayMs",
      message: "is very low (<1s) - rapid retries may overwhelm the system",
      value: ralphConfig.retryDelayMs,
    });
  }

  if (
    ralphConfig.agentTimeoutMs !== undefined &&
    typeof ralphConfig.agentTimeoutMs === "number" &&
    ralphConfig.agentTimeoutMs > 0 &&
    ralphConfig.agentTimeoutMs < 60_000
  ) {
    warnings.push({
      field: "agentTimeoutMs",
      message: "is less than 1 minute - agents may timeout before completing complex tasks",
      value: ralphConfig.agentTimeoutMs,
    });
  }

  return {
    errors,
    valid: errors.length === 0,
    warnings,
  };
}
