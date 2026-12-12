import {
  closeSync,
  openSync,
  fstatSync,
  readSync,
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { LOG_LEVEL_TAG_WIDTH } from "@/lib/constants/ui.ts";
import { checkAndRotateFile, formatTimestamp } from "./logging-utils.ts";
import { ensureProjectDirExists } from "./paths.ts";
import { getProjectRegistryService, isInitialized } from "./services/container.ts";

export type LogLevel = "debug" | "info" | "warn" | "error";

interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  context?: Record<string, unknown>;
}

interface LoggerConfig {
  logFilePath?: string;
  maxFileSizeBytes?: number;
  maxBackupFiles?: number;
  minLevel?: LogLevel;
}

function getGlobalFallbackLogPath(): string {
  return join(homedir(), ".ralph", "ralph.log");
}

function getDefaultLogFile(): string {
  if (!isInitialized()) {
    return getGlobalFallbackLogPath();
  }

  const projectRegistryService = getProjectRegistryService();
  let maybeProjectDir = projectRegistryService.getProjectDir();

  if (maybeProjectDir === null) {
    projectRegistryService.registerProject();
    maybeProjectDir = projectRegistryService.getProjectDir();
  }

  if (maybeProjectDir === null) {
    return getGlobalFallbackLogPath();
  }

  return join(maybeProjectDir, "ralph.log");
}

const DEFAULT_MAX_FILE_SIZE = 5 * 1024 * 1024;
const DEFAULT_MAX_BACKUP_FILES = 3;

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  error: 3,
  info: 1,
  warn: 2,
};

function formatLogEntry(entry: LogEntry): string {
  const levelTag = `[${entry.level.toUpperCase()}]`.padEnd(LOG_LEVEL_TAG_WIDTH);
  const contextStr = entry.context ? ` ${JSON.stringify(entry.context)}` : "";

  return `${entry.timestamp} ${levelTag} ${entry.message}${contextStr}`;
}

function shouldLog(logLevel: LogLevel, minLevel: LogLevel): boolean {
  return LOG_LEVEL_PRIORITY[logLevel] >= LOG_LEVEL_PRIORITY[minLevel];
}

function ensureLogDirectoryExists(logFilePath: string): void {
  const logDir = dirname(logFilePath);

  if (!existsSync(logDir)) {
    mkdirSync(logDir, { recursive: true });
  }
}

class Logger {
  private config: Required<LoggerConfig>;

  constructor(config: LoggerConfig = {}) {
    this.config = {
      logFilePath: config.logFilePath ?? getDefaultLogFile(),
      maxBackupFiles: config.maxBackupFiles ?? DEFAULT_MAX_BACKUP_FILES,
      maxFileSizeBytes: config.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE,
      minLevel: config.minLevel ?? "debug",
    };
  }

  private writeToFile(entry: LogEntry): void {
    const formattedEntry = formatLogEntry(entry);
    const { logFilePath } = this.config;

    try {
      ensureProjectDirExists();
      ensureLogDirectoryExists(logFilePath);
      checkAndRotateFile(logFilePath, this.config.maxFileSizeBytes, this.config.maxBackupFiles);
      appendFileSync(logFilePath, `${formattedEntry}\n`);
    } catch {
      // Logging should not throw, silently ignore write failures
    }
  }

  private log(level: LogLevel, message: string, context?: Record<string, unknown>): void {
    if (!shouldLog(level, this.config.minLevel)) {
      return;
    }

    const entry: LogEntry = {
      context,
      level,
      message,
      timestamp: formatTimestamp(),
    };

    this.writeToFile(entry);
  }

  debug(message: string, context?: Record<string, unknown>): void {
    this.log("debug", message, context);
  }

  info(message: string, context?: Record<string, unknown>): void {
    this.log("info", message, context);
  }

  warn(message: string, context?: Record<string, unknown>): void {
    this.log("warn", message, context);
  }

  error(message: string, context?: Record<string, unknown>): void {
    this.log("error", message, context);
  }

  logAgentStart(agent: string, prompt: string): void {
    this.info("Agent execution started", { agent, promptLength: prompt.length });
  }

  logAgentOutput(output: string): void {
    this.debug("Agent output received", { outputLength: output.length });
  }

  logAgentComplete(exitCode: number, isComplete: boolean): void {
    const level = exitCode === 0 ? "info" : "warn";

    this.log(level, "Agent execution completed", { exitCode, isComplete });
  }

  logAgentError(error: string, exitCode: number | null): void {
    this.error("Agent execution failed", { error, exitCode });
  }

  logAgentRetry(retryCount: number, maxRetries: number, delayMs: number): void {
    this.warn("Agent retry scheduled", { delayMs, maxRetries, retryCount });
  }

  logIterationStart(iteration: number, totalIterations: number): void {
    this.info("Iteration started", { iteration, totalIterations });
  }

  logIterationComplete(
    iteration: number,
    totalIterations: number,
    isProjectComplete: boolean,
  ): void {
    this.info("Iteration completed", { isProjectComplete, iteration, totalIterations });
  }

  logIterationFailure(iteration: number, error: string): void {
    this.error("Iteration failed", { error, iteration });
  }

  logSessionStart(totalIterations: number, taskIndex: number): void {
    this.info("Session started", { taskIndex, totalIterations });
  }

  logSessionResume(
    currentIteration: number,
    totalIterations: number,
    elapsedTimeSeconds: number,
  ): void {
    this.info("Session resumed", { currentIteration, elapsedTimeSeconds, totalIterations });
  }

  logSessionComplete(): void {
    this.info("Session completed - all tasks done");
  }

  logMaxIterationsReached(totalIterations: number): void {
    this.warn("Maximum iterations reached", { totalIterations });
  }

  updateConfig(config: Partial<LoggerConfig>): void {
    if (config.logFilePath !== undefined) {
      this.config.logFilePath = config.logFilePath;
    }

    if (config.maxFileSizeBytes !== undefined) {
      this.config.maxFileSizeBytes = config.maxFileSizeBytes;
    }

    if (config.maxBackupFiles !== undefined) {
      this.config.maxBackupFiles = config.maxBackupFiles;
    }

    if (config.minLevel !== undefined) {
      this.config.minLevel = config.minLevel;
    }
  }

  getLogFilePath(): string {
    return this.config.logFilePath;
  }
}

let loggerInstance: Logger | null = null;

export function getLogger(config?: LoggerConfig): Logger {
  if (!loggerInstance) {
    loggerInstance = new Logger(config);
  } else if (config) {
    loggerInstance.updateConfig(config);
  }

  return loggerInstance;
}

export function createLogger(config?: LoggerConfig): Logger {
  return new Logger(config);
}

export function readLogFile(logFilePath?: string): string | null {
  const filePath = logFilePath ?? getDefaultLogFile();

  if (!existsSync(filePath)) {
    return null;
  }

  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

const LOG_BLOCK_SIZE_IN_BYTES = 8_192;

function readLogTail(fileDescriptor: number, count: number): string[] {
  const blocks: Buffer[] = [];
  const cursor = { offset: fstatSync(fileDescriptor).size, remaining: count, hasContent: false };

  while (cursor.offset > 0 && cursor.remaining > 0) {
    const sizeInBytes = Math.min(cursor.offset, LOG_BLOCK_SIZE_IN_BYTES);
    cursor.offset -= sizeInBytes;
    const block = Buffer.allocUnsafe(sizeInBytes);

    if (readSync(fileDescriptor, block, 0, sizeInBytes, cursor.offset) !== sizeInBytes) {
      return [];
    }

    const scan = { end: block.length };

    if (!cursor.hasContent) {
      while (scan.end > 0 && /[ \t\r\n]/.test(String.fromCharCode(block.readUInt8(scan.end - 1)))) {
        scan.end--;
      }

      if (scan.end === 0) {
        continue;
      }

      cursor.hasContent = true;
    }

    while (scan.end > 0 && cursor.remaining > 0) {
      scan.end = block.lastIndexOf("\n", scan.end - 1);

      if (scan.end >= 0) {
        cursor.remaining--;
      }
    }

    blocks.push(block);
  }

  const text = Buffer.concat(blocks.reverse()).toString("utf8").trimEnd();

  return text ? text.split(/\r?\n/).slice(-count) : [];
}

export function getRecentLogEntries(count: number = 50, logFilePath?: string): string[] {
  if (!Number.isSafeInteger(count) || count <= 0) {
    return [];
  }

  try {
    const fileDescriptor = openSync(logFilePath ?? getDefaultLogFile(), "r");

    try {
      return readLogTail(fileDescriptor, count);
    } finally {
      closeSync(fileDescriptor);
    }
  } catch {
    return [];
  }
}
