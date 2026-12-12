import { setupIterationCallbacks, useAppStore, useAgentStore } from "@/stores/index.ts";
import { getConfigService } from "./services/index.ts";
import { lifecycle, startRunServices } from "./lifecycle.ts";

interface BackgroundOptions {
  isResume: boolean;
  iterations: number;
  task?: string;
  maxRuntimeMs?: number;
  skipVerification?: boolean;
}

export function prepareBackgroundRun(isResume: boolean): string | null {
  const config = getConfigService();

  if (!config.globalConfigExists() || !config.hasAcknowledgedWarning()) {
    return "Complete setup and accept the warning in an interactive Ralph session first.";
  }

  useAppStore.getState().loadInitialState(isResume);
  const { pendingSession, validationWarning } = useAppStore.getState();

  if (validationWarning) {
    return `${validationWarning.message}. ${validationWarning.hint}`;
  }

  if (isResume && !pendingSession) {
    return "No session to resume.";
  }

  if (!isResume && pendingSession) {
    return "Use ralph resume --background or resolve the saved session interactively.";
  }

  return null;
}

export function runInBackground(options: BackgroundOptions): void {
  const { isResume, iterations, task, maxRuntimeMs, skipVerification } = options;
  const store = useAppStore.getState();
  const total = store.pendingSession?.totalIterations ?? (task ? 1 : iterations);
  store.setIterations(total);
  const setup = setupIterationCallbacks(total, maxRuntimeMs, skipVerification);

  if (!setup.success) {
    console.error(setup.error);
    void lifecycle.shutdown("error");

    return;
  }

  startRunServices(getConfigService().get().memory?.memoryThresholdMb);
  const elapsedTimer = setInterval(() => store.incrementElapsedTime(), 1_000);
  const unsubscribeAgent = useAgentStore.subscribe(({ error }) => {
    if (error && useAppStore.getState().appState === "running") {
      store.handleFatalError(error);
    }
  });
  const unsubscribe = useAppStore.subscribe(({ appState }, previous) => {
    if (previous.appState !== "running" || appState === "running") {
      return;
    }

    clearInterval(elapsedTimer);
    unsubscribeAgent();
    unsubscribe();
    void lifecycle.shutdown(appState === "error" ? "error" : "complete");
  });

  if (isResume) {
    store.resumeSession();
  } else if (task) {
    const result = store.startSingleTask(task);

    if (!result.success) {
      console.error(result.error);
      void lifecycle.shutdown("error");

      return;
    }
  } else {
    store.startIterations();
  }

  if (useAppStore.getState().appState === "not_initialized") {
    void lifecycle.shutdown("error");
  }
}
