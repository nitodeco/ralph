import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { ApplicationLifecycle, ChildRegistry } from "./application-lifecycle.ts";

function createFixture() {
  const calls: string[] = [];
  const children = new ChildRegistry();
  const events = new EventEmitter();
  const lifecycle = new ApplicationLifecycle(
    {
      cleanup: [() => calls.push("unmount"), () => calls.push("restore")],
      restart: (path) => {
        calls.push(path);

        return 17;
      },
      exit: (code) => calls.push(`exit ${code}`),
    },
    children,
  );
  lifecycle.install(events);
  lifecycle.install(events);

  return { calls, children, lifecycle, events };
}

test("interrupts and the exit fallback share one cleanup", async () => {
  const { calls, events } = createFixture();
  expect(events.listenerCount("SIGINT")).toBe(1);

  events.emit("SIGINT");
  events.emit("SIGHUP");
  await Promise.resolve();
  events.emit("exit");
  expect(calls).toEqual(["unmount", "restore", "exit 0"]);
});

test("restart runs after terminal restoration and propagates the replacement status", async () => {
  const { calls, lifecycle } = createFixture();
  await lifecycle.shutdown({ binaryPath: "/new" });
  expect(calls).toEqual(["unmount", "restore", "/new", "exit 17"]);
});

test("a signal during shutdown cancels restart and escalates for a stuck child", async () => {
  const { calls, lifecycle, children, events } = createFixture();
  children.track({ exited: new Promise(() => {}), kill: (signal) => calls.push(signal) });
  const result = lifecycle.shutdown({ binaryPath: "/new" });
  events.emit("SIGTERM");
  await result;
  expect(calls).toEqual(["unmount", "restore", "SIGTERM", "SIGKILL", "exit 0"]);
});

test("a cleanup failure does not suppress later steps or change the memory exit code", async () => {
  const calls: number[] = [];
  const lifecycle = new ApplicationLifecycle({
    cleanup: [
      () => {
        throw new Error("fixture unmount failure");
      },
      () => calls.push(1),
    ],
    restart: () => 0,
    exit: (code) => calls.push(code),
  });
  await lifecycle.shutdown("memory_threshold");
  expect(calls).toEqual([1, 137]);
});

test("gracefully exited children are released and late children cannot outlive shutdown", async () => {
  const { calls, lifecycle, children } = createFixture();
  const child = Promise.withResolvers<void>();
  children.track({
    exited: child.promise,
    kill: (signal) => {
      calls.push(signal);
      child.resolve();
    },
  });
  await lifecycle.shutdown("complete");
  expect(calls).toEqual(["unmount", "restore", "SIGTERM", "exit 0"]);
  children.track({ exited: Promise.resolve(), kill: (signal) => calls.push(signal) });
  expect(calls.at(-1)).toBe("SIGKILL");
});
