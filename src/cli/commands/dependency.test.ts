import { afterEach, beforeEach, expect, spyOn, test, mock } from "bun:test";
import { bootstrapTestServices, teardownTestServices } from "@/lib/services/bootstrap.ts";
import { validateDependencies } from "@/lib/dependency-graph.ts";
import type { Prd } from "@/types.ts";
import { handleDependencyAdd, handleDependencySet, printDependencyOrder } from "./dependency.ts";
import { handleTaskEdit } from "./task.ts";

const sharedFields = { title: "same", description: "", steps: [], done: false };
const dependent = { ...sharedFields, id: "dependent", dependsOn: ["root"], priority: 1 };
const root = { ...sharedFields, id: "root" };
const prd = { project: "fixture", tasks: [dependent, root] };
const save = mock((_updatedPrd: Prd) => {});

beforeEach(() => {
  save.mockClear();
  bootstrapTestServices({ prd: { get: () => prd, save } });
  spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  mock.restore();
  teardownTestServices();
});

test("renaming preserves dependency metadata", async () => {
  await handleTaskEdit("1", { title: "renamed" }, true);
  expect(save).toHaveBeenCalledWith({ ...prd, tasks: [{ ...dependent, title: "renamed" }, root] });
});

test("same-title tasks retain their own positions in dependency order", () => {
  const log = spyOn(console, "log");
  printDependencyOrder(true);
  const [[output] = []] = log.mock.calls;
  expect(JSON.parse(output).groups).toMatchObject([
    { tasks: [{ index: 2 }] },
    { tasks: [{ index: 1 }] },
  ]);
});

test("duplicate IDs are invalid before parallel scheduling", () => {
  expect(
    validateDependencies({ ...prd, tasks: [root, { ...root, title: "other" }] }).errors,
  ).toContainEqual(expect.objectContaining({ type: "duplicate_id" }));
});

test("reject direct and indirect cycles before saving", () => {
  spyOn(process, "exit").mockImplementation(() => {
    throw new Error("exit");
  });
  expect(() => handleDependencyAdd("root", "dependent", true)).toThrow("exit");
  expect(() => handleDependencySet("root", ["root"], true)).toThrow("exit");
  expect(save).not.toHaveBeenCalled();
});

test("dependency edits report missing arguments in order before loading the PRD", () => {
  const log = spyOn(console, "log");
  spyOn(process, "exit").mockImplementation(() => {
    throw new Error("exit");
  });

  expect(() => handleDependencyAdd("", "", true)).toThrow("exit");
  expect(() => handleDependencyAdd("missing", "", true)).toThrow("exit");
  expect(() => handleDependencyAdd("missing", "root", true)).toThrow("exit");
  expect(log.mock.calls.map(([output]) => JSON.parse(output).error)).toEqual([
    "Task identifier is required",
    "Dependency ID is required",
    'Task not found: "missing"',
  ]);
  expect(save).not.toHaveBeenCalled();
});
