import type { Prd, PrdTask } from "@/lib/services/index.ts";

export interface DependencyValidationResult {
  isValid: boolean;
  errors: DependencyError[];
}

export interface DependencyError {
  type: "missing_dependency" | "cycle" | "self_reference" | "missing_id";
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

  for (let taskIndex = 0; taskIndex < prd.tasks.length; taskIndex++) {
    const task = prd.tasks.at(taskIndex);

    if (!task?.dependsOn) {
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

export function detectCycles(prd: Prd): CycleDetectionResult {
  const graph = buildDependencyGraph(prd);
  const visited = new Set<string>();
  const recursionStack = new Set<string>();
  const path: string[] = [];

  function dfs(nodeId: string): CycleDetectionResult {
    visited.add(nodeId);
    recursionStack.add(nodeId);
    path.push(nodeId);

    const dependencies = graph.edges.get(nodeId) ?? new Set();

    for (const dependencyId of dependencies) {
      if (!visited.has(dependencyId)) {
        const cycleResult = dfs(dependencyId);

        if (cycleResult.hasCycle) {
          return cycleResult;
        }
      } else if (recursionStack.has(dependencyId)) {
        const cycleStartIndex = path.indexOf(dependencyId);
        const cycleNodes = [...path.slice(cycleStartIndex), dependencyId];

        return { cycleNodes, hasCycle: true };
      }
    }

    path.pop();
    recursionStack.delete(nodeId);

    return { cycleNodes: [], hasCycle: false };
  }

  for (const nodeId of graph.nodes.keys()) {
    if (!visited.has(nodeId)) {
      const cycleResult = dfs(nodeId);

      if (cycleResult.hasCycle) {
        return cycleResult;
      }
    }
  }

  return { cycleNodes: [], hasCycle: false };
}

export function getTopologicalOrder(prd: Prd): PrdTask[] {
  const graph = buildDependencyGraph(prd);
  const visited = new Set<string>();
  const sortedTasks: PrdTask[] = [];

  function visit(nodeId: string): void {
    if (visited.has(nodeId)) {
      return;
    }

    visited.add(nodeId);

    const dependencies = graph.edges.get(nodeId) ?? new Set();

    for (const dependencyId of dependencies) {
      visit(dependencyId);
    }

    const node = graph.nodes.get(nodeId);

    if (node) {
      sortedTasks.push(node.task);
    }
  }

  for (const nodeId of graph.nodes.keys()) {
    visit(nodeId);
  }

  return sortedTasks;
}

export function getReadyTasks(prd: Prd): TaskWithDependencyInfo[] {
  return getAllTasksWithDependencyInfo(prd).filter(({ task, isReady }) => !task.done && isReady);
}

export function getAllTasksWithDependencyInfo(prd: Prd): TaskWithDependencyInfo[] {
  const graph = buildDependencyGraph(prd);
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

export function getDependents(prd: Prd, taskId: string): PrdTask[] {
  const graph = buildDependencyGraph(prd);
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

export function getDependencies(prd: Prd, taskId: string): PrdTask[] {
  const graph = buildDependencyGraph(prd);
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
  const readyTasks = getReadyTasks(prd);

  if (readyTasks.length === 0) {
    return null;
  }

  const sortedByPriority = readyTasks.toSorted((a, b) => {
    const priorityA = a.task.priority ?? Number.MAX_SAFE_INTEGER;
    const priorityB = b.task.priority ?? Number.MAX_SAFE_INTEGER;

    if (priorityA !== priorityB) {
      return priorityA - priorityB;
    }

    return a.index - b.index;
  });

  return sortedByPriority.at(0) ?? null;
}

export function canExecuteTask(prd: Prd, taskId: string): { canExecute: boolean; reason?: string } {
  const graph = buildDependencyGraph(prd);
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
