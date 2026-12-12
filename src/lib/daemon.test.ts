import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDaemonPid } from "./daemon.ts";

test("rejects group, system, truncated and out-of-range process IDs", () => {
  for (const invalid of [
    "",
    "0",
    "1",
    "-1",
    "-123",
    "12x",
    "1e2",
    "23.5",
    "2147483648",
    "4294967297",
  ]) {
    expect(parseDaemonPid(invalid)).toBeNull();
  }

  expect(parseDaemonPid("123")).toBe(123);
});

test("daemon without consent exits without rendering or waiting for terminal input", async () => {
  const home = mkdtempSync(join(tmpdir(), "ralph-daemon-"));
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, "../index.tsx"), "run", "--daemon-child"],
    {
      cwd: home,
      env: { HOME: home, PATH: process.env.PATH },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const timer = setTimeout(() => child.kill("SIGKILL"), 8_000);

  try {
    const [exitCode, output, errors] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    expect(exitCode).toBe(1);
    expect(errors).toContain("Complete setup");
    expect(output + errors).not.toContain("Raw mode");
  } finally {
    clearTimeout(timer);
    rmSync(home, { force: true, recursive: true });
  }
}, 10_000);

test("headless daemon runs a fixture agent once and removes its PID file", async () => {
  const home = mkdtempSync(join(tmpdir(), "ralph-daemon-"));
  const cwd = join(home, "project");
  mkdirSync(join(home, ".ralph"));
  mkdirSync(join(cwd, ".ralph"), { recursive: true });
  writeFileSync(
    join(home, ".ralph", "config.json"),
    JSON.stringify({ agent: "cursor", hasAcknowledgedWarning: true, maxRetries: 0 }),
  );
  writeFileSync(
    join(cwd, ".ralph", "prd.json"),
    JSON.stringify({
      project: "fixture",
      tasks: [{ title: "fixture", description: "fixture", steps: [], done: false }],
    }),
  );
  writeFileSync(join(home, "agent"), '#!/bin/sh\necho ran >> "$HOME/started"\n', { mode: 0o755 });
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, "../index.tsx"), "run", "1", "--daemon-child"],
    {
      cwd,
      env: { HOME: home, PATH: home + ":/usr/bin:/bin" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const timer = setTimeout(() => child.kill("SIGKILL"), 8_000);

  try {
    const [exitCode, output, errors] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    expect(output + errors).not.toContain("Raw mode");
    expect(exitCode, errors + output).toBe(0);
    expect(await Bun.file(join(home, "started")).text()).toBe("ran\n");
    const projects = join(home, ".ralph", "projects");
    expect(
      readdirSync(projects, { recursive: true }).some((file) =>
        file.toString().endsWith("ralph.pid"),
      ),
    ).toBeFalse();
  } finally {
    clearTimeout(timer);
    rmSync(home, { force: true, recursive: true });
  }
}, 10_000);
