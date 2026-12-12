import { detectCycles, getTopologicalOrder } from "./dependency-graph.ts";
import { expect, test } from "bun:test";
import {
  getParallelExecutionGroups,
  getExecutionOrder,
  getReadyTasks,
  getBlockedTasks,
  canExecuteTask,
} from "./dependency-graph.ts";

function task(id: string, dependsOn: string[] = []) {
  return { id, title: "Repeated title", done: false, description: "", steps: [], dependsOn };
}

test("missing dependencies block scheduling, including transitive dependents", () => {
  const independent = task("independent");
  const prd = {
    project: "fixture",
    tasks: [task("blocked", ["missing"]), task("child", ["blocked"]), independent],
  };
  expect(getReadyTasks(prd).map((info) => info.task)).toEqual([independent]);
  expect(getBlockedTasks(prd).at(0)?.blockedBy).toEqual(["missing"]);
  expect(canExecuteTask(prd, "blocked").canExecute).toBe(false);
  expect(getExecutionOrder(prd)).toEqual([independent]);
  expect(getParallelExecutionGroups(prd)).toEqual([[independent]]);
});

test("same-title tasks in later rounds survive and retain PRD order for equal priorities", () => {
  const first = task("first");
  const second = task("second");
  const third = task("third", ["second", "second"]);
  const fourth = task("fourth", ["first"]);
  expect(
    getParallelExecutionGroups({ project: "fixture", tasks: [first, second, third, fourth] }),
  ).toEqual([
    [first, second],
    [third, fourth],
  ]);
});

test("cycles do not enter execution order", () => {
  expect(
    getExecutionOrder({ project: "fixture", tasks: [task("one", ["two"]), task("two", ["one"])] }),
  ).toEqual([]);
});

test("deep dependency chains and cycles do not overflow the call stack", () => {
  const depth = 50_000;
  const tasks = Array.from({ length: depth }, (_, index) =>
    task(String(index), index + 1 < depth ? [String(index + 1)] : []),
  );
  const prd = { project: "fixture", tasks };
  expect(detectCycles(prd).hasCycle).toBe(false);
  const ordered = getTopologicalOrder(prd);
  expect(ordered).toHaveLength(depth);
  expect(ordered.at(0)).toBe(tasks.at(-1));
  tasks.at(-1)?.dependsOn.push(String(depth - 2));
  expect(detectCycles(prd).cycleNodes).toEqual([
    String(depth - 2),
    String(depth - 1),
    String(depth - 2),
  ]);
  expect(getTopologicalOrder(prd)).toEqual([]);
});
