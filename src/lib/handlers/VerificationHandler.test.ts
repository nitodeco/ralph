import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VerificationHandler } from "./VerificationHandler.ts";

test("reset cancels the active check and prevents later checks and stale results", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ralph-check-"));
  const marker = join(directory, "unexpected");
  const transitions: boolean[] = [];
  const handler = new VerificationHandler({
    onStateChange: (isRunning) => {
      transitions.push(isRunning);
    },
  });

  try {
    const run = handler.run({
      enabled: true,
      failOnWarning: false,
      buildCommand: `sleep 0.3 && touch "${marker}"`,
      testCommand: `touch "${marker}"`,
    });
    handler.reset();
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    await Bun.sleep(400);
    expect(existsSync(marker)).toBeFalse();
    expect(handler.getLastResult()).toBeNull();
    expect(handler.getIsRunning()).toBeFalse();
    expect(transitions).toEqual([true, false]);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});
