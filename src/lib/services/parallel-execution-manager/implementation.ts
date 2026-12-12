import {
  getParallelExecutionGroups,
  getReadyTasks,
  validateDependencies,
} from "@/lib/dependency-graph.ts";
import { getLogger } from "@/lib/logger.ts";
import { appendProgress } from "@/lib/progress.ts";
import type { RalphConfig } from "@/types.ts";
import { getConfigService, getPrdService, getSessionService } from "../container.ts";
import type { Prd, PrdTask } from "../prd/types.ts";
import type { Session } from "../session/types.ts";
import type {
  ParallelExecutionConfig,
  ParallelExecutionManager,
  ParallelExecutionSummary,
  ParallelGroupState,
  RecordTaskCompleteResult,
  StartGroupResult,
} from "./types.ts";

export interface ParallelExecutionManagerDependencies {
  getAppStoreState: () => {
    prd: Prd | null;
    currentSession: Session | null;
  };
  setAppStoreState: (
    state: Partial<{
      currentSession: Session | null;
    }>,
  ) => void;
}

export function createParallelExecutionManager(
  dependencies: ParallelExecutionManagerDependencies,
): ParallelExecutionManager {
  let parallelConfig: ParallelExecutionConfig = { enabled: false, maxConcurrentTasks: 1 };
  let currentParallelGroup: ParallelGroupState | null = null;
  let parallelExecutionGroups: PrdTask[][] = [];
  let currentGroupIndex = 0;
  let cachedConfig: RalphConfig | null = null;

  function isEnabled(): boolean {
    return parallelConfig.enabled;
  }

  function getConfig(): ParallelExecutionConfig {
    return { ...parallelConfig };
  }

  function getCurrentGroup(): ParallelGroupState | null {
    return currentParallelGroup;
  }

  function getExecutionGroups(): PrdTask[][] {
    return [...parallelExecutionGroups];
  }

  function setRalphConfig(config: RalphConfig): void {
    cachedConfig = config;
  }

  function initialize(
    prd: Prd,
    config: ParallelExecutionConfig,
  ): { isValid: boolean; error?: string } {
    const ralphConfig = cachedConfig ?? getConfigService().get();
    const logger = getLogger({ logFilePath: ralphConfig.logFilePath });

    currentGroupIndex = 0;
    currentParallelGroup = null;
    parallelExecutionGroups = [];
    parallelConfig = { enabled: false, maxConcurrentTasks: 1 };

    if (!config.enabled) {
      return { isValid: true };
    }

    if (!Number.isSafeInteger(config.maxConcurrentTasks) || config.maxConcurrentTasks < 1) {
      return { isValid: false, error: "Concurrency must be a positive integer" };
    }

    const validationResult = validateDependencies(prd);

    if (!validationResult.isValid) {
      const errorMessages = validationResult.errors
        .map((err) => `${err.type}: ${err.details}`)
        .join("; ");

      logger.error("Dependency validation failed for parallel execution", {
        errors: validationResult.errors,
      });

      return { error: `Invalid task dependencies: ${errorMessages}`, isValid: false };
    }

    parallelConfig = config;
    parallelExecutionGroups = getParallelExecutionGroups(prd).flatMap((group) =>
      Array.from({ length: Math.ceil(group.length / config.maxConcurrentTasks) }, (_, batchIndex) =>
        group.slice(
          batchIndex * config.maxConcurrentTasks,
          (batchIndex + 1) * config.maxConcurrentTasks,
        ),
      ),
    );

    logger.info("Initialized parallel execution", {
      maxConcurrentTasks: config.maxConcurrentTasks,
      totalGroups: parallelExecutionGroups.length,
    });

    const appState = dependencies.getAppStoreState();

    if (appState.currentSession) {
      const sessionService = getSessionService();
      const parallelSession = sessionService.enableParallelMode(
        appState.currentSession,
        config.maxConcurrentTasks,
      );

      sessionService.save(parallelSession);
      dependencies.setAppStoreState({ currentSession: parallelSession });
    }

    return { isValid: true };
  }

  function startNextGroup(): StartGroupResult {
    const config = cachedConfig ?? getConfigService().get();
    const logger = getLogger({ logFilePath: config.logFilePath });

    if (currentParallelGroup) {
      return { groupIndex: currentGroupIndex, started: false, tasks: [] };
    }

    if (currentGroupIndex >= parallelExecutionGroups.length) {
      logger.info("All parallel groups completed");

      return { groupIndex: -1, started: false, tasks: [] };
    }

    const currentGroup = parallelExecutionGroups.at(currentGroupIndex);

    if (!currentGroup || currentGroup.length === 0) {
      logger.warn("Empty parallel group encountered", { groupIndex: currentGroupIndex });
      currentGroupIndex++;

      return startNextGroup();
    }

    currentParallelGroup = {
      completedTaskIds: new Set(),
      failedTaskIds: new Set(),
      groupIndex: currentGroupIndex,
      startTime: Date.now(),
      tasks: currentGroup,
    };

    logger.info("Starting parallel group", {
      groupIndex: currentGroupIndex,
      taskCount: currentGroup.length,
      taskTitles: currentGroup.map((task) => task.title),
    });

    const appState = dependencies.getAppStoreState();

    if (appState.currentSession) {
      const sessionService = getSessionService();
      const updatedSession = sessionService.startParallelGroup(
        appState.currentSession,
        currentGroupIndex,
      );

      sessionService.save(updatedSession);
      dependencies.setAppStoreState({ currentSession: updatedSession });
    }

    return { groupIndex: currentGroupIndex, started: true, tasks: currentGroup };
  }

  function recordTaskStart(task: PrdTask, processId: string): void {
    const config = cachedConfig ?? getConfigService().get();
    const logger = getLogger({ logFilePath: config.logFilePath });

    logger.info("Parallel task started", {
      groupIndex: currentGroupIndex,
      processId,
      taskId: task.id,
      taskTitle: task.title,
    });

    const appState = dependencies.getAppStoreState();

    if (appState.currentSession) {
      const sessionService = getSessionService();
      const taskIndex =
        appState.prd?.tasks.findIndex((candidate) =>
          task.id ? candidate.id === task.id : candidate.title === task.title,
        ) ?? -1;
      const updatedSession = sessionService.startTaskExecution(appState.currentSession, {
        processId,
        taskId: task.id ?? `task-${taskIndex}`,
        taskIndex,
        taskTitle: task.title,
      });

      sessionService.save(updatedSession);
      dependencies.setAppStoreState({ currentSession: updatedSession });
    }
  }

  function completeCurrentGroup(): void {
    const config = cachedConfig ?? getConfigService().get();
    const logger = getLogger({ logFilePath: config.logFilePath });

    if (!currentParallelGroup) {
      return;
    }

    const durationMs = Date.now() - currentParallelGroup.startTime;
    const allSucceeded = currentParallelGroup.failedTaskIds.size === 0;

    logger.info("Parallel group completed", {
      allSucceeded,
      completedCount: currentParallelGroup.completedTaskIds.size,
      durationMs,
      failedCount: currentParallelGroup.failedTaskIds.size,
      groupIndex: currentParallelGroup.groupIndex,
    });

    const appState = dependencies.getAppStoreState();

    if (appState.currentSession) {
      const sessionService = getSessionService();
      const updatedSession = sessionService.completeParallelGroup(
        appState.currentSession,
        currentParallelGroup.groupIndex,
      );

      sessionService.save(updatedSession);
      dependencies.setAppStoreState({ currentSession: updatedSession });
    }

    appendProgress(
      `=== Parallel Group ${currentParallelGroup.groupIndex + 1} Complete ===\n` +
        `Completed: ${currentParallelGroup.completedTaskIds.size}, ` +
        `Failed: ${currentParallelGroup.failedTaskIds.size}, ` +
        `Duration: ${Math.round(durationMs / 1000)}s\n`,
    );

    currentGroupIndex++;
    currentParallelGroup = null;
  }

  function recordTaskComplete(
    taskId: string,
    taskTitle: string,
    wasSuccessful: boolean,
    error?: string,
  ): RecordTaskCompleteResult {
    const config = cachedConfig ?? getConfigService().get();
    const logger = getLogger({ logFilePath: config.logFilePath });

    if (!currentParallelGroup) {
      logger.warn("No active parallel group when recording task completion", { taskId });

      return { allSucceeded: false, groupComplete: true };
    }

    if (
      currentParallelGroup.completedTaskIds.has(taskId) ||
      currentParallelGroup.failedTaskIds.has(taskId) ||
      !currentParallelGroup.tasks.some((task) =>
        task.id ? task.id === taskId : task.title === taskTitle,
      )
    ) {
      return { allSucceeded: currentParallelGroup.failedTaskIds.size === 0, groupComplete: false };
    }

    if (wasSuccessful) {
      currentParallelGroup.completedTaskIds.add(taskId);
    } else {
      currentParallelGroup.failedTaskIds.add(taskId);
    }

    logger.info("Parallel task completed", {
      completedCount: currentParallelGroup.completedTaskIds.size,
      failedCount: currentParallelGroup.failedTaskIds.size,
      taskId,
      taskTitle,
      totalInGroup: currentParallelGroup.tasks.length,
      wasSuccessful,
    });

    const appState = dependencies.getAppStoreState();

    if (appState.currentSession) {
      const sessionService = getSessionService();
      const updatedSession = wasSuccessful
        ? sessionService.completeTaskExecution(appState.currentSession, taskId, true)
        : sessionService.failTaskExecution(
            appState.currentSession,
            taskId,
            error ?? "Unknown error",
          );

      sessionService.save(updatedSession);
      dependencies.setAppStoreState({ currentSession: updatedSession });
    }

    const totalCompleted =
      currentParallelGroup.completedTaskIds.size + currentParallelGroup.failedTaskIds.size;
    const isGroupComplete = totalCompleted >= currentParallelGroup.tasks.length;
    const allSucceeded = currentParallelGroup.failedTaskIds.size === 0;

    if (isGroupComplete) {
      completeCurrentGroup();
    }

    return {
      allSucceeded,
      groupComplete: isGroupComplete,
    };
  }

  function getReadyTasksForExecution(): PrdTask[] {
    const prd = getPrdService().reload();

    if (!prd) {
      return [];
    }

    const readyTasks = getReadyTasks(prd);

    return readyTasks
      .filter((taskInfo) => !taskInfo.task.done)
      .map((taskInfo) => taskInfo.task)
      .slice(0, parallelConfig.maxConcurrentTasks);
  }

  function hasMoreGroups(): boolean {
    return currentGroupIndex < parallelExecutionGroups.length;
  }

  function getSummary(): ParallelExecutionSummary {
    return {
      completedGroups: currentGroupIndex,
      currentGroupIndex: currentGroupIndex,
      isActive: currentParallelGroup !== null,
      totalGroups: parallelExecutionGroups.length,
    };
  }

  function disable(): void {
    const config = cachedConfig ?? getConfigService().get();
    const logger = getLogger({ logFilePath: config.logFilePath });

    if (!parallelConfig.enabled) {
      return;
    }

    logger.info("Disabling parallel execution");

    parallelConfig = { enabled: false, maxConcurrentTasks: 1 };
    currentParallelGroup = null;
    parallelExecutionGroups = [];
    currentGroupIndex = 0;

    const appState = dependencies.getAppStoreState();

    if (appState.currentSession) {
      const sessionService = getSessionService();
      const updatedSession = sessionService.disableParallelMode(appState.currentSession);

      sessionService.save(updatedSession);
      dependencies.setAppStoreState({ currentSession: updatedSession });
    }
  }

  function reset(): void {
    parallelConfig = { enabled: false, maxConcurrentTasks: 1 };
    currentParallelGroup = null;
    parallelExecutionGroups = [];
    currentGroupIndex = 0;
    cachedConfig = null;
  }

  return {
    disable,
    getConfig,
    getCurrentGroup,
    getExecutionGroups,
    getReadyTasks: getReadyTasksForExecution,
    getSummary,
    hasMoreGroups,
    initialize,
    isEnabled,
    recordTaskComplete,
    recordTaskStart,
    reset,
    setRalphConfig,
    startNextGroup,
  };
}
