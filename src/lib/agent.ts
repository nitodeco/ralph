import { ownedChildren } from "@/lib/application-lifecycle.ts";
import { setTimeout as wait } from "node:timers/promises";
import { OutputBuffer } from "./output-buffer.ts";
import { DEFAULT_MAX_OUTPUT_BUFFER_BYTES } from "./services/config/constants.ts";
import { parseStreamJsonLine } from "@/lib/agent-stream.ts";
import { DEFAULTS } from "@/lib/constants/defaults.ts";
import {
  MAX_STUCK_CHECK_INTERVAL_MS,
  PROCESS_EXIT_TIMEOUT_MS,
  STUCK_CHECK_INTERVAL_DIVISOR,
} from "@/lib/constants/ui.ts";
import type { AgentType, IterationLogRetryContext } from "@/types.ts";
import { createCompletionDetector } from "./completion-detector.ts";
import { parseDecompositionRequest } from "./decomposition.ts";
import {
  ErrorCode,
  categorizeAgentErrorFull,
  createError,
  formatErrorCompact,
  getErrorMessage,
} from "./errors.ts";
import { eventBus } from "./events.ts";
import { type FailureAnalysis, analyzeFailure, generateRetryContext } from "./failure-analyzer.ts";
import { getLogger } from "./logger.ts";
import { COMPLETION_MARKER } from "./prompt.ts";
import { AgentProcessManager } from "./services/AgentProcessManager.ts";
import { getAgentCommand } from "./services/index.ts";
import { calculateRetryDelay, createThrottledFunction, withTimeout } from "./utils.ts";

export interface RunAgentWithPromptOptions {
  prompt: string;
  agentType: AgentType;
  model?: string;
  onOutput?: (chunk: string) => void;
}

export interface RunAgentWithPromptResult {
  promise: Promise<string>;
  abort: () => void;
}

export function runAgentWithPrompt({
  prompt,
  agentType,
  model,
  onOutput,
}: RunAgentWithPromptOptions): RunAgentWithPromptResult {
  const baseCommand = getAgentCommand(agentType, model);
  let isAborted = false;
  let forceKillTimeout: ReturnType<typeof setTimeout> | null = null;

  const agentProcess = Bun.spawn([...baseCommand, prompt], {
    stderr: "ignore",
    stdin: null,
    stdout: "pipe",
  });
  ownedChildren.track(agentProcess);

  const clearForceKillTimeout = () => {
    if (forceKillTimeout !== null) {
      clearTimeout(forceKillTimeout);
      forceKillTimeout = null;
    }
  };

  const abort = () => {
    isAborted = true;

    try {
      agentProcess.kill("SIGTERM");
    } catch {
      // Process may have already exited
    }

    clearForceKillTimeout();
    forceKillTimeout = setTimeout(() => {
      try {
        agentProcess.kill("SIGKILL");
      } catch {
        // Process may have already exited
      }

      forceKillTimeout = null;
    }, 1000);
  };

  const promise = (async (): Promise<string> => {
    const parsedOutputChunks: string[] = [];
    const stdoutReader = agentProcess.stdout.getReader();
    const decoder = new TextDecoder();
    let lineBuffer = "";

    try {
      while (!isAborted) {
        const { done, value } = await stdoutReader.read();

        if (done) {
          break;
        }

        const text = decoder.decode(value, { stream: true });

        lineBuffer += text;

        const lines = lineBuffer.split("\n");

        lineBuffer = lines.pop() ?? "";

        for (const line of lines) {
          const parsedText = parseStreamJsonLine(line);

          if (parsedText) {
            parsedOutputChunks.push(parsedText);

            if (onOutput) {
              onOutput(parsedText);
            }
          }
        }
      }

      lineBuffer += decoder.decode();

      if (lineBuffer && !isAborted) {
        const parsedText = parseStreamJsonLine(lineBuffer);

        if (parsedText) {
          parsedOutputChunks.push(parsedText);

          if (onOutput) {
            onOutput(parsedText);
          }
        }
      }

      const exitCode = await agentProcess.exited;

      if (isAborted) {
        throw new Error("Agent generation was cancelled");
      }

      if (exitCode !== 0) {
        throw new Error(`Agent exited with code ${exitCode}`);
      }
    } finally {
      clearForceKillTimeout();

      try {
        await stdoutReader.cancel();
      } catch {
        // Stream may already be closed
      }

      try {
        stdoutReader.releaseLock();
      } catch {
        // Reader lock may already be released
      }
    }

    return parsedOutputChunks.join("");
  })();

  return { abort, promise };
}

export interface AgentRunnerConfig {
  agentType: AgentType;
  model?: string;
  timeoutMs?: number;
  stuckThresholdMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  retryWithContext?: boolean;
  outputThrottleMs?: number;
  maxOutputBufferBytes?: number;
  logFilePath?: string;
  onOutput: (output: string) => void;
  onRetry?: (count: number, max: number, delay: number, reason: string) => void;
  emitEvents?: boolean;
}

export interface AgentRunResult {
  success: boolean;
  exitCode: number | null;
  output: string;
  isComplete: boolean;
  error?: string;
  retryCount: number;
  isFatal?: boolean;
  retryContexts?: IterationLogRetryContext[];
}

export class AgentRunner {
  private config: AgentRunnerConfig;
  private maybeRunSignal?: AbortSignal;

  constructor(config: AgentRunnerConfig) {
    this.config = config;
  }

  async run(prompt: string): Promise<AgentRunResult> {
    AgentProcessManager.reset();
    const signal = AgentProcessManager.getRunSignal();
    this.maybeRunSignal = signal;

    const maxRetries = this.config.maxRetries ?? DEFAULTS.maxRetries;
    const retryDelayMs = this.config.retryDelayMs ?? DEFAULTS.retryDelayMs;
    const retryWithContext = this.config.retryWithContext ?? DEFAULTS.retryWithContext;
    const outputThrottleMs = this.config.outputThrottleMs ?? 100;
    const logger = getLogger({ logFilePath: this.config.logFilePath });
    const retryContexts: IterationLogRetryContext[] = [];
    const runState = { retryCount: 0 };
    let currentRetryContext: string | null = null;

    while (runState.retryCount <= maxRetries && !signal.aborted) {
      const runAttemptResult = await this.runOnce({
        signal,
        additionalContext: currentRetryContext,
        outputThrottleMs,
        prompt,
      });

      if (runAttemptResult.success || signal.aborted) {
        const finalResult: AgentRunResult = {
          ...runAttemptResult,
          retryContexts: retryContexts.length > 0 ? retryContexts : undefined,
          retryCount: runState.retryCount,
        };

        if (this.config.emitEvents && !signal.aborted) {
          const OUTPUT_PREVIEW_LENGTH = 500;
          const decompositionResult = parseDecompositionRequest(runAttemptResult.output);

          eventBus.emit("agent:complete", {
            decompositionRequest: decompositionResult.request ?? undefined,
            exitCode: runAttemptResult.exitCode,
            hasDecompositionRequest: decompositionResult.detected,
            isComplete: runAttemptResult.isComplete,
            outputLength: runAttemptResult.output.length,
            outputPreview: runAttemptResult.output.slice(0, OUTPUT_PREVIEW_LENGTH),
            retryContexts: retryContexts.length > 0 ? retryContexts : undefined,
            retryCount: runState.retryCount,
          });
        }

        return finalResult;
      }

      const categorizedError = categorizeAgentErrorFull(
        runAttemptResult.error ?? "",
        runAttemptResult.exitCode,
      );

      if (categorizedError.category === "fatal") {
        const errorWithSuggestion = categorizedError.suggestion
          ? `${categorizedError.message}\n\nSuggestion: ${categorizedError.suggestion}`
          : categorizedError.message;

        logger.error("Fatal error encountered, not retrying", {
          code: categorizedError.code,
          error: categorizedError.message,
          exitCode: runAttemptResult.exitCode,
        });

        if (this.config.emitEvents) {
          eventBus.emit("agent:error", {
            error: errorWithSuggestion,
            exitCode: runAttemptResult.exitCode,
            isFatal: true,
            retryContexts: retryContexts.length > 0 ? retryContexts : undefined,
          });
        }

        return {
          ...runAttemptResult,
          error: `Fatal error [${categorizedError.code}]: ${errorWithSuggestion}`,
          isFatal: true,
          retryContexts: retryContexts.length > 0 ? retryContexts : undefined,
          retryCount: runState.retryCount,
        };
      }

      if (runState.retryCount < maxRetries) {
        runState.retryCount += 1;
        const { retryCount: currentRetryCount } = runState;
        const delay = calculateRetryDelay(retryDelayMs, currentRetryCount - 1);

        let failureAnalysis: FailureAnalysis | null = null;

        if (retryWithContext) {
          try {
            failureAnalysis = analyzeFailure(
              runAttemptResult.error ?? "",
              runAttemptResult.output,
              runAttemptResult.exitCode,
            );
            currentRetryContext = generateRetryContext(failureAnalysis, currentRetryCount);

            const retryContextEntry: IterationLogRetryContext = {
              attemptNumber: currentRetryCount,
              contextInjected: currentRetryContext,
              failureCategory: failureAnalysis.category,
              rootCause: failureAnalysis.rootCause,
            };

            retryContexts.push(retryContextEntry);

            logger.info("Failure analysis for retry", {
              attemptNumber: currentRetryCount,
              category: failureAnalysis.category,
              rootCause: failureAnalysis.rootCause,
              suggestedApproach: failureAnalysis.suggestedApproach,
            });
          } catch (analysisError) {
            logger.warn("Failed to analyze failure, retrying without context", {
              error: getErrorMessage(analysisError),
            });
            currentRetryContext = null;
          }
        }

        if (this.config.onRetry) {
          try {
            this.config.onRetry(currentRetryCount, maxRetries, delay, categorizedError.message);
          } catch (callbackError) {
            logger.warn("onRetry callback threw an error", {
              error: getErrorMessage(callbackError),
            });
          }
        }

        try {
          await wait(delay, undefined, { signal });
        } catch (error) {
          if (!signal.aborted) {
            throw error;
          }
        }

        if (signal.aborted) {
          break;
        }
      } else {
        const maxRetriesError = createError(
          ErrorCode.AGENT_MAX_RETRIES,
          `Max retries (${maxRetries}) exceeded`,
          {
            exitCode: runAttemptResult.exitCode,
            lastError: categorizedError.message,
            retryCount: runState.retryCount,
          },
        );

        logger.error("Max retries exceeded", {
          code: maxRetriesError.code,
          exitCode: runAttemptResult.exitCode,
          lastError: categorizedError.message,
          maxRetries,
        });

        const errorMessage = maxRetriesError.suggestion
          ? `${formatErrorCompact(maxRetriesError)}\nLast error: ${categorizedError.message}\n\nSuggestion: ${maxRetriesError.suggestion}`
          : `${formatErrorCompact(maxRetriesError)}\nLast error: ${categorizedError.message}`;

        if (this.config.emitEvents) {
          eventBus.emit("agent:error", {
            error: errorMessage,
            exitCode: runAttemptResult.exitCode,
            isFatal: true,
            retryContexts: retryContexts.length > 0 ? retryContexts : undefined,
          });
        }

        return {
          ...runAttemptResult,
          error: errorMessage,
          isFatal: true,
          retryContexts: retryContexts.length > 0 ? retryContexts : undefined,
          retryCount: runState.retryCount,
        };
      }
    }

    return {
      error: "Agent execution was aborted",
      exitCode: null,
      isComplete: false,
      output: "",
      retryContexts: retryContexts.length > 0 ? retryContexts : undefined,
      retryCount: runState.retryCount,
      success: false,
    };
  }

  private async runOnce(options: {
    signal: AbortSignal;
    prompt: string;
    additionalContext?: string | null;
    outputThrottleMs: number;
  }): Promise<Omit<AgentRunResult, "retryCount" | "retryContexts">> {
    const { signal, prompt, additionalContext, outputThrottleMs } = options;
    const logger = getLogger({ logFilePath: this.config.logFilePath });
    const baseCommand = getAgentCommand(this.config.agentType, this.config.model);
    const agentTimeoutMs = this.config.timeoutMs ?? DEFAULTS.agentTimeoutMs;
    const stuckThresholdMs = this.config.stuckThresholdMs ?? DEFAULTS.stuckThresholdMs;
    const effectivePrompt = additionalContext ? `${prompt}\n\n${additionalContext}` : prompt;

    const { throttled: throttledSetOutput, flush: flushOutput } = createThrottledFunction(
      (output: string) => {
        if (!signal.aborted) {
          this.config.onOutput(output);
        }
      },
      outputThrottleMs,
    );

    logger.logAgentStart(this.config.agentType, effectivePrompt);

    const agentProcess = Bun.spawn([...baseCommand, effectivePrompt], {
      stderr: "pipe",
      stdin: null,
      stdout: "pipe",
    });
    ownedChildren.track(agentProcess);

    AgentProcessManager.setProcess(agentProcess);

    const stdoutReader = agentProcess.stdout.getReader();
    const stderrReader = agentProcess.stderr.getReader();
    const stdoutDecoder = new TextDecoder();
    const stderrDecoder = new TextDecoder();
    const completionDetector = createCompletionDetector(COMPLETION_MARKER);
    const limitInBytes = this.config.maxOutputBufferBytes ?? DEFAULT_MAX_OUTPUT_BUFFER_BYTES;
    const stdoutOutput = new OutputBuffer(limitInBytes);
    const stderrOutput = new OutputBuffer(limitInBytes);
    let lineBuffer = "";
    let lastParsedText = "";

    let lastActivityTime = Date.now();
    let timeoutTriggered = false;
    let stuckTriggered = false;

    const updateLastActivity = () => {
      lastActivityTime = Date.now();
    };

    const processStartTime = Date.now();

    const timeoutTimer =
      agentTimeoutMs > 0
        ? setTimeout(() => {
            timeoutTriggered = true;
            logger.warn("Agent timeout exceeded, killing process", {
              elapsedMs: Date.now() - processStartTime,
              timeoutMs: agentTimeoutMs,
            });

            AgentProcessManager.terminateProcess(agentProcess);
          }, agentTimeoutMs)
        : null;

    const stuckCheckInterval =
      stuckThresholdMs > 0
        ? setInterval(
            () => {
              const timeSinceLastActivity = Date.now() - lastActivityTime;

              if (
                !stuckTriggered &&
                !timeoutTriggered &&
                timeSinceLastActivity >= stuckThresholdMs
              ) {
                stuckTriggered = true;
                logger.warn("Agent appears stuck (no output), killing process", {
                  stuckThresholdMs,
                  timeSinceLastActivityMs: timeSinceLastActivity,
                });

                AgentProcessManager.terminateProcess(agentProcess);
              }
            },
            Math.min(stuckThresholdMs / STUCK_CHECK_INTERVAL_DIVISOR, MAX_STUCK_CHECK_INTERVAL_MS),
          )
        : null;

    const safeCallOutputHandler = (output: string): void => {
      try {
        throttledSetOutput(output);
      } catch (handlerError) {
        logger.warn("Output handler threw an error", {
          error: getErrorMessage(handlerError),
        });
      }
    };

    const streamState = { error: null as Error | null };

    const appendParsedText = (parsedText: string | null): void => {
      if (!parsedText || parsedText === lastParsedText) {
        return;
      }

      completionDetector.feed(parsedText);
      lastParsedText = parsedText.length <= limitInBytes ? parsedText : "";
      stdoutOutput.append(parsedText);
      safeCallOutputHandler(parsedText);
    };

    const readStdout = async () => {
      try {
        while (!signal.aborted) {
          const { done, value } = await stdoutReader.read();

          if (done) {
            break;
          }

          updateLastActivity();
          lineBuffer += stdoutDecoder.decode(value, { stream: true });

          const lines = lineBuffer.split("\n");

          lineBuffer = lines.pop() ?? "";

          for (const line of lines) {
            const parsedText = parseStreamJsonLine(line);

            appendParsedText(parsedText);
          }
        }
      } catch (error) {
        streamState.error = error instanceof Error ? error : new Error(String(error));
        logger.error("Error reading stdout stream", { error: getErrorMessage(error) });
      } finally {
        try {
          stdoutReader.releaseLock();
        } catch {
          // Reader lock may already be released
        }
      }
    };

    const readStderr = async () => {
      try {
        while (!signal.aborted) {
          const { done, value } = await stderrReader.read();

          if (done) {
            break;
          }

          updateLastActivity();
          stderrOutput.append(stderrDecoder.decode(value, { stream: true }));
        }
      } catch (error) {
        logger.warn("Error reading stderr stream", { error: getErrorMessage(error) });
      } finally {
        try {
          stderrReader.releaseLock();
        } catch {
          // Reader lock may already be released
        }
      }
    };

    let exitCode: number;

    try {
      await Promise.all([readStdout(), readStderr()]);
      lineBuffer += stdoutDecoder.decode();
      stderrOutput.append(stderrDecoder.decode());

      if (lineBuffer && !signal.aborted) {
        const parsedText = parseStreamJsonLine(lineBuffer);

        appendParsedText(parsedText);
      }
      if (streamState.error) {
        const streamErrorMessage = createError(
          ErrorCode.AGENT_STREAM_ERROR,
          `Stream read error: ${streamState.error.message}`,
          { originalError: streamState.error.message },
        );

        logger.logAgentError(streamErrorMessage.message, null);

        return {
          error: formatErrorCompact(streamErrorMessage),
          exitCode: null,
          isComplete: false,
          output: stdoutOutput.toString(),
          success: false,
        };
      }

      try {
        exitCode = await withTimeout(
          agentProcess.exited,
          PROCESS_EXIT_TIMEOUT_MS,
          "Process exit wait timed out",
        );
      } catch (exitError) {
        const hangError = createError(
          ErrorCode.AGENT_PROCESS_HANG,
          `Process did not exit cleanly: ${getErrorMessage(exitError)}`,
        );

        logger.error("Process exit wait failed", { error: getErrorMessage(exitError) });

        try {
          agentProcess.kill("SIGKILL");
        } catch {
          // Process may have already exited
        }

        return {
          error: formatErrorCompact(hangError),
          exitCode: null,
          isComplete: false,
          output: stdoutOutput.toString(),
          success: false,
        };
      }
    } finally {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
      }

      if (stuckCheckInterval) {
        clearInterval(stuckCheckInterval);
      }

      if (AgentProcessManager.getProcess() === agentProcess) {
        AgentProcessManager.setProcess(null);
      }

      flushOutput();
    }

    const isComplete = completionDetector.isComplete();

    if (timeoutTriggered) {
      const errorMessage = `Agent timed out after ${Math.round(agentTimeoutMs / 1000 / 60)} minutes`;

      logger.logAgentError(errorMessage, exitCode);

      return {
        error: errorMessage,
        exitCode,
        isComplete: false,
        output: stdoutOutput.toString(),
        success: false,
      };
    }

    if (stuckTriggered) {
      const errorMessage = `Agent stuck (no output for ${Math.round(stuckThresholdMs / 1000 / 60)} minutes)`;

      logger.logAgentError(errorMessage, exitCode);

      return {
        error: errorMessage,
        exitCode,
        isComplete: false,
        output: stdoutOutput.toString(),
        success: false,
      };
    }

    if (exitCode !== 0 && !isComplete) {
      const errorMessage = stderrOutput.toString() || `Agent exited with code ${exitCode}`;

      logger.logAgentError(errorMessage, exitCode);

      return {
        error: errorMessage,
        exitCode,
        isComplete,
        output: stdoutOutput.toString(),
        success: false,
      };
    }

    logger.logAgentComplete(exitCode, isComplete);

    return { exitCode, isComplete, output: stdoutOutput.toString(), success: true };
  }

  abort(): void {
    if (this.maybeRunSignal === AgentProcessManager.getRunSignal()) {
      AgentProcessManager.kill();
    }
  }

  isAborted(): boolean {
    return this.maybeRunSignal?.aborted ?? false;
  }
}
