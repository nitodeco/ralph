import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_DAEMON_STOP_TIMEOUT_MS,
  FORCE_KILL_TIMEOUT_MS,
  PROCESS_POLL_INTERVAL_MS,
} from "@/lib/constants/ui.ts";
import { getErrorMessage } from "./errors.ts";
import { getLogger } from "./logger.ts";
import { ensureProjectDirExists } from "./paths.ts";
import { getProjectRegistryService, isInitialized } from "./services/container.ts";

function getGlobalFallbackPidPath(): string {
  return join(homedir(), ".ralph", "ralph.pid");
}

export function getPidFilePath(): string {
  if (!isInitialized()) {
    return getGlobalFallbackPidPath();
  }

  const projectRegistryService = getProjectRegistryService();
  let maybeProjectDir = projectRegistryService.getProjectDir();

  if (maybeProjectDir === null) {
    projectRegistryService.registerProject();
    maybeProjectDir = projectRegistryService.getProjectDir();
  }

  if (maybeProjectDir === null) {
    return getGlobalFallbackPidPath();
  }

  return join(maybeProjectDir, "ralph.pid");
}

export function writePidFile(pid: number): void {
  ensureProjectDirExists();
  writeFileSync(getPidFilePath(), pid.toString());
}

export function readPidFile(): number | null {
  const pidFilePath = getPidFilePath();

  if (!existsSync(pidFilePath)) {
    return null;
  }

  try {
    const content = readFileSync(pidFilePath, "utf8").trim();
    const pid = Number.parseInt(content, 10);

    return Number.isNaN(pid) ? null : pid;
  } catch {
    return null;
  }
}

export function deletePidFile(): void {
  const pidFilePath = getPidFilePath();

  if (existsSync(pidFilePath)) {
    try {
      unlinkSync(pidFilePath);
    } catch (error) {
      console.error(`Failed to delete PID file: ${getErrorMessage(error)}`);
    }
  }
}

export function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

export function isBackgroundProcessRunning(): { running: boolean; pid: number | null } {
  const pid = readPidFile();

  if (pid === null) {
    return { pid: null, running: false };
  }

  const running = isProcessRunning(pid);

  if (!running) {
    deletePidFile();
  }

  return { pid: running ? pid : null, running };
}

export interface DaemonOptions {
  args: string[];
  logFilePath?: string;
}

export function spawnDaemonProcess(options: DaemonOptions): number | null {
  const { args, logFilePath } = options;
  const logger = getLogger({ logFilePath });

  const { execPath } = process;
  const scriptPath = process.argv.at(1);

  if (!scriptPath) {
    return null;
  }

  const argsWithoutBackground = args.filter((arg) => arg !== "--background" && arg !== "-b");

  const spawnArgs: string[] = [scriptPath, ...argsWithoutBackground, "--daemon-child"];

  try {
    ensureProjectDirExists();

    const projectRegistryService = getProjectRegistryService();
    const maybeProjectDir = projectRegistryService.getProjectDir();
    const defaultLogFile =
      maybeProjectDir !== null
        ? join(maybeProjectDir, "ralph.log")
        : join(homedir(), ".ralph", "ralph.log");

    const logFile = logFilePath ?? defaultLogFile;
    let outputLogFileDescriptor: number | null = null;
    let errorLogFileDescriptor: number | null = null;
    let childProcess: ChildProcess;

    try {
      outputLogFileDescriptor = openSync(logFile, "a");
      errorLogFileDescriptor = openSync(logFile, "a");

      childProcess = spawn(execPath, spawnArgs, {
        detached: true,
        env: {
          ...process.env,
          RALPH_DAEMON: "true",
        },
        stdio: ["ignore", outputLogFileDescriptor, errorLogFileDescriptor],
      });
    } finally {
      if (outputLogFileDescriptor !== null) {
        closeSync(outputLogFileDescriptor);
      }

      if (errorLogFileDescriptor !== null && errorLogFileDescriptor !== outputLogFileDescriptor) {
        closeSync(errorLogFileDescriptor);
      }
    }

    const { pid } = childProcess;

    if (pid === undefined) {
      logger.error("Failed to spawn daemon process: no PID returned");

      return null;
    }

    childProcess.unref();

    writePidFile(pid);
    logger.info("Daemon process started", { logFile, pid });

    return pid;
  } catch (error) {
    const errorMessage = getErrorMessage(error);

    logger.error("Failed to spawn daemon process", { error: errorMessage });

    return null;
  }
}

export function isDaemonProcess(): boolean {
  return process.env.RALPH_DAEMON === "true" || process.argv.includes("--daemon-child");
}

export function cleanupDaemon(): void {
  if (isDaemonProcess() && readPidFile() === process.pid) {
    deletePidFile();
  }
}

export interface StopResult {
  success: boolean;
  pid: number | null;
  message: string;
  wasKilled: boolean;
}

export async function stopDaemonProcess(
  timeoutMs = DEFAULT_DAEMON_STOP_TIMEOUT_MS,
): Promise<StopResult> {
  const { running, pid } = isBackgroundProcessRunning();

  if (!running || pid === null) {
    return {
      message: "No Ralph process is currently running",
      pid: null,
      success: false,
      wasKilled: false,
    };
  }

  const logger = getLogger({});

  try {
    process.kill(pid, "SIGTERM");
    logger.info("Sent SIGTERM to daemon process", { pid });
  } catch (error) {
    const errorMessage = getErrorMessage(error);

    logger.error("Failed to send SIGTERM", { error: errorMessage, pid });
    deletePidFile();

    return {
      message: `Failed to send stop signal: ${errorMessage}`,
      pid,
      success: false,
      wasKilled: false,
    };
  }

  const maxAttempts = Math.ceil(timeoutMs / PROCESS_POLL_INTERVAL_MS);
  let attempts = 0;

  while (attempts < maxAttempts) {
    await new Promise((resolve) => setTimeout(resolve, PROCESS_POLL_INTERVAL_MS));
    attempts++;

    if (!isProcessRunning(pid)) {
      logger.info("Daemon process stopped gracefully", { pid });
      deletePidFile();

      return {
        message: `Ralph process (PID: ${pid}) stopped gracefully`,
        pid,
        success: true,
        wasKilled: false,
      };
    }
  }

  logger.warn("Process did not exit after SIGTERM, sending SIGKILL", { pid, timeoutMs });

  try {
    process.kill(pid, "SIGKILL");
    logger.info("Sent SIGKILL to daemon process", { pid });
  } catch (error) {
    const errorMessage = getErrorMessage(error);

    logger.error("Failed to send SIGKILL", { error: errorMessage, pid });
  }

  await new Promise((resolve) => setTimeout(resolve, FORCE_KILL_TIMEOUT_MS));

  if (!isProcessRunning(pid)) {
    deletePidFile();

    return {
      message: `Ralph process (PID: ${pid}) was forcefully terminated`,
      pid,
      success: true,
      wasKilled: true,
    };
  }

  return {
    message: `Failed to stop Ralph process (PID: ${pid})`,
    pid,
    success: false,
    wasKilled: false,
  };
}
