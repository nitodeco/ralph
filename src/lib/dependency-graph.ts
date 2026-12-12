import type { Prd, PrdTask } from "@/lib/services/index.ts";

export interface DependencyValidationResult {
  isValid: boolean;
  errors: DependencyError[];
}

export interface DependencyError {
  type: "duplicate_id" | "missing_dependency" | "cycle" | "self_reference" | "missing_id";
  taskId?: string;
  taskTitle: string;
  details: string;
}

export interface TaskWithDependencyInfo {
  task: PrdTask;
  index: number;
  dependencyIds: string[];
  isReady: boolean;
  blockedBy: string[];
}

export interface DependencyGraph {
  nodes: Map<string, TaskNode>;
  edges: Map<string, Set<string>>;
  reverseEdges: Map<string, Set<string>>;
}

interface TaskNode {
  task: PrdTask;
  index: number;
}

function buildTaskIdIndex(tasks: PrdTask[]): Map<string, number> {
  const idIndex = new Map<string, number>();

  for (let taskIndex = 0; taskIndex < tasks.length; taskIndex++) {
    const task = tasks.at(taskIndex);

    if (task?.id) {
      idIndex.set(task.id, taskIndex);
    }
  }

  return idIndex;
}

function getTaskIdentifier(task: PrdTask, index: number): string {
  return task.id ?? `__index_${index}`;
}

export function buildDependencyGraph(prd: Prd): DependencyGraph {
  const nodes = new Map<string, TaskNode>();
  const edges = new Map<string, Set<string>>();
  const reverseEdges = new Map<string, Set<string>>();

  for (let taskIndex = 0; taskIndex < prd.tasks.length; taskIndex++) {
    const task = prd.tasks.at(taskIndex);

    if (!task) {
      continue;
    }

    const nodeId = getTaskIdentifier(task, taskIndex);

    nodes.set(nodeId, { index: taskIndex, task });
    edges.set(nodeId, new Set());
    reverseEdges.set(nodeId, new Set());
  }

  for (let taskIndex = 0; taskIndex < prd.tasks.length; taskIndex++) {
    const task = prd.tasks.at(taskIndex);

    if (!task?.dependsOn) {
      continue;
    }

    const nodeId = getTaskIdentifier(task, taskIndex);

    for (const dependencyId of task.dependsOn) {
      edges.get(nodeId)?.add(dependencyId);
      reverseEdges.get(dependencyId)?.add(nodeId);
    }
  }

  return { edges, nodes, reverseEdges };
}

export function validateDependencies(prd: Prd): DependencyValidationResult {
  const errors: DependencyError[] = [];
  const taskIdIndex = buildTaskIdIndex(prd.tasks);
  const seenIds = new Set<string>();

  for (let taskIndex = 0; taskIndex < prd.tasks.length; taskIndex++) {
    const task = prd.tasks.at(taskIndex);

    if (!task) {
      continue;
    }

    const identifier = getTaskIdentifier(task, taskIndex);

    if (seenIds.has(identifier)) {
      errors.push({
        type: "duplicate_id",
        taskId: identifier,
        taskTitle: task.title,
        details: `Duplicate task ID "${identifier}"`,
      });
    }

    seenIds.add(identifier);

    if (!task.dependsOn) {
      continue;
    }

    if (task.dependsOn.length > 0 && !task.id) {
      errors.push({
        details: "Task has dependencies but no id field",
        taskTitle: task.title,
        type: "missing_id",
      });
    }

    for (const dependencyId of task.dependsOn) {
      if (task.id && dependencyId === task.id) {
        errors.push({
          details: `Task "${task.title}" depends on itself`,
          taskId: task.id,
          taskTitle: task.title,
          type: "self_reference",
        });

        continue;
      }

      if (!taskIdIndex.has(dependencyId)) {
        errors.push({
          details: `Task "${task.title}" depends on non-existent task with id "${dependencyId}"`,
          taskId: task.id,
          taskTitle: task.title,
          type: "missing_dependency",
        });
      }
    }
  }

  const cycleResult = detectCycles(prd);

  if (cycleResult.hasCycle) {
    errors.push({
      details: `Dependency cycle detected: ${cycleResult.cycleNodes.join(" -> ")}`,
      taskTitle: cycleResult.cycleNodes.at(0) ?? "unknown",
      type: "cycle",
    });
  }

  return {
    errors,
    isValid: errors.length === 0,
  };
}

interface CycleDetectionResult {
  hasCycle: boolean;
  cycleNodes: string[];
}

function traverseDependencies(prd: Prd, sortedTasks?: PrdTask[]): CycleDetectionResult {
  const taskById = new Map<string, PrdTask>();
  const visited = new Set<PrdTask>();
  const active = new Set<PrdTask>();
  const stack: { task: PrdTask; nextIndex: number }[] = [];

  for (const task of prd.tasks) {
    if (task.id) {
      taskById.set(task.id, task);
    }
  }

  for (const root of prd.tasks) {
    if (visited.has(root)) {
      continue;
    }

    stack.push({ task: root, nextIndex: 0 });
    active.add(root);

    while (stack.length) {
      const maybeFrame = stack.at(-1);

      if (!maybeFrame) {
        break;
      }

      const { task, nextIndex } = maybeFrame;
      const maybeId = task.dependsOn?.at(nextIndex);

      if (maybeId === undefined) {
        active.delete(task);
        visited.add(task);
        sortedTasks?.push(task);
        stack.pop();
        continue;
      }

      maybeFrame.nextIndex++;
      const maybeDependency = taskById.get(maybeId);

      if (!maybeDependency || visited.has(maybeDependency)) {
        continue;
      }

      if (active.has(maybeDependency)) {
        const start = stack.findIndex((frame) => frame.task === maybeDependency);

        return {
          hasCycle: true,
          cycleNodes: [
            ...stack.slice(start).map((frame) => frame.task.id ?? frame.task.title),
            maybeId,
          ],
        };
      }

      active.add(maybeDependency);
      stack.push({ task: maybeDependency, nextIndex: 0 });
    }
  }

  return { hasCycle: false, cycleNodes: [] };
}

export function detectCycles(prd: Prd): CycleDetectionResult {
  return traverseDependencies(prd);
}

export function getTopologicalOrder(prd: Prd): PrdTask[] {
  const sortedTasks: PrdTask[] = [];

  return traverseDependencies(prd, sortedTasks).hasCycle ? [] : sortedTasks;
}

export function getReadyTasks(prd: Prd): TaskWithDependencyInfo[] {
  return getAllTasksWithDependencyInfo(prd).filter(({ task, isReady }) => !task.done && isReady);
}

export function getAllTasksWithDependencyInfo(
  prd: Prd,
  graph = buildDependencyGraph(prd),
): TaskWithDependencyInfo[] {
  const tasksWithInfo: TaskWithDependencyInfo[] = [];

  for (const [nodeId, node] of graph.nodes) {
    const dependencies = graph.edges.get(nodeId) ?? new Set();
    const blockedBy: string[] = [];

    for (const dependencyId of dependencies) {
      const dependencyNode = graph.nodes.get(dependencyId);

      if (!dependencyNode?.task.done) {
        blockedBy.push(dependencyNode?.task.title ?? dependencyId);
      }
    }

    const isReady = node.task.done || blockedBy.length === 0;

    tasksWithInfo.push({
      blockedBy,
      dependencyIds: [...dependencies],
      index: node.index,
      isReady,
      task: node.task,
    });
  }

  return tasksWithInfo;
}

export function getBlockedTasks(prd: Prd): TaskWithDependencyInfo[] {
  return getAllTasksWithDependencyInfo(prd).filter(
    (taskInfo) => !taskInfo.task.done && !taskInfo.isReady,
  );
}

export function getDependents(
  prd: Prd,
  taskId: string,
  graph = buildDependencyGraph(prd),
): PrdTask[] {
  const dependents = graph.reverseEdges.get(taskId) ?? new Set();
  const dependentTasks: PrdTask[] = [];

  for (const dependentId of dependents) {
    const node = graph.nodes.get(dependentId);

    if (node) {
      dependentTasks.push(node.task);
    }
  }

  return dependentTasks;
}

export function getDependencies(
  prd: Prd,
  taskId: string,
  graph = buildDependencyGraph(prd),
): PrdTask[] {
  const dependencies = graph.edges.get(taskId) ?? new Set();
  const dependencyTasks: PrdTask[] = [];

  for (const dependencyId of dependencies) {
    const node = graph.nodes.get(dependencyId);

    if (node) {
      dependencyTasks.push(node.task);
    }
  }

  return dependencyTasks;
}

export function getNextReadyTask(prd: Prd): TaskWithDependencyInfo | null {
  return getReadyTasks(prd).reduce<TaskWithDependencyInfo | null>((maybeBest, candidate) => {
    if (
      !maybeBest ||
      (candidate.task.priority ?? Number.MAX_SAFE_INTEGER) <
        (maybeBest.task.priority ?? Number.MAX_SAFE_INTEGER)
    ) {
      return candidate;
    }

    return maybeBest;
  }, null);
}

export function canExecuteTask(
  prd: Prd,
  taskId: string,
  graph = buildDependencyGraph(prd),
): { canExecute: boolean; reason?: string } {
  const node = graph.nodes.get(taskId);

  if (!node) {
    return { canExecute: false, reason: `Task with id "${taskId}" not found` };
  }

  if (node.task.done) {
    return { canExecute: false, reason: "Task is already completed" };
  }

  const dependencies = graph.edges.get(taskId) ?? new Set();
  const incompleteDependencies: string[] = [];

  for (const dependencyId of dependencies) {
    const dependencyNode = graph.nodes.get(dependencyId);

    if (!dependencyNode?.task.done) {
      incompleteDependencies.push(dependencyNode?.task.title ?? dependencyId);
    }
  }

  if (incompleteDependencies.length > 0) {
    return {
      canExecute: false,
      reason: `Task is blocked by incomplete dependencies: ${incompleteDependencies.join(", ")}`,
    };
  }

  return { canExecute: true };
}

export function getExecutionOrder(prd: Prd): PrdTask[] {
  return getParallelExecutionGroups(prd).flat();
}

export function getParallelExecutionGroups(prd: Prd): PrdTask[][] {
  const { nodes, edges, reverseEdges } = buildDependencyGraph(prd);
  const remainingCountById = new Map<string, number>();
  const ready: TaskNode[] = [];
  const groups: PrdTask[][] = [];

  for (const [taskId, node] of nodes) {
    if (node.task.done) {
      continue;
    }

    const remainingCount = Array.from(edges.get(taskId) ?? []).filter(
      (dependencyId) => !nodes.get(dependencyId)?.task.done,
    ).length;

    if (remainingCount === 0) {
      ready.push(node);
    } else {
      remainingCountById.set(taskId, remainingCount);
    }
  }

  while (ready.length > 0) {
    const group = ready
      .splice(0)
      .sort(
        (left, right) =>
          (left.task.priority ?? Number.MAX_SAFE_INTEGER) -
            (right.task.priority ?? Number.MAX_SAFE_INTEGER) || left.index - right.index,
      );
    groups.push(group.map(({ task }) => task));

    for (const { task, index } of group) {
      for (const dependentId of reverseEdges.get(getTaskIdentifier(task, index)) ?? []) {
        const maybeCount = remainingCountById.get(dependentId);
        const maybeDependent = nodes.get(dependentId);

        if (maybeCount === undefined || !maybeDependent) {
          continue;
        }

        if (maybeCount === 1) {
          ready.push(maybeDependent);
          remainingCountById.delete(dependentId);
        } else {
          remainingCountById.set(dependentId, maybeCount - 1);
        }
      }
    }
  }

  return groups;
}
