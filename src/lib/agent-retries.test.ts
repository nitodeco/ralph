import { afterEach, expect, test } from "bun:test";
import { AgentRunner } from "./agent.ts";
import { AGENT_COMMANDS } from "./services/config/constants.ts";
import { AgentProcessManager } from "./services/AgentProcessManager.ts";

const originalCommand = AGENT_COMMANDS.cursor;
const runnerOptions = {
  agentType: "cursor",
  maxRetries: 2,
  retryDelayMs: 1,
  retryWithContext: false,
  onOutput: () => {},
} satisfies ConstructorParameters<typeof AgentRunner>[0];

afterEach(() => {
  AGENT_COMMANDS.cursor = originalCommand;
  AgentProcessManager.reset();
});

test("persistent failure stops after the configured retries with exponential delays", async () => {
  AGENT_COMMANDS.cursor = [process.execPath, "-e", "process.exit(1)"];
  const retries: number[][] = [];
  const runner = new AgentRunner({
    ...runnerOptions,
    onRetry: (count, max, delayInMs) => {
      retries.push([count, max, delayInMs]);
      if (retries.length > max) {
        runner.abort();
      }
    },
  });
  const result = await runner.run("fixture");
  expect(retries).toEqual([
    [1, 2, 1],
    [2, 2, 2],
  ]);
  expect(result).toMatchObject({ success: false, retryCount: 2, isFatal: true });
  expect(AgentProcessManager.getProcess()).toBeNull();
});

test("successful retry retains its count after process cleanup", async () => {
  AGENT_COMMANDS.cursor = [process.execPath, "-e", "process.exit(1)"];
  const runner = new AgentRunner({
    ...runnerOptions,
    onRetry: () => {
      AGENT_COMMANDS.cursor = [process.execPath, "-e", "process.exit(0)"];
    },
  });
  expect(await runner.run("fixture")).toMatchObject({ success: true, retryCount: 1 });
  expect(await runner.run("fixture")).toMatchObject({ success: true, retryCount: 0 });
});

test("closing output pipes before exiting does not terminate a successful agent", async () => {
  AGENT_COMMANDS.cursor = ["/bin/sh", "-c", "exec 1>&- 2>&-; sleep 0.05; exit 0"];
  expect(await new AgentRunner({ ...runnerOptions, maxRetries: 0 }).run("fixture")).toMatchObject({
    success: true,
    exitCode: 0,
  });
});

test("reset during retry cancels the old wait without touching a replacement run", async () => {
  AGENT_COMMANDS.cursor = [process.execPath, "-e", "process.exit(1)"];
  const runner = new AgentRunner({
    ...runnerOptions,
    retryDelayMs: 60_000,
    onRetry: () => AgentProcessManager.reset(),
  });

  expect(await runner.run("fixture")).toMatchObject({ success: false, retryCount: 1 });
  runner.abort();
  expect(AgentProcessManager.isAborted()).toBeFalse();
});

test("reset preserves escalation for an agent that ignores termination", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      'process.on("SIGTERM", () => {}); console.log("ready"); setInterval(() => {}, 1000)',
    ],
    { stdout: "pipe" },
  );

  try {
    await child.stdout.getReader().read();
    AgentProcessManager.setProcess(child);
    AgentProcessManager.setAborted(true);
    AgentProcessManager.setAborted(false);
    expect(AgentProcessManager.isAborted()).toBeFalse();
    AgentProcessManager.kill();
    AgentProcessManager.reset();
    await child.exited;
    expect(child.signalCode).toBe("SIGKILL");
  } finally {
    child.kill("SIGKILL");
  }
});
