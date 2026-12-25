import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  CONFIG_DEFAULTS,
  applyDefaults,
  formatValidationErrors,
  getAgentCommand,
  getConfigSummary,
  validateConfig,
} from "@/lib/services/index.ts";
import { getConfigWithMigratedAgent } from "@/lib/services/config/validation.ts";
import type { RalphConfig } from "@/types.ts";

describe("validateConfig", () => {
  test("returns error when config is null", () => {
    const result = validateConfig(null);

    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors.at(0)?.field).toBe("config");
  });

  test("returns error when config is undefined", () => {
    const result = validateConfig(undefined);

    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors.at(0)?.field).toBe("config");
  });

  test("returns error when config is not an object", () => {
    const result = validateConfig("invalid");

    expect(result.valid).toBe(false);
    expect(result.errors.at(0)?.message).toBe("Configuration must be an object");
  });

  test("returns error when agent is missing", () => {
    const result = validateConfig({});

    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.field === "agent")).toBe(true);
  });

  test("returns error when agent is invalid", () => {
    const result = validateConfig({ agent: "invalid-agent" });

    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.field === "agent")).toBe(true);
  });

  test("validates valid grok agent config", () => {
    const result = validateConfig({ agent: "grok" });

    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test("accepts the legacy cursor agent with a deprecation warning", () => {
    const result = validateConfig({ agent: "cursor" });

    expect(result.valid).toBe(true);
    expect(result.warnings).toContainEqual({
      field: "agent",
      message: "'cursor' is deprecated, use 'grok' instead",
      value: "cursor",
    });
  });

  test("validates valid agy agent config", () => {
    const result = validateConfig({ agent: "agy" });

    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test("validates valid opencode agent config", () => {
    const result = validateConfig({ agent: "opencode" });

    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test("validates valid t3 agent config", () => {
    const result = validateConfig({ agent: "t3", model: "claudeAgent/claude-sonnet-4-5" });

    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test("rejects a t3 model without a provider instance", () => {
    const result = validateConfig({ agent: "t3", model: "claude-sonnet-4-5" });

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.field)).toEqual(["model"]);
  });

  test("validates valid claude agent config", () => {
    const result = validateConfig({ agent: "claude" });

    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test("validates optional model as string", () => {
    const validConfig = validateConfig({ agent: "grok", model: "gpt-5" });

    expect(validConfig.valid).toBe(true);

    const invalidConfig = validateConfig({ agent: "grok", model: 123 });

    expect(invalidConfig.valid).toBe(false);
    expect(invalidConfig.errors.some((error) => error.field === "model")).toBe(true);
  });

  test("validates maxRetries as non-negative integer", () => {
    const validZero = validateConfig({ agent: "grok", maxRetries: 0 });

    expect(validZero.valid).toBe(true);

    const validPositive = validateConfig({ agent: "grok", maxRetries: 5 });

    expect(validPositive.valid).toBe(true);

    const invalidNegative = validateConfig({ agent: "grok", maxRetries: -1 });

    expect(invalidNegative.valid).toBe(false);

    const invalidFloat = validateConfig({ agent: "grok", maxRetries: 3.5 });

    expect(invalidFloat.valid).toBe(false);

    const invalidString = validateConfig({ agent: "grok", maxRetries: "3" });

    expect(invalidString.valid).toBe(false);
  });

  test("validates retryDelayMs as positive integer", () => {
    const valid = validateConfig({ agent: "grok", retryDelayMs: 5000 });

    expect(valid.valid).toBe(true);

    const invalidZero = validateConfig({ agent: "grok", retryDelayMs: 0 });

    expect(invalidZero.valid).toBe(false);

    const invalidNegative = validateConfig({ agent: "grok", retryDelayMs: -1000 });

    expect(invalidNegative.valid).toBe(false);
  });

  test("validates agentTimeoutMs allows zero (disabled)", () => {
    const validZero = validateConfig({ agent: "grok", agentTimeoutMs: 0 });

    expect(validZero.valid).toBe(true);

    const validPositive = validateConfig({ agent: "grok", agentTimeoutMs: 60_000 });

    expect(validPositive.valid).toBe(true);
  });

  test("validates notifications config", () => {
    const validNotifications = validateConfig({
      agent: "grok",
      notifications: {
        systemNotification: true,
        webhookUrl: "https://example.com/webhook",
      },
    });

    expect(validNotifications.valid).toBe(true);

    const invalidWebhookUrl = validateConfig({
      agent: "grok",
      notifications: {
        webhookUrl: "not-a-url",
      },
    });

    expect(invalidWebhookUrl.valid).toBe(false);

    const invalidProtocol = validateConfig({
      agent: "grok",
      notifications: {
        webhookUrl: "ftp://example.com",
      },
    });

    expect(invalidProtocol.valid).toBe(false);
  });

  test("validates memory config", () => {
    const validMemory = validateConfig({
      agent: "grok",
      memory: {
        enableGarbageCollectionHints: true,
        maxOutputBufferBytes: 1_048_576,
        memoryWarningThresholdMb: 500,
      },
    });

    expect(validMemory.valid).toBe(true);

    const invalidBuffer = validateConfig({
      agent: "grok",
      memory: {
        maxOutputBufferBytes: -100,
      },
    });

    expect(invalidBuffer.valid).toBe(false);
  });

  test("adds warning when stuckThresholdMs >= agentTimeoutMs", () => {
    const result = validateConfig({
      agent: "grok",
      agentTimeoutMs: 30_000,
      stuckThresholdMs: 60_000,
    });

    expect(result.valid).toBe(true);
    expect(result.warnings.some((warning) => warning.field === "stuckThresholdMs")).toBe(true);
  });

  test("adds warning when maxRetries is very high", () => {
    const result = validateConfig({
      agent: "grok",
      maxRetries: 15,
    });

    expect(result.valid).toBe(true);
    expect(result.warnings.some((warning) => warning.field === "maxRetries")).toBe(true);
  });

  test("adds warning when retryDelayMs is very low", () => {
    const result = validateConfig({
      agent: "grok",
      retryDelayMs: 500,
    });

    expect(result.valid).toBe(true);
    expect(result.warnings.some((warning) => warning.field === "retryDelayMs")).toBe(true);
  });

  test("adds warning when agentTimeoutMs is less than 1 minute", () => {
    const result = validateConfig({
      agent: "grok",
      agentTimeoutMs: 30_000,
    });

    expect(result.valid).toBe(true);
    expect(result.warnings.some((warning) => warning.field === "agentTimeoutMs")).toBe(true);
  });
});

describe("applyDefaults", () => {
  test("applies all defaults to empty config", () => {
    const result = applyDefaults({});

    expect(result.agent).toBe(CONFIG_DEFAULTS.agent);
    expect(result.maxRetries).toBe(CONFIG_DEFAULTS.maxRetries);
    expect(result.retryDelayMs).toBe(CONFIG_DEFAULTS.retryDelayMs);
    expect(result.logFilePath).toBeUndefined();
    expect(result.agentTimeoutMs).toBe(CONFIG_DEFAULTS.agentTimeoutMs);
    expect(result.stuckThresholdMs).toBe(CONFIG_DEFAULTS.stuckThresholdMs);
  });

  test("preserves provided values", () => {
    const result = applyDefaults({
      agent: "claude",
      model: "claude-sonnet-4-5",
      maxRetries: 10,
    });

    expect(result.agent).toBe("claude");
    expect(result.model).toBe("claude-sonnet-4-5");
    expect(result.maxRetries).toBe(10);
  });

  test("resolves the legacy relative log path from the user home directory", () => {
    const result = applyDefaults({ logFilePath: ".ralph/ralph.log" });

    expect(result.logFilePath).toBe(join(homedir(), ".ralph", "ralph.log"));
  });

  test("resolves other relative log paths from the user home directory", () => {
    const result = applyDefaults({ logFilePath: "logs/custom.log" });

    expect(result.logFilePath).toBe(join(homedir(), "logs", "custom.log"));
  });

  test("preserves absolute log paths", () => {
    const absoluteLogFilePath = "/tmp/ralph-custom.log";
    const result = applyDefaults({ logFilePath: absoluteLogFilePath });

    expect(result.logFilePath).toBe(absoluteLogFilePath);
  });

  test("merges notifications config with defaults", () => {
    const result = applyDefaults({
      notifications: {
        systemNotification: true,
      },
    });

    expect(result.notifications?.systemNotification).toBe(true);
    expect(result.notifications?.webhookUrl).toBeUndefined();
  });

  test("merges memory config with defaults", () => {
    const result = applyDefaults({
      memory: {
        maxOutputBufferBytes: 2_000_000,
      },
    });

    expect(result.memory?.maxOutputBufferBytes).toBe(2_000_000);
  });

  test("preserves optional fields when provided", () => {
    const result = applyDefaults({
      lastUpdateCheck: 1_234_567_890,
      skipVersion: "1.0.0",
    });

    expect(result.lastUpdateCheck).toBe(1_234_567_890);
    expect(result.skipVersion).toBe("1.0.0");
  });
});

describe("formatValidationErrors", () => {
  test("formats errors correctly", () => {
    const result = formatValidationErrors({
      errors: [
        { field: "agent", message: "is required" },
        { field: "maxRetries", message: "must be a number", value: "invalid" },
      ],
      valid: false,
      warnings: [],
    });

    expect(result).toContain("Configuration validation failed");
    expect(result).toContain("agent: is required");
    expect(result).toContain('maxRetries: must be a number (got: "invalid")');
  });

  test("formats warnings correctly", () => {
    const result = formatValidationErrors({
      errors: [],
      valid: true,
      warnings: [{ field: "maxRetries", message: "is very high", value: 15 }],
    });

    expect(result).toContain("Configuration warnings");
    expect(result).toContain("maxRetries: is very high");
  });

  test("includes hints in verbose mode", () => {
    const result = formatValidationErrors(
      {
        errors: [{ field: "agent", message: "is required" }],
        valid: false,
        warnings: [],
      },
      true,
    );

    expect(result).toContain("Hint:");
  });

  test("returns empty string for valid config with no warnings", () => {
    const result = formatValidationErrors({
      errors: [],
      valid: true,
      warnings: [],
    });

    expect(result).toBe("");
  });
});

describe("getConfigSummary", () => {
  test("generates summary for minimal config", () => {
    const config: RalphConfig = {
      agent: "grok",
    };
    const summary = getConfigSummary(config);

    expect(summary).toContain("Agent Settings:");
    expect(summary).toContain("grok");
    expect(summary).toContain("Model:              default");
    expect(summary).toContain("Retry Settings:");
    expect(summary).toContain("Timeout Settings:");
    expect(summary).toContain("Logging:");
    expect(summary).toContain("Notifications:");
    expect(summary).toContain("Memory Management:");
  });

  test("includes selected model in summary", () => {
    const config: RalphConfig = {
      agent: "claude",
      model: "claude-sonnet-4-5",
    };
    const summary = getConfigSummary(config);

    expect(summary).toContain("Model:              claude-sonnet-4-5");
  });

  test("shows disabled timeouts correctly", () => {
    const config: RalphConfig = {
      agent: "grok",
      agentTimeoutMs: 0,
      stuckThresholdMs: 0,
    };
    const summary = getConfigSummary(config);

    expect(summary).toContain("Agent Timeout:      disabled");
    expect(summary).toContain("Stuck Threshold:    disabled");
  });

  test("formats time values correctly", () => {
    const config: RalphConfig = {
      agent: "grok",
      agentTimeoutMs: 600_000,
      retryDelayMs: 5000,
    };
    const summary = getConfigSummary(config);

    expect(summary).toContain("10m");
    expect(summary).toContain("5s");
  });
});

describe("getConfigWithMigratedAgent", () => {
  test("migrates the legacy cursor agent to grok and keeps other settings", () => {
    expect(getConfigWithMigratedAgent({ agent: "cursor", model: "composer-2.5" })).toEqual({
      agent: "grok",
      model: "composer-2.5",
    });
  });

  test("returns configs without a legacy agent unchanged", () => {
    const config = { agent: "claude" };

    expect(getConfigWithMigratedAgent(config)).toBe(config);
    expect(getConfigWithMigratedAgent(null)).toBeNull();
  });
});

describe("getAgentCommand", () => {
  test("runs the grok CLI headlessly with the prompt flag last", () => {
    expect(getAgentCommand("grok", "grok-4.7")).toEqual([
      "grok",
      "--always-approve",
      "--output-format",
      "stream-json",
      "--model",
      "grok-4.7",
      "-p",
    ]);
  });

  test("places the model before the agy print flag so the prompt follows it", () => {
    expect(getAgentCommand("agy", "gemini-4-neon-high")).toEqual([
      "agy",
      "--dangerously-skip-permissions",
      "--output-format",
      "stream-json",
      "--model",
      "gemini-4-neon-high",
      "--print",
    ]);
  });

  test("runs opencode non-interactively with JSON events and the provider-qualified model", () => {
    expect(getAgentCommand("opencode", "anthropic/claude-sonnet-4-5")).toEqual([
      "opencode",
      "run",
      "--format",
      "json",
      "--auto",
      "--model",
      "anthropic/claude-sonnet-4-5",
    ]);
  });

  test("runs t3 threads in the current project and splits the provider-qualified model", () => {
    expect(getAgentCommand("t3", "claudeAgent/claude-sonnet-4-5")).toEqual([
      "t3",
      "thread",
      "start",
      "--wait",
      "--json",
      "--provider",
      "claudeAgent",
      "--model",
      "claude-sonnet-4-5",
      ".",
    ]);
    expect(getAgentCommand("t3")).toEqual(["t3", "thread", "start", "--wait", "--json", "."]);
  });

  test("keeps the model as the last argument for agents without a prompt flag", () => {
    expect(getAgentCommand("codex", "gpt-5")).toEqual([
      "codex",
      "exec",
      "--full-auto",
      "--json",
      "--model",
      "gpt-5",
    ]);
  });
});
