import { test, expect } from "bun:test";
import { getProjectSettings, applyDefaults } from "./implementation.ts";
import { validateConfig } from "./validation.ts";

test("partial project settings preserve global limits and verification commands", () => {
  const globalConfig = applyDefaults({
    memory: { maxOutputBufferBytes: 123_456, memoryThresholdMb: 512 },
    verification: { enabled: true, failOnWarning: true, buildCommand: "build" },
    notifications: { systemNotification: true },
  });
  const effective = getProjectSettings(globalConfig, {
    memory: { memoryThresholdMb: 999 },
    verification: { enabled: true, failOnWarning: false, testCommand: "test" },
    notifications: { markerFilePath: "done" },
  });
  expect(effective.memory).toMatchObject({ maxOutputBufferBytes: 123_456, memoryThresholdMb: 999 });
  expect(effective.verification).toMatchObject({
    enabled: true,
    failOnWarning: false,
    buildCommand: "build",
    testCommand: "test",
  });
  expect(effective.notifications).toMatchObject({
    systemNotification: true,
    markerFilePath: "done",
  });
  expect(globalConfig.memory?.memoryThresholdMb).toBe(512);
});

test("reject invalid session memory thresholds", () => {
  for (const memoryThresholdMb of [-1, 0, 1.5, "512"]) {
    expect(
      validateConfig({ agent: "cursor", memory: { memoryThresholdMb } }).errors.some(
        (error) => error.field === "memory.memoryThresholdMb",
      ),
    ).toBe(true);
  }
});
