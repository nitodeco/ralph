import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRecentLogEntries } from "./logger.ts";

test("recent logs preserve complete UTF-8 lines across blocks and handle short or missing files", () => {
  const directory = mkdtempSync(join(tmpdir(), "ralph-logs-"));
  const path = join(directory, "custom.log");
  try {
    expect(getRecentLogEntries(10, path)).toEqual([]);
    const longLine = "漢".repeat(10_000);
    writeFileSync(path, "earlier\r\n" + longLine + "\r\nlast\r\n\r\n");
    expect(getRecentLogEntries(2, path)).toEqual([longLine, "last"]);
    expect(getRecentLogEntries(0, path)).toEqual([]);
    expect(getRecentLogEntries(-1, path)).toEqual([]);
    writeFileSync(path, "a\nb");
    expect(getRecentLogEntries(5, path)).toEqual(["a", "b"]);
    writeFileSync(path, "\n".repeat(10_000));
    expect(getRecentLogEntries(5, path)).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
