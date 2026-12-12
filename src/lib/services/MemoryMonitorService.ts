export interface MemoryMonitorService {
  start(onThresholdExceeded: () => void): void;
  stop(): void;
  isActive(): boolean;
  getMemoryUsageMb(): number;
  setThresholdMb(mb: number): void;
  getThresholdMb(): number;
}

export interface MemoryMonitorConfig {
  thresholdMb: number;
  checkIntervalMs: number;
}

const DEFAULT_THRESHOLD_MB = 1024;
const DEFAULT_CHECK_INTERVAL_MS = 10_000;

export function createMemoryMonitorService(
  config?: Partial<MemoryMonitorConfig>,
): MemoryMonitorService {
  const state: { timer: ReturnType<typeof setInterval> | null; thresholdMb: number } = {
    timer: null,
    thresholdMb: config?.thresholdMb ?? DEFAULT_THRESHOLD_MB,
  };
  const service: MemoryMonitorService = {
    getMemoryUsageMb: () => Math.round(process.memoryUsage().rss / 1_024 / 1_024),
    getThresholdMb: () => state.thresholdMb,
    isActive: () => state.timer !== null,
    setThresholdMb(mb) {
      state.thresholdMb = mb;
    },
    start(onThresholdExceeded) {
      if (state.timer !== null) {
        return;
      }

      state.timer = setInterval(() => {
        if (service.getMemoryUsageMb() >= state.thresholdMb) {
          service.stop();
          onThresholdExceeded();
        }
      }, config?.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS);
    },
    stop() {
      if (state.timer !== null) {
        clearInterval(state.timer);
        state.timer = null;
      }
    },
  };

  return service;
}

export const MEMORY_MONITOR_DEFAULTS = {
  checkIntervalMs: DEFAULT_CHECK_INTERVAL_MS,
  thresholdMb: DEFAULT_THRESHOLD_MB,
} as const;
