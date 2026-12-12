import { ApplicationLifecycle, ownedChildren } from "./application-lifecycle.ts";
import { cleanupDaemon } from "./daemon.ts";
import { restartApplication } from "./update.ts";
import { restoreTerminalInput } from "./terminal.ts";
import {
  getMemoryMonitorService,
  getOrchestrator,
  getSessionService,
  getSleepPreventionService,
} from "./services/index.ts";
import { useAppStore, useAgentStore, useIterationStore } from "@/stores/index.ts";

export const ui: { unmount?: () => void; isInteractive: boolean } = { isInteractive: false };

function stopOwnedSession(): void {
  const { currentSession } = useAppStore.getState();

  if (!currentSession) {
    return;
  }

  const sessions = getSessionService();
  const maybeSavedSession = sessions.load();

  if (
    maybeSavedSession?.startTime === currentSession.startTime &&
    (maybeSavedSession.status === "running" || maybeSavedSession.status === "paused")
  ) {
    sessions.save(sessions.updateStatus(maybeSavedSession, "stopped"));
  }
}

export const lifecycle = new ApplicationLifecycle(
  {
    cleanup: [
      () => ui.unmount?.(),
      () => useIterationStore.getState().stop(),
      () => getMemoryMonitorService().stop(),
      () => getSleepPreventionService().stop(),
      () => useAgentStore.getState().stop(),
      stopOwnedSession,
      () => getOrchestrator().cleanup(),
      cleanupDaemon,
      () => {
        if (ui.isInteractive) {
          restoreTerminalInput();
        }
      },
    ],
    restart: restartApplication,
    exit: (code) => process.exit(code),
  },
  ownedChildren,
);

export function startRunServices(maybeThresholdMb?: number): void {
  getSleepPreventionService().start();
  const monitor = getMemoryMonitorService();

  if (maybeThresholdMb !== undefined) {
    monitor.setThresholdMb(maybeThresholdMb);
  }

  monitor.start(() => {
    console.error(`Memory limit exceeded at ${monitor.getMemoryUsageMb()} MB`);
    void lifecycle.shutdown("memory_threshold");
  });
}
