import { create } from "zustand";
import { eventBus } from "@/lib/events.ts";
import { parseDecompositionRequest } from "@/lib/decomposition.ts";
import { AgentRunner, type AgentRunResult } from "@/lib/agent.ts";
import type { AgentPhase } from "@/lib/agent-phase.ts";
import { detectPhaseFromOutput } from "@/lib/agent-phase.ts";
import { DEFAULTS } from "@/lib/constants/defaults.ts";
import { GIT_STATS_POLL_INTERVAL_MS, OUTPUT_THROTTLE_MS } from "@/lib/constants/ui.ts";
import { getErrorMessage } from "@/lib/errors.ts";
import type { GitDiffStats } from "@/lib/git-stats.ts";
import { getGitStatusStats } from "@/lib/git-stats.ts";
import { getLogger } from "@/lib/logger.ts";
import { truncateUtf8 } from "@/lib/output-buffer.ts";
import { isGitRepository } from "@/lib/paths.ts";
import { buildPrompt } from "@/lib/prompt.ts";
import { AgentProcessManager, getConfigService, getPrdService } from "@/lib/services/index.ts";

interface AgentStoreDependencies {
  setPhase: (phase: AgentPhase) => void;
  setFileChanges: (stats: GitDiffStats) => void;
  resetStatus: () => void;
}

let agentStoreDependencies: AgentStoreDependencies | null = null;

export function setAgentStoreDependencies(dependencies: AgentStoreDependencies): void {
  agentStoreDependencies = dependencies;
}

function getAgentStoreDependencies(): AgentStoreDependencies {
  if (!agentStoreDependencies) {
    throw new Error(
      "AgentStore dependencies not initialized. Call setAgentStoreDependencies first.",
    );
  }

  return agentStoreDependencies;
}

interface AgentState {
  output: string;
  isStreaming: boolean;
  isComplete: boolean;
  exitCode: number | null;
  error: string | null;
  retryCount: number;
  isRetrying: boolean;
}

interface AgentActions {
  start: (specificTask?: string | null) => Promise<void>;
  stop: () => void;
  reset: () => void;
  setOutput: (output: string) => void;
  clearOutput: () => void;
}

type AgentStore = AgentState & AgentActions;

const INITIAL_STATE: AgentState = {
  error: null,
  exitCode: null,
  isComplete: false,
  isRetrying: false,
  isStreaming: false,
  output: "",
  retryCount: 0,
};

const OUTPUT_PREVIEW_LENGTH = 500;

function publishResult(result: AgentRunResult): void {
  const { exitCode, retryContexts, output, retryCount, isComplete } = result;

  if (!result.success) {
    eventBus.emit("agent:error", {
      error: result.error ?? "Unknown error",
      exitCode,
      isFatal: true,
      retryContexts,
    });

    return;
  }

  const decomposition = parseDecompositionRequest(output);
  eventBus.emit("agent:complete", {
    decompositionRequest: decomposition.request ?? undefined,
    hasDecompositionRequest: decomposition.detected,
    exitCode,
    retryContexts,
    retryCount,
    isComplete,
    outputLength: output.length,
    outputPreview: output.slice(0, OUTPUT_PREVIEW_LENGTH),
  });
}

export const useAgentStore = create<AgentStore>((set, get) => ({
  ...INITIAL_STATE,

  clearOutput: () => {
    set({ output: "" });
  },

  reset: () => {
    AgentProcessManager.reset();
    getAgentStoreDependencies().resetStatus();
    set(INITIAL_STATE);
  },

  setOutput: (output: string) => {
    const config = getConfigService().get();
    const truncatedOutput = truncateUtf8(
      output,
      config.maxOutputHistoryBytes ?? DEFAULTS.maxOutputBufferBytes,
    );

    const detectedPhase = detectPhaseFromOutput(output);

    getAgentStoreDependencies().setPhase(detectedPhase);

    set({ output: truncatedOutput });
  },

  start: async (specificTask?: string | null) => {
    set({
      ...INITIAL_STATE,
      isStreaming: true,
    });

    const dependencies = getAgentStoreDependencies();

    dependencies.resetStatus();
    dependencies.setPhase("starting");

    const config = getConfigService().get();
    const logger = getLogger({ logFilePath: config.logFilePath });
    const instructions = getPrdService().loadInstructions();
    const isInGitRepo = isGitRepository();
    const prompt = buildPrompt({ instructions, isGitRepository: isInGitRepo, specificTask });

    const retry: { timer?: ReturnType<typeof setTimeout> } = {};
    const agentRunner = new AgentRunner({
      agentType: config.agent,
      model: config.model,
      logFilePath: config.logFilePath,
      maxOutputBufferBytes: config.memory?.maxOutputBufferBytes,
      maxRetries: config.maxRetries ?? DEFAULTS.maxRetries,
      onOutput: get().setOutput,
      onRetry: (count, max, delay) => {
        logger.logAgentRetry(count, max, delay);
        set({
          isRetrying: true,
          retryCount: count,
          output: "",
        });
        retry.timer = setTimeout(() => {
          if (!agentRunner.isAborted()) {
            set({ isRetrying: false });
          }
        }, delay);
      },
      outputThrottleMs: OUTPUT_THROTTLE_MS,
      retryDelayMs: config.retryDelayMs ?? DEFAULTS.retryDelayMs,
      retryWithContext: config.retryWithContext ?? DEFAULTS.retryWithContext,
      stuckThresholdMs: config.stuckThresholdMs ?? DEFAULTS.stuckThresholdMs,
      timeoutMs: config.agentTimeoutMs ?? DEFAULTS.agentTimeoutMs,
    });

    const gitStatsInterval = setInterval(() => {
      const stats = getGitStatusStats();

      getAgentStoreDependencies().setFileChanges(stats);
    }, GIT_STATS_POLL_INTERVAL_MS);

    try {
      const agentRunResult = await agentRunner.run(prompt);

      if (agentRunner.isAborted()) {
        return;
      }

      set({
        error: agentRunResult.success ? null : (agentRunResult.error ?? "Unknown error"),
        exitCode: agentRunResult.exitCode,
        isComplete: agentRunResult.isComplete,
        isRetrying: false,
        isStreaming: false,
        retryCount: agentRunResult.retryCount,
      });
      publishResult(agentRunResult);
    } catch (error) {
      if (agentRunner.isAborted()) {
        return;
      }

      const errorMessage = getErrorMessage(error);

      logger.error("Unexpected error during agent execution", { error: errorMessage });
      set({
        error: errorMessage,
        isRetrying: false,
        isStreaming: false,
      });
      eventBus.emit("agent:error", { error: errorMessage, exitCode: null, isFatal: true });
    } finally {
      clearInterval(gitStatsInterval);
      clearTimeout(retry.timer);

      if (!agentRunner.isAborted()) {
        dependencies.setPhase("idle");
      }
    }
  },

  stop: () => {
    AgentProcessManager.kill();
    getAgentStoreDependencies().setPhase("idle");
    set({
      isRetrying: false,
      isStreaming: false,
    });
  },
}));
