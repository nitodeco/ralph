import type {
  FailureHistory,
  FailureHistoryEntry,
  FailurePattern,
  IterationLog,
  IterationLogAgent,
  IterationLogStatus,
  IterationLogsIndex,
  IterationLogsIndexEntry,
} from "@/types/session.types.ts";
import type { AgyStepUpdateEvent, StreamJsonMessage, T3ThreadRunResult } from "./agent-stream.ts";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => isString(item));
}

export function isAgyStepUpdateEvent(value: unknown): value is AgyStepUpdateEvent {
  if (!isObject(value) || value.event !== "step_update") {
    return false;
  }

  const { step_update: stepUpdate } = value;

  return isObject(stepUpdate) && isString(stepUpdate.step_type);
}

export function isT3ThreadRunResult(value: unknown): value is T3ThreadRunResult {
  return (
    isObject(value) &&
    isString(value.threadId) &&
    isString(value.status) &&
    !("type" in value) &&
    (value.reply === undefined || value.reply === null || isString(value.reply)) &&
    (value.error === undefined || value.error === null || isString(value.error))
  );
}

export function isAgyStreamEvent(value: unknown): value is { event: string } {
  return isObject(value) && isString(value.event) && !("type" in value);
}

export function isStreamJsonMessage(value: unknown): value is StreamJsonMessage {
  if (!isObject(value)) {
    return false;
  }

  const { type } = value;

  if (!isString(type)) {
    return false;
  }

  return true;
}

const VALID_ITERATION_LOG_STATUSES: IterationLogStatus[] = [
  "running",
  "completed",
  "failed",
  "stopped",
  "verification_failed",
  "decomposed",
];

function isIterationLogStatus(value: unknown): value is IterationLogStatus {
  return isString(value) && VALID_ITERATION_LOG_STATUSES.includes(value as IterationLogStatus);
}

function isIterationLogsIndexEntry(value: unknown): value is IterationLogsIndexEntry {
  if (!isObject(value)) {
    return false;
  }

  const { iteration, status, filename } = value;

  return isNumber(iteration) && isIterationLogStatus(status) && isString(filename);
}

export function isIterationLogsIndex(value: unknown): value is IterationLogsIndex {
  if (!isObject(value)) {
    return false;
  }

  const { sessionId, projectName, startedAt, lastUpdatedAt, iterations } = value;

  if (!isString(sessionId) || !isString(projectName)) {
    return false;
  }

  if (!isString(startedAt) || !isString(lastUpdatedAt)) {
    return false;
  }

  if (!Array.isArray(iterations)) {
    return false;
  }

  return iterations.every((entry) => isIterationLogsIndexEntry(entry));
}

function isIterationLogAgent(value: unknown): value is IterationLogAgent {
  if (!isObject(value)) {
    return false;
  }

  const { type, exitCode, retryCount, outputLength } = value;

  if (!isString(type)) {
    return false;
  }

  if (exitCode !== null && !isNumber(exitCode)) {
    return false;
  }

  if (!isNumber(retryCount) || !isNumber(outputLength)) {
    return false;
  }

  return true;
}

export function isIterationLog(value: unknown): value is IterationLog {
  if (!isObject(value)) {
    return false;
  }

  const { iteration, totalIterations, startedAt, status, agent, errors } = value;

  if (!isNumber(iteration) || !isNumber(totalIterations)) {
    return false;
  }

  if (!isString(startedAt) || !isIterationLogStatus(status)) {
    return false;
  }

  if (!isIterationLogAgent(agent)) {
    return false;
  }

  if (!Array.isArray(errors)) {
    return false;
  }

  return true;
}

function isFailureHistoryEntry(value: unknown): value is FailureHistoryEntry {
  if (!isObject(value)) {
    return false;
  }

  const { timestamp, error, taskTitle, category, rootCause, iteration } = value;

  if (!isString(timestamp) || !isString(error)) {
    return false;
  }

  if (!isString(taskTitle) || !isString(category) || !isString(rootCause)) {
    return false;
  }

  if (!isNumber(iteration)) {
    return false;
  }

  return true;
}

function isFailurePattern(value: unknown): value is FailurePattern {
  if (!isObject(value)) {
    return false;
  }

  const { pattern, category, occurrences, firstSeen, lastSeen, affectedTasks, resolved } = value;

  if (!isString(pattern) || !isString(category)) {
    return false;
  }

  if (!isNumber(occurrences) || !isString(firstSeen) || !isString(lastSeen)) {
    return false;
  }

  if (!isStringArray(affectedTasks) || !isBoolean(resolved)) {
    return false;
  }

  return true;
}

export function isFailureHistory(value: unknown): value is FailureHistory {
  if (!isObject(value)) {
    return false;
  }

  const { entries, patterns, lastAnalyzedAt } = value;

  if (!Array.isArray(entries) || !entries.every((entry) => isFailureHistoryEntry(entry))) {
    return false;
  }

  if (!Array.isArray(patterns) || !patterns.every((pattern) => isFailurePattern(pattern))) {
    return false;
  }

  if (lastAnalyzedAt !== null && !isString(lastAnalyzedAt)) {
    return false;
  }

  return true;
}
