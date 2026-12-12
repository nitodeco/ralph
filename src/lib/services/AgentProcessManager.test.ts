import { afterEach, expect, test } from "bun:test";
import { AgentProcessManager } from "./AgentProcessManager.ts";

function createChild() {
  const signals: string[] = [];
  const exit = Promise.withResolvers<number>();

  return {
    signals,
    exitCode: null,
    exited: exit.promise,
    kill: (signal?: string | number) => {
      signals.push(String(signal));
      exit.resolve(0);
    },
  };
}

afterEach(() => {
  AgentProcessManager.reset();
});

test("late release and cancellation cannot terminate a replacement", async () => {
  const first = createChild();
  const second = createChild();
  const firstRun = AgentProcessManager.reset();
  AgentProcessManager.attach(first);
  const secondRun = AgentProcessManager.reset();
  AgentProcessManager.attach(second);
  AgentProcessManager.release(first);
  AgentProcessManager.kill(firstRun);
  await first.exited;

  expect(firstRun.aborted).toBeTrue();
  expect(secondRun.aborted).toBeFalse();
  expect(first.signals).toEqual(["SIGTERM"]);
  expect(second.signals).toEqual([]);
  expect(AgentProcessManager.isRunning()).toBeTrue();

  AgentProcessManager.kill();
  AgentProcessManager.kill();
  expect(second.signals).toEqual(["SIGTERM"]);
  expect(AgentProcessManager.isRunning()).toBeFalse();
});

test("releasing an exited attempt does not cancel the run or send another signal", () => {
  const run = AgentProcessManager.reset();
  const child = { ...createChild(), exitCode: 0, exited: Promise.resolve(0) };
  AgentProcessManager.attach(child);
  expect(AgentProcessManager.isRunning()).toBeFalse();
  AgentProcessManager.release(child);
  expect(run.aborted).toBeFalse();
  expect(child.signals).toEqual([]);
});
