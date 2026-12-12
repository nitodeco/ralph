import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

function runCli(...args: string[]) {
  const home = mkdtempSync(join(tmpdir(), "ralph-output-"));
  try {
    mkdirSync(join(home, ".ralph"));
    writeFileSync(
      join(home, ".ralph", "config.json"),
      JSON.stringify({
        agent: "cursor",
        gitProvider: {
          github: {
            token: "fixture-pat",
            oauth: { accessToken: "fixture-access", refreshToken: "fixture-refresh" },
          },
        },
        notifications: { webhookUrl: "invalid-fixture-webhook" },
      }),
    );
    const { stdout, exitCode } = Bun.spawnSync(
      [process.execPath, join(import.meta.dir, "../index.tsx"), ...args],
      { cwd: home, env: { ...process.env, HOME: home } },
    );
    return { output: stdout.toString(), exitCode };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("piped JSON configuration excludes credentials and webhook validation values", () => {
  const { output, exitCode } = runCli("config", "--json");
  expect(exitCode).toBe(0);
  expect(output).not.toContain("fixture-");
  expect(JSON.parse(output)).toMatchObject({
    effective: { agent: "cursor" },
    validation: { valid: false },
  });
});

test("missing PRD errors are directly parseable JSON", () => {
  const { output, exitCode } = runCli("task", "list", "--json");
  expect(exitCode).toBe(1);
  expect(JSON.parse(output)).toMatchObject({ error: "No PRD found" });
});

test("plain configuration and version output do not leak webhook values or clear a pipe", () => {
  expect(runCli("config").output).not.toContain("fixture-");
  expect(runCli("--version").output).toMatch(/^ralph v/);
});
