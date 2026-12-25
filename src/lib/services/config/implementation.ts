import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { writeFileIdempotent } from "../../idempotency.ts";
import {
  GLOBAL_CONFIG_PATH,
  ensureGlobalRalphDirExists,
  ensureProjectDirExists,
  getProjectConfigPath,
} from "../../paths.ts";
import {
  AGENT_COMMANDS,
  CONFIG_DEFAULTS,
  DEFAULT_CONFIG,
  PROMPT_FLAG_ARGUMENTS_BY_AGENT_TYPE,
  T3_PROVIDER_QUALIFIED_MODEL_PATTERN,
} from "./constants.ts";
import type { AgentType, ConfigService, RalphConfig } from "./types.ts";
import { getConfigWithMigratedAgent, isPartialRalphConfig } from "./validation.ts";

function getResolvedLogFilePath(maybeLogFilePath: string | undefined): string | undefined {
  if (maybeLogFilePath === undefined) {
    return undefined;
  }

  return resolve(homedir(), maybeLogFilePath);
}

export function applyDefaults(config: Partial<RalphConfig>): RalphConfig {
  const defaults = CONFIG_DEFAULTS;

  return {
    agent: config.agent ?? defaults.agent,
    model: config.model,
    agentTimeoutMs: config.agentTimeoutMs ?? defaults.agentTimeoutMs,
    branchMode: config.branchMode,
    gitProvider: config.gitProvider,
    hasAcknowledgedWarning: config.hasAcknowledgedWarning,
    lastUpdateCheck: config.lastUpdateCheck,
    learningEnabled: config.learningEnabled ?? defaults.learningEnabled,
    logFilePath: getResolvedLogFilePath(config.logFilePath),
    maxDecompositionsPerTask: config.maxDecompositionsPerTask ?? defaults.maxDecompositionsPerTask,
    maxOutputHistoryBytes: config.maxOutputHistoryBytes ?? defaults.maxOutputHistoryBytes,
    maxRetries: config.maxRetries ?? defaults.maxRetries,
    maxRuntimeMs: config.maxRuntimeMs,
    memory: config.memory ? { ...defaults.memory, ...config.memory } : defaults.memory,
    notifications: config.notifications
      ? { ...defaults.notifications, ...config.notifications }
      : defaults.notifications,
    retryDelayMs: config.retryDelayMs ?? defaults.retryDelayMs,
    retryWithContext: config.retryWithContext ?? defaults.retryWithContext,
    skipVersion: config.skipVersion,
    stuckThresholdMs: config.stuckThresholdMs ?? defaults.stuckThresholdMs,
    technicalDebtReview: config.technicalDebtReview,
    verification: config.verification
      ? { ...defaults.verification, ...config.verification }
      : defaults.verification,
    workflowMode: config.workflowMode,
  };
}

export function getProjectSettings(
  globalConfig: RalphConfig,
  project: Partial<RalphConfig>,
): RalphConfig {
  return applyDefaults({
    ...globalConfig,
    ...project,
    memory: { ...globalConfig.memory, ...project.memory },
    notifications: { ...globalConfig.notifications, ...project.notifications },
    verification: {
      ...CONFIG_DEFAULTS.verification,
      ...globalConfig.verification,
      ...project.verification,
    },
    technicalDebtReview: project.technicalDebtReview
      ? { ...globalConfig.technicalDebtReview, ...project.technicalDebtReview }
      : globalConfig.technicalDebtReview,
    branchMode: project.branchMode
      ? { ...globalConfig.branchMode, ...project.branchMode }
      : globalConfig.branchMode,
  });
}

function getT3ModelArguments(model: string): string[] {
  const [, providerInstanceId, modelSlug] = model.match(T3_PROVIDER_QUALIFIED_MODEL_PATTERN) ?? [];

  if (!providerInstanceId || !modelSlug) {
    return ["--model", model];
  }

  return ["--provider", providerInstanceId, "--model", modelSlug];
}

function getModelArguments(agentType: AgentType, model?: string): string[] {
  if (!model) {
    return [];
  }

  if (agentType === "t3") {
    return getT3ModelArguments(model);
  }

  return ["--model", model];
}

export function getAgentCommand(agentType: AgentType, model?: string): string[] {
  return [
    ...AGENT_COMMANDS[agentType],
    ...getModelArguments(agentType, model),
    ...PROMPT_FLAG_ARGUMENTS_BY_AGENT_TYPE[agentType],
  ];
}

function persistMigratedConfig(path: string, migratedConfig: unknown): void {
  try {
    writeFileIdempotent(path, JSON.stringify(migratedConfig, null, 2));
  } catch {
    // The migrated config is still used in memory when the file is read-only.
  }
}

function readConfig<Result>(
  path: string,
  transform: (config: Partial<RalphConfig>) => Result,
): Result | null {
  if (!existsSync(path)) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    const migrated = getConfigWithMigratedAgent(parsed);

    if (migrated !== parsed) {
      persistMigratedConfig(path, migrated);
    }

    return isPartialRalphConfig(migrated) ? transform(migrated) : null;
  } catch {
    return null;
  }
}

export function getGlobalConfigPath(): string {
  return GLOBAL_CONFIG_PATH;
}

export function createConfigService(): ConfigService {
  const cache: { global?: RalphConfig; effective?: RalphConfig } = {};

  const configService: ConfigService = {
    acknowledgeWarning(): void {
      const config = configService.loadGlobal();

      configService.saveGlobal({ ...config, hasAcknowledgedWarning: true });
    },

    get(): RalphConfig {
      return cache.effective ?? configService.load();
    },

    getEffective(): {
      global: Partial<RalphConfig> | null;
      project: Partial<RalphConfig> | null;
      effective: RalphConfig;
    } {
      return {
        effective: configService.get(),
        global: configService.loadGlobalRaw(),
        project: configService.loadProjectRaw(),
      };
    },

    globalConfigExists(): boolean {
      return existsSync(GLOBAL_CONFIG_PATH);
    },

    hasAcknowledgedWarning(): boolean {
      const rawConfig = configService.loadGlobalRaw();

      return rawConfig?.hasAcknowledgedWarning === true;
    },

    invalidate(): void {
      delete cache.effective;
    },

    invalidateAll(): void {
      delete cache.global;
      delete cache.effective;
    },

    load(): RalphConfig {
      const globalConfig = configService.loadGlobal();
      cache.effective =
        readConfig(getProjectConfigPath(), (project) =>
          getProjectSettings(globalConfig, project),
        ) ?? globalConfig;

      return cache.effective;
    },

    loadGlobal(): RalphConfig {
      cache.global ??=
        readConfig(GLOBAL_CONFIG_PATH, (global) =>
          applyDefaults({ ...DEFAULT_CONFIG, ...global }),
        ) ?? applyDefaults(DEFAULT_CONFIG);

      return cache.global;
    },

    loadGlobalRaw(): Partial<RalphConfig> | null {
      return readConfig(GLOBAL_CONFIG_PATH, (config) => config);
    },

    loadProjectRaw(): Partial<RalphConfig> | null {
      return readConfig(getProjectConfigPath(), (config) => config);
    },

    saveGlobal(config: RalphConfig): void {
      ensureGlobalRalphDirExists();
      writeFileIdempotent(GLOBAL_CONFIG_PATH, JSON.stringify(config, null, 2));
      configService.invalidateAll();
    },

    saveProject(config: RalphConfig): void {
      ensureProjectDirExists();
      writeFileIdempotent(getProjectConfigPath(), JSON.stringify(config, null, 2));
      configService.invalidate();
    },
  };

  return configService;
}
