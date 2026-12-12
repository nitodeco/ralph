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

test.each([
  { status: "completed", agentExit: 0, isVerificationEnabled: false },
  { status: "completed", agentExit: 0, isVerificationEnabled: true },
  { status: "verification_failed", agentExit: 0, isVerificationEnabled: true },
  { status: "failed", agentExit: 1, isVerificationEnabled: false },
])(
  "headless daemon persists $status and releases the PID file",
  async ({ status, agentExit, isVerificationEnabled }) => {
    const home = mkdtempSync(join(tmpdir(), "ralph-daemon-"));
    const cwd = join(home, "project");
    mkdirSync(join(home, ".ralph"));
    mkdirSync(join(cwd, ".ralph"), { recursive: true });
    writeFileSync(
      join(home, ".ralph", "config.json"),
      JSON.stringify({
        agent: "cursor",
        hasAcknowledgedWarning: true,
        maxRetries: 0,
        verification: {
          enabled: isVerificationEnabled,
          failOnWarning: false,
          testCommand: status === "verification_failed" ? "exit 1" : "exit 0",
        },
      }),
    );
    writeFileSync(
      join(cwd, ".ralph", "prd.json"),
      JSON.stringify({
        project: "fixture",
        tasks: [{ title: "fixture", description: "fixture", steps: [], done: false }],
      }),
    );
    writeFileSync(
      join(home, "agent"),
      `#!/bin/sh\necho ran >> "$HOME/started"\necho '${agentExit === 0 ? "<promise>COMPLETE</promise>" : "failure"}'\nexit ${agentExit}\n`,
      { mode: 0o755 },
    );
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
      expect(exitCode, errors + output).toBe(agentExit);
      expect(await Bun.file(join(home, "started")).text()).toBe("ran\n");
      const projects = join(home, ".ralph", "projects");
      const [project] = readdirSync(projects);

      if (!project) {
        throw new Error("Missing daemon project");
      }

      const directory = join(projects, project);
      expect(readdirSync(directory)).not.toContain("ralph.pid");
      const log = await Bun.file(join(directory, "logs", "iteration-001.json")).json();
      expect(log).toMatchObject({
        status,
        agent: { exitCode: agentExit },
        task: { wasCompleted: status === "completed" },
      });

      if (isVerificationEnabled) {
        expect(log.verification).toMatchObject({
          passed: status === "completed",
          failedChecks: status === "completed" ? [] : ["test"],
        });
      }

      const session = await Bun.file(join(directory, "session.json")).json();
      expect(session.status).toBe("stopped");

      if (agentExit === 0) {
        expect(session.statistics.successfulIterations).toBe(status === "completed" ? 1 : 0);
        expect(session.statistics.failedIterations).toBe(status === "verification_failed" ? 1 : 0);
      }
    } finally {
      clearTimeout(timer);
      rmSync(home, { force: true, recursive: true });
    }
  },
  10_000,
);
