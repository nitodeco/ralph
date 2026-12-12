import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapTestServices, teardownTestServices } from "./services/bootstrap.ts";
import { performIterationCleanup } from "./memory.ts";

test("iteration cleanup removes only temporary files and can safely run twice", () => {
  const directory = mkdtempSync(join(tmpdir(), "ralph-cleanup-"));
  bootstrapTestServices({ projectRegistry: { getProjectDir: () => directory } });

  try {
    mkdirSync(join(directory, "folder.tmp"));

    for (const name of ["session.json", "temp_output", ".tmp123", "log.tmp", "run_temp"]) {
      writeFileSync(join(directory, name), "fixture");
    }

    const options = { enableGarbageCollectionHints: false, memoryWarningThresholdMb: 0 };
    expect(performIterationCleanup(options).tempFilesRemoved).toBe(4);
    expect(performIterationCleanup(options).tempFilesRemoved).toBe(0);
    expect(readdirSync(directory).sort()).toEqual(["folder.tmp", "session.json"]);
  } finally {
    teardownTestServices();
    rmSync(directory, { force: true, recursive: true });
  }
});
