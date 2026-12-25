import { afterEach, describe, expect, test } from "bun:test";
import {
  clearCurrentModelCache,
  clearModelCatalogCache,
  getCurrentModelFromAgent,
  getModelsForAgent,
} from "@/lib/services/index.ts";

describe("getModelsForAgent", () => {
  afterEach(() => {
    clearCurrentModelCache();
    clearModelCatalogCache();
  });

  test("returns models from JSON output for agy", async () => {
    const result = await getModelsForAgent("agy", {
      commandExecutor: async (commandArguments) => ({
        commandArguments,
        exitCode: 0,
        stdout: JSON.stringify({ models: ["auto", "gpt-5-codex", "gpt-5.1"] }),
        stderr: "",
      }),
      forceRefresh: true,
    });

    expect(result.success).toBe(true);
    expect(result.catalog?.models).toEqual(["auto", "gpt-5-codex", "gpt-5.1"]);
    expect(result.catalog?.source).toBe("live");
  });

  test("returns helpful error when no commands yield models", async () => {
    const result = await getModelsForAgent("grok", {
      commandExecutor: async (commandArguments) => ({
        commandArguments,
        exitCode: 1,
        stdout: "",
        stderr: "failed",
      }),
      forceRefresh: true,
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("Unable to discover models for grok");
    expect(result.error).toContain("grok models");
  });

  test("does not treat plain product names as model ids", async () => {
    const result = await getModelsForAgent("agy", {
      commandExecutor: async (commandArguments) => ({
        commandArguments,
        exitCode: 0,
        stdout: "Codex\nModels\n",
        stderr: "",
      }),
      forceRefresh: true,
    });

    expect(result.success).toBe(false);
  });

  test("returns the live model list from Codex app-server", async () => {
    const commandCalls: string[] = [];
    const result = await getModelsForAgent("codex", {
      commandExecutor: async (commandArguments) => {
        commandCalls.push(commandArguments.join(" "));

        return {
          commandArguments,
          exitCode: 1,
          stdout: "",
          stderr: "should not be called",
        };
      },
      codexModelDiscoverer: async () => ["gpt-6-astra", "gpt-5.6-sol"],
      forceRefresh: true,
    });

    expect(result.success).toBe(true);
    expect(result.catalog?.source).toBe("live");
    expect(result.catalog?.models).toEqual(["gpt-6-astra", "gpt-5.6-sol"]);
    expect(commandCalls).toEqual([]);
  });

  test("does not substitute a static Codex catalog when live discovery fails", async () => {
    const result = await getModelsForAgent("codex", {
      codexModelDiscoverer: async () => {
        throw new Error("app-server unavailable");
      },
      forceRefresh: true,
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("app-server unavailable");
  });

  test("returns claude fallback aliases without probing unsupported subcommands", async () => {
    const commandCalls: string[] = [];
    const result = await getModelsForAgent("claude", {
      commandExecutor: async (commandArguments) => {
        commandCalls.push(commandArguments.join(" "));

        return {
          commandArguments,
          exitCode: 1,
          stdout: "",
          stderr: "failed",
        };
      },
      forceRefresh: true,
    });

    expect(result.success).toBe(true);
    expect(result.catalog?.source).toBe("fallback");
    expect(result.catalog?.models).toEqual(["sonnet", "opus"]);
    expect(commandCalls).toEqual([]);
  });

  test("returns the model ids listed by agy models", async () => {
    const commandCalls: string[] = [];
    const result = await getModelsForAgent("agy", {
      commandExecutor: async (commandArguments) => {
        commandCalls.push(commandArguments.join(" "));

        return {
          commandArguments,
          exitCode: 0,
          stdout:
            "gemini-4-neon-high\tGemini Neon (High)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n",
          stderr: "Fetching available models...\n",
        };
      },
      forceRefresh: true,
    });

    expect(commandCalls).toEqual(["agy models"]);
    expect(result.success).toBe(true);
    expect(result.catalog?.models).toEqual(["gemini-4-neon-high", "claude-opus-5-5-low"]);
    expect(result.catalog?.source).toBe("live");
  });

  test("returns the provider-qualified model ids listed by opencode models", async () => {
    const commandCalls: string[] = [];
    const result = await getModelsForAgent("opencode", {
      commandExecutor: async (commandArguments) => {
        commandCalls.push(commandArguments.join(" "));

        return {
          commandArguments,
          exitCode: 0,
          stdout:
            "opencode/big-pickle\nanthropic/claude-sonnet-4-5\nopenrouter/meta-llama/llama-3.3-70b:free\n\nWarning: something\n",
          stderr: "",
        };
      },
      forceRefresh: true,
    });

    expect(commandCalls).toEqual(["opencode models"]);
    expect(result.success).toBe(true);
    expect(result.catalog?.models).toEqual([
      "opencode/big-pickle",
      "anthropic/claude-sonnet-4-5",
      "openrouter/meta-llama/llama-3.3-70b:free",
    ]);
    expect(result.catalog?.source).toBe("live");
  });

  test("parses the Grok Build model list with the default model first", async () => {
    const result = await getModelsForAgent("grok", {
      commandExecutor: async (commandArguments) => ({
        commandArguments,
        exitCode: 0,
        stdout: [
          "You are logged in with cursor.com.",
          "",
          "Default model: grok-4.7",
          "",
          "Available models:",
          "  - default",
          "  - composer-2.5",
          "  * grok-4.7 (default)",
          "  - claude-opus-5-5",
        ].join("\n"),
        stderr: "",
      }),
      forceRefresh: true,
    });

    expect(result.success).toBe(true);
    expect(result.catalog?.models).toEqual(["grok-4.7", "composer-2.5", "claude-opus-5-5"]);
  });

  test("resolves the Grok Build default model as the current model", async () => {
    await getModelsForAgent("grok", {
      commandExecutor: async (commandArguments) => ({
        commandArguments,
        exitCode: 0,
        stdout: "  - composer-2.5\n  * grok-4.7 (default)\n",
        stderr: "",
      }),
      forceRefresh: true,
    });

    expect(await getCurrentModelFromAgent("grok")).toBe("grok-4.7");
  });

  test("parses clean model ids from noisy text output", async () => {
    const result = await getModelsForAgent("agy", {
      commandExecutor: async (commandArguments) => ({
        commandArguments,
        exitCode: 0,
        stdout:
          "composer-1.5\ncomposer-1\ngpt-5.3-codex-fast\n4.6ude\n4.5s-4.5\ngpt-5.2-high\nsonnet-4.5\n",
        stderr: "",
      }),
      forceRefresh: true,
    });

    expect(result.success).toBe(true);
    expect(result.catalog?.models).toEqual([
      "composer-1.5",
      "composer-1",
      "gpt-5.3-codex-fast",
      "gpt-5.2-high",
      "sonnet-4.5",
    ]);
  });

  test("resolves a current model for claude from catalog fallback", async () => {
    const currentModel = await getCurrentModelFromAgent("claude");

    expect(currentModel).toBe("sonnet");
  });

  test("resolves a current model for codex from its live catalog", async () => {
    const result = await getModelsForAgent("codex", {
      codexModelDiscoverer: async () => ["gpt-6-astra", "gpt-5.6-sol"],
      forceRefresh: true,
    });
    const currentModel = await getCurrentModelFromAgent("codex");

    expect(result.success).toBe(true);
    expect(currentModel).toBe("gpt-6-astra");
  });
});
