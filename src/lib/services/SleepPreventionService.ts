import { type ChildProcess, spawn } from "node:child_process";

export interface SleepPreventionService {
  start(): void;
  stop(): void;
  isActive(): boolean;
}

const IS_MACOS = process.platform === "darwin";

let caffeinateProcess: ChildProcess | null = null;

function startCaffeinate(): void {
  if (!IS_MACOS) {
    return;
  }

  if (caffeinateProcess !== null) {
    return;
  }

  try {
    const child = spawn("caffeinate", ["-i", "-w", String(process.pid)], {
      detached: false,
      stdio: "ignore",
    });

    caffeinateProcess = child;

    for (const event of ["error", "exit"]) {
      child.once(event, () => {
        if (caffeinateProcess === child) {
          caffeinateProcess = null;
        }
      });
    }
  } catch {
    caffeinateProcess = null;
  }
}

function stopCaffeinate(): void {
  if (caffeinateProcess === null) {
    return;
  }

  try {
    caffeinateProcess.kill("SIGTERM");
  } catch {
    // Process may have already exited
  }

  caffeinateProcess = null;
}

function isCaffeinateActive(): boolean {
  return caffeinateProcess !== null;
}

export function createSleepPreventionService(): SleepPreventionService {
  return {
    isActive: isCaffeinateActive,
    start: startCaffeinate,
    stop: stopCaffeinate,
  };
}
