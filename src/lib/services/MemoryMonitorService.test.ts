import { test, expect } from "bun:test";
import { createMemoryMonitorService } from "./MemoryMonitorService.ts";

test("independent monitors cannot change each other's timers or thresholds", () => {
  const first = createMemoryMonitorService({ thresholdMb: 50 });
  const second = createMemoryMonitorService({ thresholdMb: 200 });
  try {
    first.start(() => {});
    second.stop();
    expect(first.getThresholdMb()).toBe(50);
    expect(second.getThresholdMb()).toBe(200);
    expect(first.isActive()).toBe(true);
    expect(second.isActive()).toBe(false);
  } finally {
    first.stop();
    second.stop();
  }
});
