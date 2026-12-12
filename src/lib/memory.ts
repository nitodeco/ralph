import { existsSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getLogger } from "./logger.ts";
import { DEFAULTS } from "./services/config/constants.ts";
import type { MemoryConfig } from "./services/config/types.ts";
import { getProjectRegistryService, isInitialized } from "./services/container.ts";

const MEMORY_CRITICAL_THRESHOLD_MB = 1_024;
const BYTES_PER_MB = 1_024 * 1_024;
const MEMORY_PRESSURE_RATIO = 0.8;

type CleanupOptions = MemoryConfig & { logFilePath?: string };

function getHeapUsageMb(): number {
  return Math.round(process.memoryUsage().heapUsed / BYTES_PER_MB);
}

function checkMemoryUsage(config: CleanupOptions): "ok" | "warning" | "critical" {
  const heapUsedMB = getHeapUsageMb();
  const logger = getLogger({ logFilePath: config.logFilePath });
  const warningThreshold = config.memoryWarningThresholdMb ?? DEFAULTS.memoryWarningThresholdMb;

  if (heapUsedMB >= MEMORY_CRITICAL_THRESHOLD_MB) {
    logger.warn("Critical memory usage detected", {
      heapUsedMB,
      thresholdMB: MEMORY_CRITICAL_THRESHOLD_MB,
    });

    return "critical";
  }

  if (warningThreshold > 0 && heapUsedMB >= warningThreshold) {
    logger.warn("High memory usage detected", { heapUsedMB, thresholdMB: warningThreshold });

    return "warning";
  }

  return "ok";
}

function triggerGarbageCollection(): void {
  if (typeof Bun !== "undefined" && typeof Bun.gc === "function") {
    Bun.gc(true);
  } else if (typeof global !== "undefined" && typeof global.gc === "function") {
    global.gc();
  }
}

const TEMP_FILE_PATTERNS = [/^\.tmp/, /\.tmp$/, /^temp_/, /_temp$/];

function cleanupTempFiles(): number {
  let cleanedCount = 0;

  const maybeProjectDir = isInitialized()
    ? getProjectRegistryService().getProjectDir()
    : join(homedir(), ".ralph", "default");

  if (!maybeProjectDir || !existsSync(maybeProjectDir)) {
    return cleanedCount;
  }

  try {
    const files = readdirSync(maybeProjectDir);

    for (const file of files) {
      const isTempFile = TEMP_FILE_PATTERNS.some((pattern) => pattern.test(file));

      if (isTempFile) {
        const filePath = join(maybeProjectDir, file);

        try {
          const stats = statSync(filePath);

          if (stats.isFile()) {
            unlinkSync(filePath);
            cleanedCount++;
          }
        } catch {
          // File may have been deleted by another process, ignore
        }
      }
    }
  } catch {
    return cleanedCount;
  }

  return cleanedCount;
}

export function performIterationCleanup(config: CleanupOptions = {}) {
  const tempFilesRemoved = cleanupTempFiles();

  if (config.enableGarbageCollectionHints ?? DEFAULTS.enableGcHints) {
    const thresholdMb = config.memoryWarningThresholdMb ?? DEFAULTS.memoryWarningThresholdMb;

    if (getHeapUsageMb() >= thresholdMb * MEMORY_PRESSURE_RATIO) {
      triggerGarbageCollection();
    }

    triggerGarbageCollection();
  }

  return { memoryStatus: checkMemoryUsage(config), tempFilesRemoved };
}
