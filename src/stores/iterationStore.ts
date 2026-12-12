import { create } from "zustand";
import { DEFAULTS } from "@/lib/constants/defaults.ts";
import { IterationTimer } from "@/lib/services/index.ts";

type Transition = "restart" | "next";

interface IterationState {
  pendingTransition: Transition | null;
  current: number;
  total: number;
  isRunning: boolean;
  isDelaying: boolean;
  isPaused: boolean;
  isFullMode: boolean;
}

interface IterationCallbacks {
  onIterationStart?: (iteration: number) => void;
  onIterationComplete?: (iteration: number) => void;
  onAllComplete?: () => void;
  onMaxIterations?: () => void;
  onMaxRuntime?: () => void;
}

interface IterationActions {
  start: () => void;
  startFromIteration: (iteration: number) => void;
  pause: (hasInterruptedAgent?: boolean) => void;
  scheduleTransition: (transition: Transition) => void;
  resume: () => void;
  stop: () => void;
  next: () => void;
  setTotal: (newTotal: number) => void;
  setFullMode: (isFullMode: boolean) => void;
  markIterationComplete: (isProjectComplete: boolean, hasPendingTasks?: boolean) => void;
  restartCurrentIteration: () => void;
  setCallbacks: (callbacks: IterationCallbacks) => void;
  clearCallbacks: () => void;
  setDelayMs: (delayMs: number) => void;
  setMaxRuntimeMs: (maxRuntimeMs: number | undefined) => void;
  setStartTime: (startTime: number) => void;
  getTimeRemaining: () => number | null;
  isMaxRuntimeReached: () => boolean;
  reset: () => void;
}

type IterationStore = IterationState &
  IterationActions & {
    callbacks: IterationCallbacks;
    delayMs: number;
    maxRuntimeMs: number | undefined;
    startTime: number | null;
  };

const INITIAL_STATE: IterationState = {
  current: 0,
  pendingTransition: null,
  isDelaying: false,
  isFullMode: false,
  isPaused: false,
  isRunning: false,
  total: 10,
};

export const useIterationStore = create<IterationStore>((set, get) => ({
  ...INITIAL_STATE,
  callbacks: {},
  clearCallbacks: () => {
    set({ callbacks: {} });
  },
  delayMs: DEFAULTS.iterationDelayMs,
  getTimeRemaining: () => {
    const state = get();

    if (!state.maxRuntimeMs || !state.startTime) {
      return null;
    }

    const elapsed = Date.now() - state.startTime;
    const remaining = state.maxRuntimeMs - elapsed;

    return remaining > 0 ? remaining : 0;
  },

  isMaxRuntimeReached: () => {
    const state = get();

    if (!state.maxRuntimeMs || !state.startTime) {
      return false;
    }

    const elapsed = Date.now() - state.startTime;

    return elapsed >= state.maxRuntimeMs;
  },

  markIterationComplete: (isProjectComplete: boolean, hasPendingTasks?: boolean) => {
    const state = get();

    if (!state.isRunning) {
      return;
    }

    IterationTimer.cancel();
    IterationTimer.setProjectComplete(isProjectComplete);
    state.callbacks.onIterationComplete?.(state.current);

    if (!get().isRunning) {
      return;
    }

    const hasReachedLimit = state.current >= state.total;

    if (isProjectComplete || (hasReachedLimit && !(state.isFullMode && hasPendingTasks))) {
      set({ isRunning: false, isPaused: false, isDelaying: false, pendingTransition: null });

      if (isProjectComplete) {
        state.callbacks.onAllComplete?.();
      } else {
        state.callbacks.onMaxIterations?.();
      }

      return;
    }

    if (hasReachedLimit) {
      set({ total: state.total + 1 });
    }

    get().scheduleTransition("next");
  },

  maxRuntimeMs: undefined,

  next: () => {
    const state = get();

    if (!state.isRunning || state.isPaused) {
      return;
    }

    if (state.current >= state.total || IterationTimer.isProjectComplete()) {
      state.callbacks.onAllComplete?.();

      set({
        isDelaying: false,
        isRunning: false,
      });

      return;
    }

    if (state.isMaxRuntimeReached()) {
      state.callbacks.onMaxRuntime?.();

      set({
        isDelaying: false,
        isRunning: false,
      });

      return;
    }

    const nextIteration = state.current + 1;

    set({ current: nextIteration, isDelaying: false, pendingTransition: null });
    state.callbacks.onIterationStart?.(nextIteration);
  },

  pause: (hasInterruptedAgent = false) => {
    const state = get();

    if (!state.isRunning || state.isPaused) {
      return;
    }

    IterationTimer.cancel();
    set({
      isDelaying: false,
      isPaused: true,
      pendingTransition: state.pendingTransition ?? (hasInterruptedAgent ? "restart" : null),
    });
  },

  reset: () => {
    IterationTimer.reset();

    set({
      ...INITIAL_STATE,
      callbacks: {},
      delayMs: DEFAULTS.iterationDelayMs,
      maxRuntimeMs: undefined,
      startTime: null,
    });
  },

  restartCurrentIteration: () => {
    get().scheduleTransition("restart");
  },

  resume: () => {
    const { isRunning, isPaused, pendingTransition } = get();

    if (!isRunning || !isPaused) {
      return;
    }

    set({ isPaused: false });

    if (pendingTransition) {
      get().scheduleTransition(pendingTransition);
    }
  },

  scheduleTransition: (transition) => {
    const state = get();

    if (!state.isRunning) {
      return;
    }

    set({ pendingTransition: transition, isDelaying: !state.isPaused });

    if (state.isPaused) {
      return;
    }

    IterationTimer.scheduleNext(state.delayMs, () => {
      const iteration = get();

      if (!iteration.isRunning || iteration.isPaused) {
        return;
      }

      set({ isDelaying: false, pendingTransition: null });

      if (transition === "next") {
        iteration.next();
      } else if (iteration.isMaxRuntimeReached()) {
        set({ isRunning: false });
        iteration.callbacks.onMaxRuntime?.();
      } else {
        iteration.callbacks.onIterationStart?.(iteration.current);
      }
    });
  },

  setCallbacks: (callbacks: IterationCallbacks) => {
    set({ callbacks });
  },

  setDelayMs: (delayMs: number) => {
    set({ delayMs });
  },

  setFullMode: (isFullMode: boolean) => {
    set({ isFullMode });
  },

  setMaxRuntimeMs: (maxRuntimeMs: number | undefined) => {
    set({ maxRuntimeMs });
  },

  setStartTime: (startTime: number) => {
    set({ startTime });
  },

  setTotal: (newTotal: number) => {
    set({ total: newTotal });
  },

  start: () => {
    IterationTimer.reset();
    const state = get();
    const startTime = state.startTime ?? Date.now();

    set({
      current: 1,
      isDelaying: false,
      isPaused: false,
      isRunning: true,
      pendingTransition: null,
      startTime,
    });
    get().callbacks.onIterationStart?.(1);
  },

  startFromIteration: (iteration: number) => {
    IterationTimer.reset();
    const state = get();
    const startTime = state.startTime ?? Date.now();

    set({
      current: iteration,
      isDelaying: false,
      isPaused: false,
      isRunning: true,
      pendingTransition: null,
      startTime,
    });
    get().callbacks.onIterationStart?.(iteration);
  },

  startTime: null,

  stop: () => {
    IterationTimer.cancel();
    set({
      isDelaying: false,
      isPaused: false,
      pendingTransition: null,
      isRunning: false,
    });
  },
}));
