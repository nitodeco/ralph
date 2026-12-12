import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRestartArguments, installBinary } from "./update.ts";

test("restart consumes the update command while preserving task arguments", () => {
  expect(getRestartArguments(["update"])).toEqual([]);
  expect(getRestartArguments(["--verbose", "update"])).toEqual(["--verbose"]);
  expect(getRestartArguments(["run", "--task", "update"])).toEqual(["run", "--task", "update"]);
  expect(getRestartArguments(["-t", "update"])).toEqual(["-t", "update"]);
});

const UPDATE_TIMEOUT_IN_MS = 8_000;
const FAILURE_EXIT_CODE = 17;
const INPUT_SETTLE_IN_MS = 150;

async function runUpdate(isCancelled: boolean) {
  const home = mkdtempSync(join(tmpdir(), "ralph-pty-"));
  mkdirSync(join(home, ".ralph"));
  writeFileSync(
    join(home, ".ralph", "config.json"),
    JSON.stringify({ agent: "cursor", hasAcknowledgedWarning: true, lastUpdateCheck: Date.now() }),
  );
  const state = {
    output: "",
    hasSelected: false,
    hasCancelled: false,
    hasSentCommand: false,
    hasConfirmed: false,
  };
  const decoder = new TextDecoder();
  const child = Bun.spawn(
    [
      process.execPath,
      "--preload",
      join(import.meta.dir, "__test__/update-preload.ts"),
      join(import.meta.dir, "../index.tsx"),
      ...(isCancelled ? ["update"] : []),
    ],
    {
      cwd: home,
      env: { HOME: home, PATH: process.env.PATH, TERM: "xterm-256color", RALPH_INSTALL_DIR: home },
      terminal: {
        cols: 100,
        rows: 40,
        data(terminal, chunk) {
          state.output += decoder.decode(chunk, { stream: true });

          if (!isCancelled && !state.hasSentCommand && state.output.includes("Enter /help")) {
            state.hasSentCommand = true;
            setTimeout(() => terminal.write("/update"), INPUT_SETTLE_IN_MS);
          }

          if (state.hasSentCommand && !state.hasSelected && state.output.includes("/update")) {
            state.hasSelected = true;
            setTimeout(() => terminal.write("\r"), INPUT_SETTLE_IN_MS);
          }

          if (!state.hasConfirmed && state.output.includes("Update now")) {
            state.hasConfirmed = true;
            terminal.write("\r");
          }
          if (isCancelled && !state.hasCancelled && state.output.includes("Restarting...")) {
            state.hasCancelled = true;
            terminal.write("\x03\x03\x03");
          }
        },
      },
    },
  );
  const timer = setTimeout(() => child.kill("SIGKILL"), UPDATE_TIMEOUT_IN_MS);

  try {
    const exitCode = await child.exited;

    return { exitCode, ...state };
  } finally {
    clearTimeout(timer);
    child.terminal?.close();
    rmSync(home, { force: true, recursive: true });
  }
}

test(
  "update keeps the replacement in the foreground and returns its status",
  async () => {
    const result = await runUpdate(false);
    expect(result.hasConfirmed).toBe(true);
    expect(result.output).toContain("replacement-ready");
    expect(result.exitCode).toBe(FAILURE_EXIT_CODE);
  },
  UPDATE_TIMEOUT_IN_MS * 2,
);

test(
  "a burst of Ctrl+C cancels the pending restart",
  async () => {
    const result = await runUpdate(true);
    expect(result.hasCancelled).toBe(true);
    expect(result.output).not.toContain("replacement-ready");
    expect(result.exitCode).toBe(0);
  },
  UPDATE_TIMEOUT_IN_MS * 2,
);

test("an empty or failed install preserves the existing target and removes staging files", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ralph-install-"));
  const binaryPath = join(directory, "ralph");
  try {
    writeFileSync(binaryPath, "existing");
    await expect(installBinary(new ArrayBuffer(0), binaryPath)).rejects.toThrow("empty");
    expect(readFileSync(binaryPath, "utf8")).toBe("existing");
    const blockedPath = join(directory, "blocked");
    mkdirSync(blockedPath);
    await expect(installBinary(new ArrayBuffer(1), blockedPath)).rejects.toThrow();
    expect(readdirSync(directory).sort()).toEqual(["blocked", "ralph"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
